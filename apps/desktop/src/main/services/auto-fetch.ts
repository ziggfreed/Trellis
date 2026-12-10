/**
 * Fetches in the background every few minutes, so ahead/behind counts and
 * remote branches stay up to date without clicking Fetch.
 *
 * Only the repository in the tab on screen is fetched on the timer (on the
 * home screen, which lists them all, every open one). Switching to a tab
 * fetches it straight away if its last fetch is older than the interval.
 * With ten tabs open, fetching every one of them each round meant ten
 * fetches (network, disk, possibly login prompts) for repositories nobody
 * was looking at.
 *
 * Background fetches never ask for passwords: if a remote needs credentials
 * that aren't saved (in a credential helper or ssh-agent), the fetch just
 * fails quietly and the user can fetch by hand. That's done by switching
 * off the askpass helper for these commands only, and telling Git
 * Credential Manager not to open a sign-in window (GCM_INTERACTIVE=never).
 * Without that, an expired login (typically overnight) left the fetch
 * waiting for a window nobody saw, holding the repository's operation
 * queue. As a safety net, a background fetch is also stopped after
 * FETCH_TIMEOUT_MS.
 *
 * While the window is minimised or hidden, rounds are skipped (nobody is
 * looking, and each fetch can start git's background maintenance, which is
 * heavy on disk); one round runs as soon as the window is shown again.
 */
import * as git from '@trellis/git'
import { runInBackground } from './repo-queue'

/** Environment for background fetches: no prompts of any kind. Exported for tests. */
export const NO_PROMPTS = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  // Git Credential Manager (the default on Windows) shows its own sign-in
  // window otherwise, whatever the settings above say.
  GCM_INTERACTIVE: 'never',
}

/** Stop a background fetch that's still running after this long. */
export const FETCH_TIMEOUT_MS = 2 * 60_000

export class AutoFetcher {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private paused = false
  /** A round was skipped while paused: catch up when unpaused. */
  private missed = false
  private intervalMs = 0
  /** The repository in the tab on screen, or null on the home screen. */
  private activeRepo: string | null = null
  /** When each repository was last fetched (started), by this class. */
  private readonly lastFetched = new Map<string, number>()
  /**
   * Counts as the last fetch of repositories never fetched yet, so the first
   * fetch still comes one interval after launch, as it always has.
   */
  private readonly startedAt = Date.now()
  /** Repositories being fetched right now. */
  private readonly fetching = new Set<string>()

  constructor(
    /** The repositories to fetch (the open tabs). */
    private readonly getRepos: () => string[],
    /** Called after a repository was fetched, so the UI can refresh. */
    private readonly onFetched: (repoPath: string) => void,
    /** Where problems go (the diagnostics log). */
    private readonly log: (message: string) => void = () => {},
  ) {}

  /** Fetch every `minutes` minutes, or stop if 0. */
  configure(minutes: number): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.intervalMs = minutes * 60_000
    if (minutes > 0) this.timer = setInterval(() => void this.fetchAll(), this.intervalMs)
  }

  dispose(): void {
    this.configure(0)
  }

  /** Skip rounds while paused (the window is hidden); catch up when unpaused. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return
    this.paused = paused
    if (!paused && this.missed && this.timer) {
      this.missed = false
      void this.fetchAll()
    }
  }

  /**
   * The tab on screen changed (null: the home screen). A repository whose
   * last fetch is older than the interval is fetched straight away, so it's
   * as fresh as if every tab had been fetched all along.
   */
  setActiveRepo(repoPath: string | null): void {
    this.activeRepo = repoPath
    if (!repoPath || !this.timer || this.paused) return
    const last = this.lastFetched.get(repoPath) ?? this.startedAt
    if (Date.now() - last >= this.intervalMs) void this.fetchOne(repoPath)
  }

  /** What a round fetches: the active tab's repository, or every open one on the home screen. */
  private reposForRound(): string[] {
    const open = this.getRepos()
    return this.activeRepo !== null && open.includes(this.activeRepo) ? [this.activeRepo] : open
  }

  private async fetchAll(): Promise<void> {
    if (this.paused) {
      this.missed = true
      return
    }
    if (this.running) return // the previous round is still going (slow network)
    this.running = true
    try {
      for (const repo of this.reposForRound()) {
        // Paused part-way (the computer is going to sleep): finish later.
        if (this.paused) {
          this.missed = true
          break
        }
        await this.fetchOne(repo)
      }
    } finally {
      this.running = false
    }
  }

  private async fetchOne(repo: string): Promise<void> {
    if (this.fetching.has(repo)) return // e.g. a tab switch while its round is running
    this.fetching.add(repo)
    this.lastFetched.set(repo, Date.now())
    let timedOut = false
    try {
      // In the background queue: a pull, push or anything else the user
      // starts on this repository cancels it (see repo-queue.ts).
      await runInBackground(repo, (cancelled) => {
        // The time limit starts when the fetch does, not while it waits in the queue.
        const controller = new AbortController()
        const stop = () => controller.abort()
        cancelled.addEventListener('abort', stop, { once: true })
        if (cancelled.aborted) stop()
        const timer = setTimeout(() => {
          timedOut = true
          stop()
        }, FETCH_TIMEOUT_MS)
        return git
          .withGitContext({ purpose: 'background fetch' }, () =>
            git.fetch(repo, 'all', {
              env: NO_PROMPTS,
              background: true,
              signal: controller.signal,
            }),
          )
          .finally(() => {
            clearTimeout(timer)
            cancelled.removeEventListener('abort', stop)
          })
      })
      this.onFetched(repo)
    } catch {
      // Offline, credentials needed, or the user started something: try again next time.
      if (timedOut) {
        this.log(
          `Background fetch of ${repo} was stopped after ${FETCH_TIMEOUT_MS / 60_000} minutes without finishing.`,
        )
      }
    } finally {
      this.fetching.delete(repo)
    }
  }
}
