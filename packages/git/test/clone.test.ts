import { afterEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import {
  cloneProgressTracker,
  cloneRepository,
  getHead,
  getLog,
  getSubmodules,
  initRepository,
  listRemoteBranches,
  parseCloneProgress,
  parseRemoteBranches,
} from '../src'
import { createRepoWithRemote, createTempDir, createTempRepo, type TempRepo } from './helpers'

const cleanups: (TempRepo | string)[] = []
afterEach(async () => {
  for (const item of cleanups.splice(0)) {
    if (typeof item === 'string')
      await rm(item, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    else await item.cleanup()
  }
})

describe('parseCloneProgress', () => {
  it('returns the latest progress line in a chunk', () => {
    const chunk = 'Receiving objects:  45% (45/100)\rReceiving objects:  46% (46/100)\r'
    expect(parseCloneProgress(chunk)).toEqual({ phase: 'Receiving objects', percent: 46 })
  })

  it('understands server-side progress', () => {
    expect(parseCloneProgress('remote: Counting objects: 10% (1/10)\r')).toEqual({
      phase: 'Counting objects',
      percent: 10,
    })
  })

  it('ignores other output', () => {
    expect(parseCloneProgress("Cloning into 'repo'...\n")).toBeNull()
  })
})

describe('cloneRepository', () => {
  it('clones a repository', async () => {
    const { repo, remote } = await createRepoWithRemote()
    const parent = await createTempDir()
    cleanups.push(repo, remote, parent)
    const target = join(parent, 'clone')
    await cloneRepository(remote.path, target)
    expect((await getLog(target)).map((c) => c.subject)).toEqual(['initial commit'])
  })

  it('fails for a bad URL', async () => {
    const parent = await createTempDir()
    cleanups.push(parent)
    await expect(cloneRepository(join(parent, 'nope'), join(parent, 'x'))).rejects.toThrow()
  })
})

describe('cloneProgressTracker', () => {
  it('labels progress from submodule clones with the submodule path', () => {
    const track = cloneProgressTracker(join('/work', 'app'))
    expect(track("Cloning into 'app'...\nReceiving objects:  50% (1/2)\r")).toEqual({
      phase: 'Receiving objects',
      percent: 50,
    })
    expect(track(`Cloning into '${join('/work', 'app', 'libs', 'ui')}'...\n`)).toEqual({
      phase: 'Cloning submodule libs/ui',
      percent: 0,
    })
    expect(track('Receiving objects:  10% (1/10)\r')).toEqual({
      phase: 'Submodule libs/ui: Receiving objects',
      percent: 10,
    })
    expect(track("Submodule path 'libs/ui': checked out 'abc'\n")).toBeNull()
  })
})

describe('parseRemoteBranches', () => {
  it('lists branches with the default branch first', () => {
    const output = [
      'ref: refs/heads/main\tHEAD',
      'aaa\tHEAD',
      'aaa\trefs/heads/develop',
      'aaa\trefs/heads/feature/x',
      'aaa\trefs/heads/main',
      '',
    ].join('\n')
    expect(parseRemoteBranches(output)).toEqual({
      branches: ['main', 'develop', 'feature/x'],
      defaultBranch: 'main',
    })
  })

  it('copes with an empty repository', () => {
    expect(parseRemoteBranches('')).toEqual({ branches: [], defaultBranch: null })
  })
})

describe('clone options', () => {
  it('lists a remote repository’s branches and clones a chosen one', async () => {
    const { repo, remote } = await createRepoWithRemote()
    const parent = await createTempDir()
    cleanups.push(repo, remote, parent)
    await repo.git('switch', '-q', '-c', 'develop')
    await repo.write('develop.txt', 'develop\n')
    await repo.commit('work on develop')
    await repo.git('push', '-q', 'origin', 'develop')

    expect(await listRemoteBranches(remote.path)).toEqual({
      branches: ['main', 'develop'],
      defaultBranch: 'main',
    })
    const target = join(parent, 'clone')
    await cloneRepository(remote.path, target, { branch: 'develop' })
    expect(await getHead(target)).toMatchObject({ kind: 'branch', name: 'develop' })
    expect((await getLog(target))[0]?.subject).toBe('work on develop')
  })

  it('fails clearly when the branch doesn’t exist', async () => {
    const { repo, remote } = await createRepoWithRemote()
    const parent = await createTempDir()
    cleanups.push(repo, remote, parent)
    await expect(
      cloneRepository(remote.path, join(parent, 'clone'), { branch: 'nope' }),
    ).rejects.toThrow(/nope/)
  })

  it('clones submodules too when asked', async () => {
    const { repo, remote } = await createRepoWithRemote()
    const library = await createTempRepo()
    const parent = await createTempDir()
    cleanups.push(repo, remote, library, parent)
    await library.write('lib.txt', 'library\n')
    await library.commit('library')
    // Local folders as submodule URLs need this since git 2.38 (a security default).
    await repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', library.path, 'lib')
    await repo.commit('add lib')
    await repo.git('push', '-q', 'origin', 'main')

    process.env.GIT_CONFIG_COUNT = '1'
    process.env.GIT_CONFIG_KEY_0 = 'protocol.file.allow'
    process.env.GIT_CONFIG_VALUE_0 = 'always'
    try {
      const plain = join(parent, 'plain')
      await cloneRepository(remote.path, plain)
      expect((await getSubmodules(plain))[0]?.state).toBe('uninitialized')
      const full = join(parent, 'full')
      await cloneRepository(remote.path, full, { recurseSubmodules: true })
      expect((await getSubmodules(full))[0]?.state).toBe('ok')
    } finally {
      delete process.env.GIT_CONFIG_COUNT
      delete process.env.GIT_CONFIG_KEY_0
      delete process.env.GIT_CONFIG_VALUE_0
    }
  })
})

describe('initRepository', () => {
  it('creates the folder and an empty repository', async () => {
    const parent = await createTempDir()
    cleanups.push(parent)
    const dir = join(parent, 'new', 'repo')
    await initRepository(dir)
    expect(existsSync(join(dir, '.git'))).toBe(true)
    expect((await getHead(dir)).kind).toBe('branch')
  })
})
