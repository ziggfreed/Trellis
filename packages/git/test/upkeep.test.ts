/** Background housekeeping: refreshing index timestamps and the commit-graph. */
import { existsSync } from 'node:fs'
import { utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetch,
  getStatusTimed,
  hasCommitGraph,
  refreshIndex,
  runGit,
  STALE_LOCK_MS,
  writeCommitGraph,
} from '../src'
import { createRepoWithRemote, createTempRepo, type TempRepo } from './helpers'

const cleanups: TempRepo[] = []

/** Where a repository's split commit-graph files live. */
async function commitGraphsDir(repo: TempRepo): Promise<string> {
  const info = (
    await repo.git('rev-parse', '--path-format=absolute', '--git-path', 'objects/info')
  ).trim()
  return join(info, 'commit-graphs')
}
afterEach(async () => {
  for (const repo of cleanups.splice(0)) await repo.cleanup()
})

/**
 * Whether git sees files whose saved timestamps don't match the disk.
 * `diff-files` never updates the index itself, so it shows what a status
 * run with GIT_OPTIONAL_LOCKS=0 would have to read again.
 */
async function hasStaleTimestamps(repo: TempRepo): Promise<boolean> {
  const result = await runGit(['diff-files', '--quiet'], { cwd: repo.path, okExitCodes: [0, 1] })
  return result.exitCode === 1
}

describe('refreshIndex', () => {
  it('saves new timestamps of files that were touched but not changed', async () => {
    const repo = await createTempRepo()
    cleanups.push(repo)
    await repo.write('a.txt', 'a\n')
    await repo.commit('add a')
    // Like a build tool or sync program touching the file: same contents, new time.
    const later = new Date(Date.now() + 60_000)
    await utimes(join(repo.path, 'a.txt'), later, later)
    expect(await hasStaleTimestamps(repo)).toBe(true)

    await refreshIndex(repo.path)
    expect(await hasStaleTimestamps(repo)).toBe(false)
  })

  it('leaves real changes alone (nothing gets staged)', async () => {
    const repo = await createTempRepo()
    cleanups.push(repo)
    await repo.write('a.txt', 'a\n')
    await repo.commit('add a')
    await repo.write('a.txt', 'changed\n')
    await refreshIndex(repo.path)
    const { status } = await getStatusTimed(repo.path)
    expect(status.files).toMatchObject([{ path: 'a.txt', staged: null, unstaged: 'modified' }])
  })
})

describe('commit-graph', () => {
  it('writes one when there is none', async () => {
    const repo = await createTempRepo()
    cleanups.push(repo)
    await repo.write('a.txt', 'a\n')
    await repo.commit('add a')
    expect(await hasCommitGraph(repo.path)).toBe(false)
    await writeCommitGraph(repo.path)
    expect(await hasCommitGraph(repo.path)).toBe(true)
  })

  it("doesn't make fetches fail when a commit-graph write holds the lock", async () => {
    // A fetch that wrote the commit-graph itself failed (exit code 128)
    // whenever another write held the lock, though the fetch had worked.
    const { repo, remote } = await createRepoWithRemote()
    cleanups.push(repo, remote)
    await writeCommitGraph(repo.path)
    await writeFile(join(await commitGraphsDir(repo), 'commit-graph-chain.lock'), '')
    await expect(fetch(repo.path, 'origin')).resolves.toBeUndefined()
  })

  it('clears a lock file left behind by a killed write, but not a fresh one', async () => {
    const repo = await createTempRepo()
    cleanups.push(repo)
    await repo.write('a.txt', 'a\n')
    await repo.commit('add a')
    await writeCommitGraph(repo.path)
    await repo.write('b.txt', 'b\n')
    await repo.commit('add b')
    const lock = join(await commitGraphsDir(repo), 'commit-graph-chain.lock')

    // A fresh lock may belong to a write that's running: leave it, and fail.
    await writeFile(lock, '')
    await expect(writeCommitGraph(repo.path)).rejects.toThrow(/lock/i)

    // An old one can't: remove it and write.
    const old = new Date(Date.now() - STALE_LOCK_MS * 2)
    await utimes(lock, old, old)
    await writeCommitGraph(repo.path)
    expect(existsSync(lock)).toBe(false)
  })
})
