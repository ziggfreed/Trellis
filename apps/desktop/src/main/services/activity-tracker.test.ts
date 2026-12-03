/** Tests for ActivityTracker: window visibility combined with sleep and waking. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActivityTracker, WAKE_DELAY_MS } from './activity-tracker'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
  const changes: string[] = []
  const onWake = vi.fn()
  const tracker = new ActivityTracker((activity) => changes.push(activity), onWake)
  return { tracker, changes, onWake }
}

describe('ActivityTracker', () => {
  it('follows the window, reporting only real changes', () => {
    const { tracker, changes } = setup()
    tracker.setWindow('active')
    tracker.setWindow('background')
    tracker.setWindow('background')
    tracker.setWindow('hidden')
    expect(changes).toEqual(['background', 'hidden'])
  })

  it('pauses while asleep and resumes a while after waking', () => {
    const { tracker, changes, onWake } = setup()
    tracker.suspend()
    expect(tracker.current).toBe('hidden')
    // The window being focused while asleep (or just after waking) changes nothing yet.
    tracker.setWindow('active')
    tracker.resume()
    vi.advanceTimersByTime(WAKE_DELAY_MS - 1)
    expect(tracker.current).toBe('hidden')
    expect(onWake).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(tracker.current).toBe('active')
    expect(onWake).toHaveBeenCalledTimes(1)
    expect(changes).toEqual(['hidden', 'active'])
  })

  it('keeps the window state chosen while asleep', () => {
    const { tracker } = setup()
    tracker.suspend()
    tracker.setWindow('hidden')
    tracker.resume()
    vi.advanceTimersByTime(WAKE_DELAY_MS)
    expect(tracker.current).toBe('hidden')
  })

  it('going back to sleep before settling cancels the wake-up', () => {
    const { tracker, onWake } = setup()
    tracker.suspend()
    tracker.resume()
    vi.advanceTimersByTime(WAKE_DELAY_MS / 2)
    tracker.suspend()
    vi.advanceTimersByTime(WAKE_DELAY_MS)
    expect(tracker.current).toBe('hidden')
    expect(onWake).not.toHaveBeenCalled()
  })

  it('ignores a wake-up without a sleep', () => {
    const { tracker, onWake } = setup()
    tracker.resume()
    vi.advanceTimersByTime(WAKE_DELAY_MS)
    expect(onWake).not.toHaveBeenCalled()
  })
})
