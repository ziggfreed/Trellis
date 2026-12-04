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
 *
 * If the watcher process exits, it's restarted with growing waits, and
 * not at all after repeated failures (restart-policy.ts); `restart()`
 * starts it afresh, e.g. after the computer wakes from sleep.
 */
import { utilityProcess, type UtilityProcess } from 'electron'
import watcherProcessPath from './watcher-process?modulePath'
import { classifyChange, isRefsChange } from './classify-change'
import type { SetWatchedMessage, WatcherMessage } from './watcher-protocol'
import { refsFingerprint } from './repo-fingerprint'
import { RefreshScheduler, type Activity, type RefreshSchedulerOptions } from './refresh-scheduler'
import { RestartPolicy } from './restart-policy'

type ChangeListener = (repoPath: string, scope: 'status' | 'all') => void

export interface RepoWatcherOptions extends Pick<
  RefreshSchedulerOptions,
  'filterIgnored' | 'onBurst'
> {
  /** Where problems go (the diagnostics log), so bug reports show them. */
  log?: (message: string) => void
  /**
   * A summary of the repository's refs (git.refsState), compared between
   * refreshes to skip reloading the history when no ref really moved.
   */
  refsState?: (repoPath: string) => Promise<string>
}

export class RepoWatcher {
  private child: UtilityProcess | null = null
  private watched: string[] = []
  private readonly scheduler: RefreshScheduler
  /** Fingerprint of each newly watched repo's refs, taken when watching started. */
  private readonly startFingerprints = new Map<string, Promise<string | null>>()
  private disposed = false
  private readonly restarts = new RestartPolicy()
  /** Waiting to restart the watcher process after it exited. */
  private restartTimer: NodeJS.Timeout | null = null
  /** The watcher process kept exiting, so we stopped restarting it. */
  private gaveUp = false
  private readonly log: (message: string) => void
  /** Each repository's refs as of the last check (see RepoWatcherOptions.refsState). */
  private readonly lastRefs = new Map<string, string>()

  constructor(onChange: ChangeListener, options: RepoWatcherOptions = {}) {
    const { log, refsState, ...schedulerOptions } = options
    this.log = log ?? ((message) => console.warn(message))
    this.scheduler = new RefreshScheduler({
      ...schedulerOptions,
      emit: onChange,
      ...(refsState
        ? {
            refsChanged: async (repoPath) => {
              const now = await refsState(repoPath)
              const before = this.lastRefs.get(repoPath)
              this.lastRefs.set(repoPath, now)
              return before !== now
            },
          }
        : {}),
    })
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
      if (paths.includes(path)) continue
      this.scheduler.forget(path)
      this.lastRefs.delete(path)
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
   * pausing as file changes. `refsOnly`: the change can only be to refs
   * (e.g. a fetch), so skip reloading the history if none moved.
   */
  notify(repoPath: string, scope: 'status' | 'all', refsOnly = false): void {
    if (this.watched.includes(repoPath)) this.scheduler.add(repoPath, scope, null, refsOnly)
  }

  /** The repository in the tab on screen (null: home screen); only it is refreshed (see RefreshScheduler). */
  setActiveRepo(repoPath: string | null): void {
    this.scheduler.setActiveRepo(repoPath)
  }

  /** How visible the app is; refreshes slow down in the background and stop while hidden. */
  setActivity(activity: Activity): void {
    this.scheduler.setActivity(activity)
  }

  /**
   * The window got focus. If the watcher isn't running (it gave up, or is
   * waiting to restart), changes may have been missed, so refresh the open
   * repositories: without the watcher, that's how they stay up to date.
   */
  windowFocused(): void {
    if (this.child && !this.gaveUp) return
    for (const path of this.watched) this.scheduler.add(path, 'all', null)
  }

  /** For the diagnostics log: is the watcher process running, waiting to restart, or given up? */
  get state(): 'running' | 'stopped' | 'restarting' | 'gave up' {
    if (this.gaveUp) return 'gave up'
    if (this.restartTimer) return 'restarting'
    return this.child ? 'running' : 'stopped'
  }

  /**
   * Start the watcher process afresh, even if it had given up. Used after
   * the computer wakes from sleep, when file watching on Windows may have
   * stopped working without telling us. Each repository's refs are
   * fingerprinted first, so its refresh once watching is ready only
   * reloads everything if branches moved meanwhile (see onReady).
   */
  restart(): void {
    if (this.disposed) return
    this.gaveUp = false
    this.restarts.reset()
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    const old = this.child
    this.child = null // so its exit isn't counted as a failure
    old?.kill()
    if (!this.watched.length) return
    for (const path of this.watched) {
      this.startFingerprints.set(
        path,
        refsFingerprint(path).catch(() => null),
      )
    }
    this.send({ type: 'set', paths: this.watched })
  }

  /** Stop watching everything (call before the app quits). */
  dispose(): void {
    this.disposed = true
    this.scheduler.dispose()
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    this.child?.kill()
    this.child = null
  }

  private send(message: SetWatchedMessage): void {
    // While waiting to restart (or after giving up), the new list is kept in
    // `watched` and sent when the process starts again.
    if (this.disposed || this.restartTimer || this.gaveUp) return
    if (!this.child) this.start()
    this.child?.postMessage(message)
  }

  private start(): void {
    const child = utilityProcess.fork(watcherProcessPath, [], {
      serviceName: 'Trellis file watcher',
    })
    this.restarts.started()
    child.on('message', (message: WatcherMessage) => this.handle(message))
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      if (this.disposed) return
      // Watching is a convenience: the app still works (and refreshes on
      // window focus) without it. Try again, waiting longer each time it
      // fails, and stop if it keeps failing (see restart-policy.ts).
      const delay = this.restarts.exited()
      if (delay === null) {
        this.gaveUp = true
        this.log(
          `The file watcher stopped ${this.restarts.exitsInARow} times in a row (last exit code ${code}); ` +
            'not restarting it. Trellis will refresh each time its window gets focus instead.',
        )
        return
      }
      this.log(
        `The file watcher stopped (exit code ${code}); restarting it in ${Math.round(delay / 1000)} s.`,
      )
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null
        if (this.watched.length) this.send({ type: 'set', paths: this.watched })
      }, delay)
    })
    this.child = child
  }

  private handle(message: WatcherMessage): void {
    if (message.type === 'error') {
      this.log(`Could not watch ${message.repoPath}: ${message.message}`)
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
    let all = false
    // True while every "all" change is a ref file (see isRefsChange).
    let refsOnly = true
    for (const path of message.paths) {
      const scope = classifyChange(path)
      if (scope === 'all') {
        all = true
        if (!isRefsChange(path)) refsOnly = false
      } else if (scope === 'status') {
        if (path.startsWith('.git/')) this.scheduler.add(message.repoPath, 'status', null)
        else files.push(path)
      }
    }
    if (all) this.scheduler.add(message.repoPath, 'all', null, refsOnly)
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
