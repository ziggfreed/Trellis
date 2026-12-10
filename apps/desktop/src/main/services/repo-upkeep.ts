/**
 * Background housekeeping that keeps git fast on big repositories (see
 * packages/git/src/upkeep.ts for what each step does and the measurements
 * behind it):
 *
 * - After a slow `git status`, refresh the index's saved file timestamps
 *   once, so the following ones don't re-read files that were only touched.
 *   A status can also be slow for reasons a refresh can't fix (lots of
 *   files, slow disk), so after each refresh we note how long the next
 *   status took, and only refresh again when one is clearly slower than
 *   that (BASELINE_FACTOR), and never more than once per MIN_GAP_MS.
 *   Refreshes take the index lock, so they run as background tasks: an
 *   operation the user starts cancels them (repo-queue.ts).
 *
 * - The first time a repository is opened in this run of the app, write a
 *   commit-graph if it has none, and after every successful fetch or pull
 *   add the new commits to it. Writes run one at a time per repository
 *   (git fails a second one that can't take the lock), a write asked for
 *   while one runs is done once afterwards, and failures only go to the
 *   log: nothing the user started depends on them.
 *
 * Kept free of Electron, with git passed in, so it can be unit tested.
 */
import { withGitContext } from '@trellis/git'
import { runInBackground } from './repo-queue'

/** A status that took at least this long (git's own time) may be worth a refresh. */
export const SLOW_STATUS_MS = 150
/** ...if it's also this many times slower than the status just after the last refresh. */
export const BASELINE_FACTOR = 2
/** Least time between two index refreshes of a repository. */
export const MIN_GAP_MS = 60_000

export interface UpkeepGit {
  refreshIndex: (repoPath: string, signal: AbortSignal) => Promise<void>
  hasCommitGraph: (repoPath: string) => Promise<boolean>
  writeCommitGraph: (repoPath: string) => Promise<void>
}

interface RepoState {
  running: boolean
  lastRefreshAt: number
  /** How long the first status after the last refresh took, once known. */
  baselineMs: number | null
  /** A refresh just finished: the next status sets baselineMs. */
  awaitingBaseline: boolean
}

export class RepoUpkeep {
  private readonly repos = new Map<string, RepoState>()
  /** Repositories whose commit-graph was checked in this run of the app. */
  private readonly graphChecked = new Set<string>()
  /** The last commit-graph write started or queued, per repository. */
  private readonly graphTail = new Map<string, Promise<void>>()
  /**
   * A write waiting for the running one, per repository, and whether it
   * must write even if a graph exists (after a fetch) or only if none does.
   */
  private readonly graphQueued = new Map<string, { always: boolean }>()

  constructor(
    private readonly git: UpkeepGit,
    /** Where problems go (the diagnostics log). */
    private readonly log: (message: string) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  /** A `git status` of `repoPath` just ran, taking `gitMs` (not counting time queued). */
  noteStatus(repoPath: string, gitMs: number): void {
    let state = this.repos.get(repoPath)
    if (!state) {
      state = {
        running: false,
        lastRefreshAt: -Infinity,
        baselineMs: null,
        awaitingBaseline: false,
      }
      this.repos.set(repoPath, state)
    }
    if (state.running) return
    if (state.awaitingBaseline) {
      state.awaitingBaseline = false
      state.baselineMs = gitMs
      return
    }
    const threshold = Math.max(SLOW_STATUS_MS, (state.baselineMs ?? 0) * BASELINE_FACTOR)
    if (gitMs < threshold || this.now() - state.lastRefreshAt < MIN_GAP_MS) return

    const current = state
    current.running = true
    current.lastRefreshAt = this.now()
    void runInBackground(repoPath, (signal) =>
      withGitContext({ purpose: 'index refresh' }, () => this.git.refreshIndex(repoPath, signal)),
    )
      .then(() => {
        current.awaitingBaseline = true
      })
      // Cancelled by the user's own operation, or the index was locked by
      // another program: try again after MIN_GAP_MS if status is still slow.
      .catch(() => {})
      .finally(() => {
        current.running = false
      })
  }

  /**
   * `repoPath` was opened (its tab shown). The first time in this run of the
   * app, writes a commit-graph if it has none.
   */
  repoOpened(repoPath: string): Promise<void> {
    if (this.graphChecked.has(repoPath)) return Promise.resolve()
    this.graphChecked.add(repoPath)
    return this.queueGraphWrite(repoPath, false)
  }

  /** A fetch or pull of `repoPath` succeeded: add the new commits to its commit-graph. */
  fetched(repoPath: string): Promise<void> {
    return this.queueGraphWrite(repoPath, true)
  }

  /** Write the commit-graph after any write already running (see the header comment). */
  private queueGraphWrite(repoPath: string, always: boolean): Promise<void> {
    const queued = this.graphQueued.get(repoPath)
    if (queued) {
      queued.always ||= always
      return this.graphTail.get(repoPath)!
    }
    const request = { always }
    this.graphQueued.set(repoPath, request)
    const previous = this.graphTail.get(repoPath) ?? Promise.resolve()
    const next = previous.then(async () => {
      this.graphQueued.delete(repoPath)
      try {
        await withGitContext({ purpose: 'commit-graph' }, async () => {
          if (!request.always && (await this.git.hasCommitGraph(repoPath))) return
          await this.git.writeCommitGraph(repoPath)
        })
      } catch (error) {
        this.log(
          `Couldn't write a commit-graph for ${repoPath}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    })
    this.graphTail.set(repoPath, next)
    // Forget the chain once it's idle, so the map doesn't grow forever.
    void next.then(() => {
      if (this.graphTail.get(repoPath) === next) this.graphTail.delete(repoPath)
    })
    return next
  }
}
