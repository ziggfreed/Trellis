import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearRepoGitIdentity,
  getGitIdentity,
  setGlobalGitIdentity,
  setRepoGitIdentity,
} from '../src'
import { createTempDir, createTempRepo, type TempRepo } from './helpers'

describe('git identity', () => {
  let repo: TempRepo | undefined
  afterEach(async () => {
    await repo?.cleanup()
    repo = undefined
  })

  /** A throwaway global config file, so the real one isn't touched. */
  async function isolatedEnv() {
    return { GIT_CONFIG_GLOBAL: join(await createTempDir(), 'gitconfig') }
  }

  it('reports a missing global identity, then saves one', async () => {
    const env = await isolatedEnv()
    expect(await getGitIdentity(null, { env })).toEqual({ name: null, email: null, scope: null })
    await setGlobalGitIdentity('Ada Lovelace', 'ada@example.com', { env })
    expect(await getGitIdentity(null, { env })).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      scope: 'global',
    })
  })

  it('reads the identity a repository would use', async () => {
    repo = await createTempRepo()
    const env = await isolatedEnv()
    // createTempRepo sets a local identity, which wins over the global one.
    expect(await getGitIdentity(repo.path, { env })).toEqual({
      name: 'Trellis Test',
      email: 'test@example.com',
      scope: 'local',
    })
  })

  it('saves and clears a repository’s own identity', async () => {
    repo = await createTempRepo()
    const env = await isolatedEnv()
    await setGlobalGitIdentity('Ada Lovelace', 'ada@example.com', { env })

    await setRepoGitIdentity(repo.path, 'Ada at Work', 'ada@work.example')
    expect(await getGitIdentity(repo.path, { env })).toEqual({
      name: 'Ada at Work',
      email: 'ada@work.example',
      scope: 'local',
    })

    // Back to the global identity; clearing twice is harmless.
    await clearRepoGitIdentity(repo.path)
    await clearRepoGitIdentity(repo.path)
    expect(await getGitIdentity(repo.path, { env })).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      scope: 'global',
    })
  })

  it('reports the more specific place when name and email are set in different ones', async () => {
    repo = await createTempRepo()
    const env = await isolatedEnv()
    await setGlobalGitIdentity('Ada Lovelace', 'ada@example.com', { env })
    await repo.git('config', '--unset', 'user.name')
    expect(await getGitIdentity(repo.path, { env })).toEqual({
      name: 'Ada Lovelace',
      email: 'test@example.com',
      scope: 'local',
    })
  })
})
