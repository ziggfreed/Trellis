/**
 * Tests for switching branch with uncommitted changes in the way: the
 * prediction (clean, conflicts, new files) and stash → switch → reapply.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkoutBranch, planStashSwitch, stashSwitch } from '../src'
import { createTempRepo, type TempRepo } from './helpers'

let r: TempRepo | undefined
afterEach(async () => {
  await r?.cleanup()
  r = undefined
})

/**
 * main: shared.txt (5 lines) and other.txt; "feature" changes line 1 of
 * shared.txt and other.txt. Back on main, nothing changed yet.
 */
async function setup() {
  r = await createTempRepo()
  await r.write('shared.txt', 'one\ntwo\nthree\nfour\nfive\n')
  await r.write('other.txt', 'other\n')
  await r.commit('base')
  await r.git('switch', '-q', '-c', 'feature')
  await r.write('shared.txt', 'ONE\ntwo\nthree\nfour\nfive\n')
  await r.write('other.txt', 'other on feature\n')
  await r.commit('feature work')
  await r.git('switch', '-q', 'main')
  return r
}
const stashCount = async (repo: TempRepo) =>
  (await repo.git('stash', 'list')).split('\n').filter(Boolean).length
const read = (repo: TempRepo, file: string) => readFile(join(repo.path, file), 'utf8')

describe('planStashSwitch', () => {
  it('is clean when the changes touch other lines than the target', async () => {
    const repo = await setup()
    await repo.write('shared.txt', 'one\ntwo\nthree\nfour\nFIVE\n') // line 5; feature changed line 1
    expect(await planStashSwitch(repo.path, 'feature')).toEqual({ reapply: 'clean' })
    // Nothing was changed by predicting.
    expect(await stashCount(repo)).toBe(0)
    expect(await read(repo, 'shared.txt')).toBe('one\ntwo\nthree\nfour\nFIVE\n')
  })

  it('lists the files that would conflict, including new files the target also has', async () => {
    const repo = await setup()
    await repo.git('switch', '-q', 'feature')
    await repo.write('only-on-feature.txt', 'f\n')
    await repo.git('add', '.')
    await repo.git('commit', '-qm', 'feature file')
    await repo.git('switch', '-q', 'main')
    await repo.write('other.txt', 'my other\n') // feature changed the same line
    await repo.write('only-on-feature.txt', 'mine\n') // untracked here, tracked on feature
    expect(await planStashSwitch(repo.path, 'feature')).toEqual({
      reapply: 'conflicts',
      files: ['only-on-feature.txt', 'other.txt'],
    })
  })
})

describe('stashSwitch', () => {
  it('stashes, switches and brings the changes back, leaving no stash', async () => {
    const repo = await setup()
    await repo.write('shared.txt', 'one\ntwo\nthree\nfour\nFIVE\n')
    await repo.git('add', 'shared.txt') // staged, and stays staged
    await repo.write('new.txt', 'new\n')
    const result = await stashSwitch(repo.path, () => checkoutBranch(repo.path, 'feature'), {
      reapply: true,
      message: 'switching',
    })
    expect(result).toEqual({ reapplied: true, stashKept: false, conflicts: false })
    expect((await repo.git('branch', '--show-current')).trim()).toBe('feature')
    expect(await read(repo, 'shared.txt')).toBe('ONE\ntwo\nthree\nfour\nFIVE\n')
    expect(await read(repo, 'new.txt')).toBe('new\n')
    expect((await repo.git('diff', '--cached', '--name-only')).trim()).toBe('shared.txt')
    expect(await stashCount(repo)).toBe(0)
  })

  it('without reapplying, keeps the changes in the stash', async () => {
    const repo = await setup()
    await repo.write('other.txt', 'my other\n')
    const result = await stashSwitch(repo.path, () => checkoutBranch(repo.path, 'feature'), {
      reapply: false,
      message: 'switching to feature',
    })
    expect(result).toEqual({ reapplied: false, stashKept: true, conflicts: false })
    expect(await read(repo, 'other.txt')).toBe('other on feature\n')
    expect(await repo.git('stash', 'list')).toContain('switching to feature')
  })

  it('puts the changes back if switching fails', async () => {
    const repo = await setup()
    await repo.write('other.txt', 'my other\n')
    await expect(
      stashSwitch(repo.path, () => checkoutBranch(repo.path, 'no-such-branch'), {
        reapply: true,
        message: 'switching',
      }),
    ).rejects.toThrow()
    expect((await repo.git('branch', '--show-current')).trim()).toBe('main')
    expect(await read(repo, 'other.txt')).toBe('my other\n')
    expect(await stashCount(repo)).toBe(0)
  })
})
