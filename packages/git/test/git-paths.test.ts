/**
 * Tests for the cached git folder lookups.
 */
import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { gitDir, gitPath, gitPathsOf } from '../src'
import { createTempRepo, type TempRepo } from './helpers'

let r: TempRepo | undefined
afterEach(async () => {
  await r?.cleanup()
  r = undefined
})

const real = (path: string) => realpathSync.native(path)
/**
 * Compare paths as the OS sees them: git answers with forward slashes even
 * on Windows ("C:/Users/..."), while Node's join uses backslashes there.
 * resolve() turns both into the same form.
 */
const same = (path: string) => resolve(path)

describe('gitDir / gitPath', () => {
  it('finds the git folder and files in it', async () => {
    r = await createTempRepo()
    expect(real(await gitDir(r.path))).toBe(real(join(r.path, '.git')))
    expect(same(await gitPath(r.path, 'index'))).toBe(same(join(await gitDir(r.path), 'index')))
  })

  it('looks up several paths at once, in order', async () => {
    r = await createTempRepo()
    const dir = await gitDir(r.path)
    const paths = await gitPathsOf(r.path, ['HEAD', 'index', 'refs'])
    expect(paths.map(same)).toEqual(['HEAD', 'index', 'refs'].map((name) => same(join(dir, name))))
  })
})
