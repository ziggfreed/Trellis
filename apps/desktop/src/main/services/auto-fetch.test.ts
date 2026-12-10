/**
 * Tests for AutoFetcher: background fetches never prompt (Git Credential
 * Manager included), are stopped if they hang, and wait while paused. git
 * itself is replaced with a fake, so these run with fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetch = vi.fn()
vi.mock('@trellis/git', () => ({
  fetch: (...args: unknown[]) => fetch(...args),
  withGitContext: (_context: unknown, work: () => Promise<unknown>) => work(),
}))

const { AutoFetcher, FETCH_TIMEOUT_MS, NO_PROMPTS } = await import('./auto-fetch')
const { runExclusive } = await import('./repo-queue')

/** A fetch that only finishes when its signal is aborted (like git waiting for a login). */
function hangingFetch(_repo: string, _remote: string, options: { signal: AbortSignal }) {
  return new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('cancelled')))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  fetch.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('AutoFetcher', () => {
  it('fetches every repository without any prompts, then reports it', async () => {
    fetch.mockResolvedValue(undefined)
    const fetched: string[] = []
    const fetcher = new AutoFetcher(
      () => ['/a', '/b'],
      (repo) => fetched.push(repo),
    )
    fetcher.configure(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetched).toEqual(['/a', '/b'])
    const options = fetch.mock.calls[0]![2]
    expect(options.env).toEqual(NO_PROMPTS)
    expect(options.env.GCM_INTERACTIVE).toBe('never')
    expect(options.background).toBe(true)
    fetcher.dispose()
  })

  it('stops a fetch that hangs, logs it, and carries on with the next repository', async () => {
    fetch.mockImplementationOnce(hangingFetch).mockResolvedValue(undefined)
    const fetched: string[] = []
    const log = vi.fn()
    const fetcher = new AutoFetcher(
      () => ['/stuck', '/fine'],
      (repo) => fetched.push(repo),
      log,
    )
    fetcher.configure(10)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(fetched).toEqual([])
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS)
    expect(fetched).toEqual(['/fine'])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('/stuck was stopped'))
    fetcher.dispose()
  })

  it('gives way to an operation the user starts, without logging it as a problem', async () => {
    fetch.mockImplementationOnce(hangingFetch)
    const fetched: string[] = []
    const log = vi.fn()
    const fetcher = new AutoFetcher(
      () => ['/repo'],
      (repo) => fetched.push(repo),
      log,
    )
    fetcher.configure(1)
    await vi.advanceTimersByTimeAsync(60_000)
    // The user clicks Pull while the background fetch hangs: it runs straight away.
    const pull = runExclusive('/repo', async () => 'pulled')
    await vi.advanceTimersByTimeAsync(0)
    expect(await pull).toBe('pulled')
    expect(fetched).toEqual([])
    expect(log).not.toHaveBeenCalled()
    fetcher.dispose()
  })

  it('fetches only the tab on screen, or every open repository on the home screen', async () => {
    fetch.mockResolvedValue(undefined)
    const fetcher = new AutoFetcher(
      () => ['/a', '/b', '/c'],
      () => {},
    )
    fetcher.configure(1)
    fetcher.setActiveRepo('/b')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(['/b'])
    fetch.mockClear()
    fetcher.setActiveRepo(null) // home screen
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(['/a', '/b', '/c'])
    fetcher.dispose()
  })

  it('fetches a tab straight away when opened, if its last fetch is older than the interval', async () => {
    fetch.mockResolvedValue(undefined)
    const fetcher = new AutoFetcher(
      () => ['/a', '/b'],
      () => {},
    )
    fetcher.configure(10)
    // Right after launch nothing is due yet (as before: the first fetch is one interval in).
    fetcher.setActiveRepo('/a')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(10 * 60_000) // a round: fetches /a only
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(['/a'])
    fetcher.setActiveRepo('/b') // never fetched, and the app has run a full interval
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch.mock.calls.map((call) => call[0])).toEqual(['/a', '/b'])
    fetcher.setActiveRepo('/a') // fetched moments ago: not again
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(2)
    fetcher.dispose()
  })

  it('skips rounds while paused and catches up when unpaused', async () => {
    fetch.mockResolvedValue(undefined)
    const fetcher = new AutoFetcher(
      () => ['/a'],
      () => {},
    )
    fetcher.configure(1)
    fetcher.setPaused(true)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(fetch).not.toHaveBeenCalled()
    fetcher.setPaused(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    fetcher.dispose()
  })
})
