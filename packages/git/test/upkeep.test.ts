/** Background housekeeping: refreshing index timestamps and the commit-graph. */
import { utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetch,
  getStatusTimed,
  hasCommitGraph,
  onGitCommand,
  refreshIndex,
  runGit,
  writeCommitGraph,
  type GitCommandEvent,
} from '../src'
import { createRepoWithRemote, createTempRepo, type TempRepo } from './helpers'

const cleanups: TempRepo[] = []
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

  it('is kept current by fetches, without changing the command plugins and the log see', async () => {
    const { repo, remote } = await createRepoWithRemote()
    cleanups.push(repo, remote)
    const events: GitCommandEvent[] = []
    const stop = onGitCommand((event) => events.push(event))
    await fetch(repo.path, 'origin')
    stop()
    expect(await hasCommitGraph(repo.path)).toBe(true)
    expect(events.find((e) => e.args.includes('--prune'))?.args[0]).toBe('fetch')
  })
})
