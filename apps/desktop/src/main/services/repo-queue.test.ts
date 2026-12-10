import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BUSY_DELAY_MS,
  onBusy,
  onSlowWait,
  runExclusive,
  SLOW_WAIT_MS,
  runInBackground,
  type BusyNotice,
} from './repo-queue'

let notices: BusyNotice[]
beforeEach(() => {
  vi.useFakeTimers()
  notices = []
  onBusy((notice) => notices.push(notice))
})
afterEach(() => vi.useRealTimers())

/** A task that finishes after `ms` (fake) milliseconds. */
const taking = (ms: number) => () =>
  new Promise<string>((resolve) => setTimeout(() => resolve('done'), ms))

describe('runExclusive', () => {
  it('reports a labelled task that takes a while, then reports it finished', async () => {
    const result = runExclusive('/repo', taking(BUSY_DELAY_MS * 3), 'Merge feature')
    await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS)
    expect(notices).toEqual([{ id: expect.any(Number), repoPath: '/repo', label: 'Merge feature' }])
    await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS * 2)
    expect(await result).toBe('done')
    expect(notices[1]).toEqual({ id: notices[0]!.id, repoPath: '/repo', label: null })
  })

  it('says nothing about quick tasks or unlabelled ones', async () => {
    const quick = runExclusive('/repo', taking(BUSY_DELAY_MS / 2), 'Stage 1 file')
    const unlabelled = runExclusive('/repo', taking(BUSY_DELAY_MS * 3))
    await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS * 5)
    await Promise.all([quick, unlabelled])
    expect(notices).toEqual([])
  })

  it('reports a task that waited a long time for an earlier one', async () => {
    const waits: unknown[] = []
    onSlowWait((wait) => waits.push(wait))
    const first = runExclusive('/repo', taking(SLOW_WAIT_MS * 2), 'Merge feature')
    const second = runExclusive('/repo', taking(10), 'Checkout main')
    const quick = runExclusive('/other', taking(10))
    await vi.advanceTimersByTimeAsync(SLOW_WAIT_MS * 3)
    await Promise.all([first, second, quick])
    expect(waits).toEqual([
      { repoPath: '/repo', label: 'Checkout main', waitedMs: expect.any(Number) },
    ])
    onSlowWait(() => {})
  })

  it('reports a failed task as finished too', async () => {
    const failing = runExclusive(
      '/repo',
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('conflict')), BUSY_DELAY_MS * 2),
        ),
      'Rebase',
    )
    const caught = failing.catch((error: Error) => error.message)
    await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS * 3)
    expect(await caught).toBe('conflict')
    expect(notices.map((n) => n.label)).toEqual(['Rebase', null])
  })
})

/** A background task that finishes after `ms`, or fails as soon as it's cancelled. */
const backgroundTaking = (ms: number) => (signal: AbortSignal) =>
  new Promise<string>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'))
    const timer = setTimeout(() => resolve('fetched'), ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new Error('cancelled'))
    })
  })

describe('runInBackground', () => {
  it('runs to the end when the user starts nothing', async () => {
    const result = runInBackground('/repo', backgroundTaking(1000))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await result).toBe('fetched')
  })

  it('is cancelled when the user starts a task, which then runs straight away', async () => {
    const fetch = runInBackground('/repo', backgroundTaking(120_000))
    const fetchOutcome = fetch.catch((error: Error) => error.message)
    await vi.advanceTimersByTimeAsync(10)
    const pull = runExclusive('/repo', taking(100))
    await vi.advanceTimersByTimeAsync(100)
    expect(await fetchOutcome).toBe('cancelled')
    expect(await pull).toBe('done')
  })

  it('is cancelled while still waiting its turn', async () => {
    const first = runExclusive('/repo', taking(100))
    const signals: AbortSignal[] = []
    const fetch = runInBackground('/repo', (signal) => {
      signals.push(signal)
      return backgroundTaking(1000)(signal)
    })
    const fetchOutcome = fetch.catch((error: Error) => error.message)
    const second = runExclusive('/repo', taking(100))
    await vi.advanceTimersByTimeAsync(200)
    expect(await fetchOutcome).toBe('cancelled')
    expect(signals[0]?.aborted).toBe(true)
    await Promise.all([first, second])
  })

  it("doesn't touch background work on other repositories", async () => {
    const fetch = runInBackground('/other', backgroundTaking(1000))
    void runExclusive('/repo', taking(100))
    await vi.advanceTimersByTimeAsync(1000)
    expect(await fetch).toBe('fetched')
  })
})
