/**
 * When to restart a helper process that keeps exiting (the file watcher).
 *
 * WHY: the watcher used to be restarted 2 seconds after every exit, with no
 * limit. If it died straight away each time (file watching on Windows can
 * break after the laptop sleeps), that became a new process every 2
 * seconds, each re-scanning every open repository and triggering a full
 * refresh, forever: steady load on the whole computer that never showed up
 * as one busy process. Now the wait doubles after each exit, and after
 * MAX_RESTARTS in a row we stop trying (the app still refreshes when its
 * window gets focus). A process that ran for STABLE_MS counts as healthy,
 * which starts the count again.
 *
 * Kept free of Electron so it can be unit tested.
 */

/** Wait before the first restart; doubles each time after that. */
export const FIRST_DELAY_MS = 2000
/** The longest wait between restarts. */
export const MAX_DELAY_MS = 5 * 60_000
/** Give up after this many exits in a row. */
export const MAX_RESTARTS = 8
/** A process that ran this long was working: its exit starts a new count. */
export const STABLE_MS = 60_000

export class RestartPolicy {
  /** Exits in a row, each within STABLE_MS of starting. */
  private failures = 0
  private startedAt = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** The process was (re)started. */
  started(): void {
    this.startedAt = this.now()
  }

  /**
   * The process exited unexpectedly. Returns how long to wait before
   * restarting it, or null to stop trying.
   */
  exited(): number | null {
    if (this.now() - this.startedAt >= STABLE_MS) this.failures = 0
    this.failures++
    if (this.failures > MAX_RESTARTS) return null
    return Math.min(FIRST_DELAY_MS * 2 ** (this.failures - 1), MAX_DELAY_MS)
  }

  /** How many exits in a row so far. */
  get exitsInARow(): number {
    return this.failures
  }

  /** Forget past failures (e.g. after waking from sleep, try again from scratch). */
  reset(): void {
    this.failures = 0
  }
}
