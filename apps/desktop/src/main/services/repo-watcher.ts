/**
 * Watches open repositories for file changes and reports them, so the UI
 * refreshes when you edit files or run git in a terminal.
 *
 * The watching itself happens in a separate process (watcher-process.ts,
 * using @parcel/watcher, the same native watcher VS Code uses) so it can
 * never block or crash the main process. This class starts that process,
 * tells it which folders to watch, and turns the changed paths it reports
 * into "refresh" events.
 *
 * When to report is decided by RefreshScheduler (refresh-scheduler.ts):
 * debounced, rate limited, paused while the window is hidden, and skipped
 * when only gitignored files changed.
 */
import { utilityProcess, type UtilityProcess } from 'electron'
import watcherProcessPath from './watcher-process?modulePath'
import { classifyChange } from './classify-change'
import type { SetWatchedMessage, WatcherMessage } from './watcher-protocol'
import { refsFingerprint } from './repo-fingerprint'
import { RefreshScheduler, type Activity, type RefreshSchedulerOptions } from './refresh-scheduler'

/** If the watcher process dies, wait this long before starting a new one. */
const RESTART_DELAY_MS = 2000

type ChangeListener = (repoPath: string, scope: 'status' | 'all') => void

export class RepoWatcher {
  private child: UtilityProcess | null = null
  private watched: string[] = []
  private readonly scheduler: RefreshScheduler
  /** Fingerprint of each newly watched repo's refs, taken when watching started. */
  private readonly startFingerprints = new Map<string, Promise<string | null>>()
  private disposed = false

  constructor(
    onChange: ChangeListener,
    options: Pick<RefreshSchedulerOptions, 'filterIgnored' | 'onBurst'> = {},
  ) {
    this.scheduler = new RefreshScheduler({ ...options, emit: onChange })
  }

  /** Watch exactly these repositories: start new ones, stop removed ones. */
  setWatched(paths: string[]): void {
    for (const path of paths) {
      if (this.watched.includes(path)) continue
      this.startFingerprints.set(
        path,
        refsFingerprint(path).catch(() => null),
      )
    }
    for (const path of this.startFingerprints.keys()) {
      if (!paths.includes(path)) this.startFingerprints.delete(path)
    }
    for (const path of this.watched) {
      if (!paths.includes(path)) this.scheduler.forget(path)
    }
    this.watched = [...paths]
    if (paths.length === 0 && !this.child) return
    this.send({ type: 'set', paths: this.watched })
  }

  /** The repositories currently being watched (the open tabs). */
  get watchedPaths(): string[] {
    return [...this.watched]
  }

  /**
   * Ask for a refresh of a watched repository from outside the watcher
   * (e.g. after a background fetch), with the same rate limiting and
   * pausing as file changes.
   */
  notify(repoPath: string, scope: 'status' | 'all'): void {
    if (this.watched.includes(repoPath)) this.scheduler.add(repoPath, scope, null)
  }

  /** How visible the app is; refreshes slow down in the background and stop while hidden. */
  setActivity(activity: Activity): void {
    this.scheduler.setActivity(activity)
  }

  /** Stop watching everything (call before the app quits). */
  dispose(): void {
    this.disposed = true
    this.scheduler.dispose()
    this.child?.kill()
    this.child = null
  }

  private send(message: SetWatchedMessage): void {
    if (this.disposed) return
    if (!this.child) this.start()
    this.child?.postMessage(message)
  }

  private start(): void {
    const child = utilityProcess.fork(watcherProcessPath, [], {
      serviceName: 'Trellis file watcher',
    })
    child.on('message', (message: WatcherMessage) => this.handle(message))
    child.on('exit', () => {
      if (this.child !== child) return
      this.child = null
      // Watching is a convenience: the app still works (and refreshes on
      // window focus) without it. Try again shortly.
      if (!this.disposed && this.watched.length) {
        setTimeout(() => this.send({ type: 'set', paths: this.watched }), RESTART_DELAY_MS)
      }
    })
    this.child = child
  }

  private handle(message: WatcherMessage): void {
    if (message.type === 'error') {
      console.warn(`Could not watch ${message.repoPath}: ${message.message}`)
      return
    }
    if (!this.watched.includes(message.repoPath)) return
    if (message.type === 'ready') {
      void this.onReady(message.repoPath)
      return
    }
    // Working-tree files are passed on by path, so the scheduler can skip
    // the refresh if git ignores them all; .git changes always refresh.
    const files: string[] = []
    let refs = false
    for (const path of message.paths) {
      const scope = classifyChange(path)
      if (scope === 'all') refs = true
      else if (scope === 'status') {
        if (path.startsWith('.git/')) this.scheduler.add(message.repoPath, 'status', null)
        else files.push(path)
      }
    }
    if (refs) this.scheduler.add(message.repoPath, 'all', null)
    else if (files.length) this.scheduler.add(message.repoPath, 'status', files)
  }

  /**
   * Starting to watch can take seconds (notably on Windows), so something
   * may have changed in the meantime. Refreshing everything re-runs a dozen
   * git commands, so only do that if the branches or HEAD changed since
   * watching started (see repo-fingerprint.ts); otherwise just recheck the
   * status, for files edited meanwhile. After a watcher restart there's no
   * starting fingerprint, so refresh everything.
   */
  private async onReady(repoPath: string): Promise<void> {
    const start = this.startFingerprints.get(repoPath)
    this.startFingerprints.delete(repoPath)
    const before = start ? await start : null
    const now = before === null ? null : await refsFingerprint(repoPath).catch(() => null)
    if (!this.watched.includes(repoPath)) return
    this.scheduler.add(repoPath, before !== null && before === now ? 'status' : 'all', null)
  }
}
