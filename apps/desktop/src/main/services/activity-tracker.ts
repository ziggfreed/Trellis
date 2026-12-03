/**
 * Works out how much background work Trellis should do, from two things:
 * how visible its window is, and whether the computer is asleep.
 *
 * WHY sleep matters: reports of a laptop slowing down began after waking
 * it with Trellis open. Waking is when file watching can break, saved
 * logins have expired and the network isn't back yet, and every timer
 * fires at once. So while asleep everything is paused as if the window
 * were hidden, and on waking Trellis waits WAKE_DELAY_MS for the computer
 * to settle before resuming, then calls `onWake` (which restarts the file
 * watcher and logs the app's state).
 *
 * Kept free of Electron so it can be unit tested with fake timers; index.ts
 * connects it to the window and to Electron's powerMonitor.
 */
import type { Activity } from './refresh-scheduler'

/** How long to wait after waking before background work resumes. */
export const WAKE_DELAY_MS = 30_000

export class ActivityTracker {
  private window: Activity = 'active'
  private asleep = false
  /** Waiting for the computer to settle after waking. */
  private waking: NodeJS.Timeout | null = null
  private last: Activity = 'active'

  constructor(
    /** Called with the new activity whenever it changes. */
    private readonly onChange: (activity: Activity) => void,
    /** Called once work resumes after waking from sleep. */
    private readonly onWake: () => void = () => {},
  ) {}

  /** The window became focused, visible behind other apps, or hidden. */
  setWindow(activity: Activity): void {
    this.window = activity
    this.update()
  }

  /** The computer is going to sleep. */
  suspend(): void {
    if (this.waking) clearTimeout(this.waking)
    this.waking = null
    this.asleep = true
    this.update()
  }

  /** The computer woke up: resume after WAKE_DELAY_MS. */
  resume(): void {
    if (!this.asleep || this.waking) return
    this.waking = setTimeout(() => {
      this.waking = null
      this.asleep = false
      this.update()
      this.onWake()
    }, WAKE_DELAY_MS)
  }

  dispose(): void {
    if (this.waking) clearTimeout(this.waking)
    this.waking = null
  }

  /** The activity background work should follow right now. */
  get current(): Activity {
    return this.asleep ? 'hidden' : this.window
  }

  private update(): void {
    const activity = this.current
    if (activity === this.last) return
    this.last = activity
    this.onChange(activity)
  }
}
