/**
 * Fetches open repositories in the background every few minutes, so ahead/
 * behind counts and remote branches stay up to date without clicking Fetch.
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
import { runExclusive } from './repo-queue'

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
    if (minutes > 0) this.timer = setInterval(() => void this.fetchAll(), minutes * 60_000)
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

  private async fetchAll(): Promise<void> {
    if (this.paused) {
      this.missed = true
      return
    }
    if (this.running) return // the previous round is still going (slow network)
    this.running = true
    try {
      for (const repo of this.getRepos()) {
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
    const controller = new AbortController()
    let timedOut = false
    try {
      await runExclusive(repo, () => {
        // The time limit starts when the fetch does, not while it waits in the queue.
        const timer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)
        return git
          .fetch(repo, 'all', { env: NO_PROMPTS, background: true, signal: controller.signal })
          .finally(() => clearTimeout(timer))
      })
      this.onFetched(repo)
    } catch {
      // Offline, or credentials needed: try again next time.
      if (timedOut) {
        this.log(
          `Background fetch of ${repo} was stopped after ${FETCH_TIMEOUT_MS / 60_000} minutes without finishing.`,
        )
      }
    }
  }
}
