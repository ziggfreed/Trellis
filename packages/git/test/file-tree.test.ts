/**
 * Tests for listing files (working tree and revisions) and reading a file
 * at a revision.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { listFiles, readFileAt } from '../src'
import { createTempRepo, type TempRepo } from './helpers'

let r: TempRepo | undefined
afterEach(async () => {
  await r?.cleanup()
  r = undefined
})

describe('listFiles', () => {
  it('lists tracked and new files, with ignored folders separately', async () => {
    r = await createTempRepo()
    await r.write('.gitignore', 'build/\n*.log\n')
    await r.write('src/app.ts', 'app\n')
    await r.write('README.md', 'readme\n')
    await r.commit('first')
    await r.write('src/new.ts', 'new\n') // untracked, not ignored
    await r.write('build/out.js', 'out\n') // ignored folder
    await r.write('debug.log', 'log\n') // ignored file

    expect(await listFiles(r.path, null)).toEqual({
      files: ['.gitignore', 'README.md', 'src/app.ts', 'src/new.ts'],
      ignored: ['build/', 'debug.log'],
    })
  })

  it('lists the files at a revision', async () => {
    r = await createTempRepo()
    await r.write('a.txt', 'a\n')
    const first = await r.commit('first')
    await r.write('dir/b.txt', 'b\n')
    await r.commit('second')
    expect((await listFiles(r.path, first)).files).toEqual(['a.txt'])
    expect((await listFiles(r.path, 'HEAD')).files).toEqual(['a.txt', 'dir/b.txt'])
  })
})

describe('readFileAt', () => {
  it('reads a file as it was at a revision, or says it is missing', async () => {
    r = await createTempRepo()
    await r.write('a.txt', 'old\n')
    const first = await r.commit('first')
    await r.write('a.txt', 'new\n')
    await r.commit('second')
    expect(await readFileAt(r.path, first, 'a.txt')).toEqual({ kind: 'text', text: 'old\n' })
    expect(await readFileAt(r.path, 'HEAD', 'a.txt')).toEqual({ kind: 'text', text: 'new\n' })
    expect(await readFileAt(r.path, first, 'nope.txt')).toEqual({ kind: 'missing' })
  })
})
