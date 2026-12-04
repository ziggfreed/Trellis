/**
 * Tests for RefreshScheduler: debouncing, rate limiting, pausing while
 * hidden, backing off when a repository changes non-stop, and skipping
 * refreshes when only ignored files changed. Uses fake timers, so the
 * times below are exact.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_GAP_MS,
  BACKGROUND_GAP_MS,
  BURST_GAP_MS,
  BURST_LIMIT,
  CALM_MS,
  DEBOUNCE_MS,
  MAX_FILTERED_PATHS,
  MAX_WAIT_MS,
  RefreshScheduler,
  type RefreshSchedulerOptions,
} from './refresh-scheduler'

const REPO = '/repo'

function setup(options: Partial<RefreshSchedulerOptions> = {}) {
  const emitted: { repo: string; scope: string; at: number }[] = []
  const scheduler = new RefreshScheduler({
    emit: (repo, scope) => emitted.push({ repo, scope, at: Date.now() }),
    ...options,
  })
  return { scheduler, emitted }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('RefreshScheduler', () => {
  it('reports a burst of changes once, after things go quiet', async () => {
    const { scheduler, emitted } = setup()
    scheduler.add(REPO, 'status', ['a.txt'])
    await vi.advanceTimersByTimeAsync(100)
    scheduler.add(REPO, 'status', ['b.txt'])
    scheduler.add(REPO, 'all', null)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1)
    expect(emitted).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(emitted).toEqual([{ repo: REPO, scope: 'all', at: 100 + DEBOUNCE_MS }])
  })

  it('never holds changes longer than MAX_WAIT_MS, even if they keep coming', async () => {
    const { scheduler, emitted } = setup()
    for (let t = 0; t < MAX_WAIT_MS + 500; t += 100) {
      scheduler.add(REPO, 'status', [`f${t}.txt`])
      await vi.advanceTimersByTimeAsync(100)
    }
    expect(emitted[0]?.at).toBe(MAX_WAIT_MS)
  })

  it('leaves at least a gap between refreshes, longer in the background', async () => {
    const { scheduler, emitted } = setup()
    scheduler.add(REPO, 'status', null)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    scheduler.add(REPO, 'status', null)
    await vi.advanceTimersByTimeAsync(5000)
    expect(emitted.map((e) => e.at)).toEqual([DEBOUNCE_MS, DEBOUNCE_MS + ACTIVE_GAP_MS])

    scheduler.setActivity('background')
    const start = Date.now()
    scheduler.add(REPO, 'status', null)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    // The last refresh was long enough ago: only the debounce applies.
    expect(emitted[2]?.at).toBe(start + DEBOUNCE_MS)
    scheduler.add(REPO, 'status', null)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(emitted[3]!.at - emitted[2]!.at).toBe(BACKGROUND_GAP_MS)
  })

  it('holds changes while hidden and reports them once when shown again', async () => {
    const { scheduler, emitted } = setup()
    scheduler.setActivity('hidden')
    scheduler.add(REPO, 'status', ['a.txt'])
    scheduler.add(REPO, 'all', null)
    scheduler.add('/other', 'status', null)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(emitted).toEqual([])

    scheduler.setActivity('active')
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(emitted.map(({ repo, scope }) => ({ repo, scope }))).toEqual([
      { repo: REPO, scope: 'all' },
      { repo: '/other', scope: 'status' },
    ])
  })

  it('stops a pending refresh when the window is hidden before it fires', async () => {
    const { scheduler, emitted } = setup()
    scheduler.add(REPO, 'status', null)
    scheduler.setActivity('hidden')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(emitted).toEqual([])
  })

  it('slows down and logs once when a repository keeps changing', async () => {
    const onBurst = vi.fn()
    const { scheduler, emitted } = setup({ onBurst })
    // Something changes the repository every 400 ms (just slower than the
    // debounce, like a refresh loop would), for two minutes.
    for (let t = 0; t < 120_000; t += 400) {
      scheduler.add(REPO, 'all', null)
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(onBurst).toHaveBeenCalledTimes(1)
    expect(onBurst).toHaveBeenCalledWith(REPO, BURST_LIMIT)
    const gaps = emitted.slice(1).map((e, i) => e.at - emitted[i]!.at)
    // Normal pace until the burst is noticed (each change waits for the
    // debounce, so refreshes land on the 400 ms grid), then slow, for as
    // long as the changes keep coming.
    const normal = gaps.slice(0, BURST_LIMIT - 1)
    expect(normal.every((gap) => gap >= ACTIVE_GAP_MS && gap < 2 * ACTIVE_GAP_MS)).toBe(true)
    expect(gaps.slice(BURST_LIMIT - 1).every((gap) => gap === BURST_GAP_MS)).toBe(true)

    // Once quiet for a while (after the last held-back change is reported), back to normal.
    await vi.advanceTimersByTimeAsync(BURST_GAP_MS + CALM_MS)
    const before = emitted.length
    scheduler.add(REPO, 'all', null)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(emitted).toHaveLength(before + 1)
    scheduler.add(REPO, 'all', null)
    await vi.advanceTimersByTimeAsync(ACTIVE_GAP_MS)
    expect(emitted).toHaveLength(before + 2)
  })

  it('skips the refresh when every changed file is ignored', async () => {
    const filterIgnored = vi.fn(async (_repo: string, paths: string[]) =>
      paths.filter((p) => p.startsWith('build/')),
    )
    const { scheduler, emitted } = setup({ filterIgnored })
    scheduler.add(REPO, 'status', ['build/a.js', 'build/b.js'])
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(filterIgnored).toHaveBeenCalledWith(REPO, ['build/a.js', 'build/b.js'])
    expect(emitted).toEqual([])

    // One file that isn't ignored is enough to refresh.
    scheduler.add(REPO, 'status', ['build/c.js', 'src/app.ts'])
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(emitted.map((e) => e.scope)).toEqual(['status'])
  })

  it('refreshes without asking git for non-file changes or too many files', async () => {
    const filterIgnored = vi.fn(async (_repo: string, paths: string[]) => paths)
    const { scheduler, emitted } = setup({ filterIgnored })
    scheduler.add(REPO, 'status', ['build/a.js'])
    scheduler.add(REPO, 'status', null) // e.g. .git/index changed
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)

    const many = Array.from({ length: MAX_FILTERED_PATHS + 1 }, (_, i) => `build/${i}.js`)
    scheduler.add(REPO, 'status', many)
    await vi.advanceTimersByTimeAsync(5000)
    expect(filterIgnored).not.toHaveBeenCalled()
    expect(emitted).toHaveLength(2)
  })

  it('refreshes anyway if git cannot say what is ignored', async () => {
    const { scheduler, emitted } = setup({
      filterIgnored: () => Promise.reject(new Error('git broke')),
    })
    scheduler.add(REPO, 'status', ['a.txt'])
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS)
    expect(emitted).toHaveLength(1)
  })

  it('refreshes just the status when only refs were written and none moved', async () => {
    let moved = false
    const refsChanged = vi.fn(async () => moved)
    const { scheduler, emitted } = setup({ refsChanged })
    scheduler.add(REPO, 'all', null, true) // e.g. a fetch rewrote FETCH_HEAD
    await vi.advanceTimersByTimeAsync(5000)
    moved = true
    scheduler.add(REPO, 'all', null, true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(emitted.map((e) => e.scope)).toEqual(['status', 'all'])
  })

  it('checks refs only when every full-refresh reason was about refs', async () => {
    const refsChanged = vi.fn(async () => false)
    const { scheduler, emitted } = setup({ refsChanged })
    scheduler.add(REPO, 'all', null, true)
    scheduler.add(REPO, 'all', null) // e.g. .git/config changed: remotes may differ
    await vi.advanceTimersByTimeAsync(5000)
    scheduler.add(REPO, 'status', ['a.txt'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(refsChanged).not.toHaveBeenCalled()
    expect(emitted.map((e) => e.scope)).toEqual(['all', 'status'])
  })

  it('refreshes everything if the refs check fails', async () => {
    const { scheduler, emitted } = setup({ refsChanged: () => Promise.reject(new Error('x')) })
    scheduler.add(REPO, 'all', null, true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(emitted.map((e) => e.scope)).toEqual(['all'])
  })

  it('only refreshes the tab on screen, and catches others up when their tab opens', async () => {
    const { scheduler, emitted } = setup()
    scheduler.setActiveRepo('/a')
    scheduler.add('/a', 'status', null)
    scheduler.add('/b', 'all', null)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(emitted.map((e) => e.repo)).toEqual(['/a'])

    scheduler.setActiveRepo('/b')
    await vi.advanceTimersByTimeAsync(0) // held long enough: no need to wait for the debounce
    expect(emitted.map((e) => `${e.repo} ${e.scope}`)).toEqual(['/a status', '/b all'])

    // The home screen lists every open repository: nothing is held.
    scheduler.setActiveRepo(null)
    scheduler.add('/a', 'status', null)
    scheduler.add('/c', 'status', null)
    await vi.advanceTimersByTimeAsync(5000)
    expect(emitted.map((e) => e.repo)).toEqual(['/a', '/b', '/a', '/c'])
  })

  it('drops pending changes for a repository that was closed', async () => {
    const { scheduler, emitted } = setup()
    scheduler.add(REPO, 'status', null)
    scheduler.forget(REPO)
    await vi.advanceTimersByTimeAsync(5000)
    expect(emitted).toEqual([])
  })
})
