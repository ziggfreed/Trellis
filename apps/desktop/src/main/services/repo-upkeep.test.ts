import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_GAP_MS, RepoUpkeep, SLOW_STATUS_MS, type UpkeepGit } from './repo-upkeep'
import { runExclusive } from './repo-queue'

let clock = 0
let git: UpkeepGit & { refreshIndex: ReturnType<typeof vi.fn> }
beforeEach(() => {
  clock = 1_000_000
  git = {
    refreshIndex: vi.fn(async () => {}),
    hasCommitGraph: vi.fn(async () => false),
    writeCommitGraph: vi.fn(async () => {}),
  }
})
afterEach(() => vi.restoreAllMocks())

const upkeep = () =>
  new RepoUpkeep(
    git,
    () => {},
    () => clock,
  )
/** Let queued promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('index refresh', () => {
  it('refreshes after a slow status, but not after a quick one', async () => {
    const u = upkeep()
    u.noteStatus('/repo', SLOW_STATUS_MS / 2)
    await settle()
    expect(git.refreshIndex).not.toHaveBeenCalled()
    u.noteStatus('/repo', SLOW_STATUS_MS * 3)
    await settle()
    expect(git.refreshIndex).toHaveBeenCalledTimes(1)
  })

  it('waits MIN_GAP_MS between refreshes', async () => {
    const u = upkeep()
    u.noteStatus('/repo', 1000)
    await settle()
    u.noteStatus('/repo', 100) // the baseline after the refresh
    clock += MIN_GAP_MS / 2
    u.noteStatus('/repo', 1000)
    await settle()
    expect(git.refreshIndex).toHaveBeenCalledTimes(1)
    clock += MIN_GAP_MS
    u.noteStatus('/repo', 1000)
    await settle()
    expect(git.refreshIndex).toHaveBeenCalledTimes(2)
  })

  it("doesn't keep refreshing a repository whose status is slow anyway", async () => {
    const u = upkeep()
    u.noteStatus('/repo', 400)
    await settle()
    u.noteStatus('/repo', 380) // the refresh didn't help: this is just how long it takes
    for (let i = 0; i < 5; i++) {
      clock += MIN_GAP_MS * 2
      u.noteStatus('/repo', 420)
      await settle()
    }
    expect(git.refreshIndex).toHaveBeenCalledTimes(1)
    // ...but a status twice as slow as usual is worth another go.
    u.noteStatus('/repo', 900)
    await settle()
    expect(git.refreshIndex).toHaveBeenCalledTimes(2)
  })

  it('gives way to an operation the user starts', async () => {
    let signal: AbortSignal | undefined
    git.refreshIndex.mockImplementation(
      (_repo: string, s: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal = s
          s.addEventListener('abort', () => reject(new Error('cancelled')))
        }),
    )
    const u = upkeep()
    u.noteStatus('/repo', 1000)
    await settle()
    expect(await runExclusive('/repo', async () => 'pulled')).toBe('pulled')
    expect(signal?.aborted).toBe(true)
  })
})

describe('commit-graph', () => {
  it('writes one the first time a repository without one is opened', async () => {
    const u = upkeep()
    await u.repoOpened('/repo')
    await u.repoOpened('/repo')
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(1)
  })

  it('leaves a repository that has one alone, and logs failures', async () => {
    const log = vi.fn()
    vi.mocked(git.hasCommitGraph).mockImplementation(async (repo) => repo === '/has')
    vi.mocked(git.writeCommitGraph).mockRejectedValue(new Error('disk full'))
    const u = new RepoUpkeep(git, log, () => clock)
    await u.repoOpened('/has')
    await u.repoOpened('/broken')
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('disk full'))
  })

  it('adds new commits after each fetch, even when a graph exists', async () => {
    vi.mocked(git.hasCommitGraph).mockResolvedValue(true)
    const u = upkeep()
    await u.repoOpened('/repo')
    expect(git.writeCommitGraph).not.toHaveBeenCalled()
    await u.fetched('/repo')
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(1)
  })

  it('never runs two writes of one repository at once, and folds waiting ones together', async () => {
    let running = 0
    let most = 0
    const finishers: (() => void)[] = []
    vi.mocked(git.writeCommitGraph).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          running++
          most = Math.max(most, running)
          finishers.push(() => {
            running--
            resolve()
          })
        }),
    )
    const u = upkeep()
    // Opening the tab and its background fetch finishing at the same moment
    // used to start two writes, and the loser failed the fetch.
    const opened = u.repoOpened('/repo')
    await settle()
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(1)
    // Two fetches finish while that write runs.
    const fetchedA = u.fetched('/repo')
    const fetchedB = u.fetched('/repo')
    await settle()
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(1)
    finishers.shift()!()
    await settle()
    // The two fetches share one write after the first.
    expect(git.writeCommitGraph).toHaveBeenCalledTimes(2)
    finishers.shift()!()
    await Promise.all([opened, fetchedA, fetchedB])
    expect(most).toBe(1)
  })
})
