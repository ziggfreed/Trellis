import { describe, expect, it } from 'vitest'
import {
  buildFileTree,
  filterTree,
  foldersContaining,
  matchScore,
  parentFolders,
  rankFiles,
  visibleRows,
  type TreeFolder,
} from './file-tree'

const files = ['src/b.ts', 'src/a.ts', 'README.md', 'src/lib/util.ts', 'file10.txt', 'file2.txt']

/** Rows as "  name" strings (two spaces per level), for readable expectations. */
const show = (root: TreeFolder, open: string[], openAll = false) =>
  visibleRows(root, new Set(open), openAll).map((r) => '  '.repeat(r.depth) + r.node.name)

describe('buildFileTree / visibleRows', () => {
  it('puts folders first, sorts naturally, and only opens open folders', () => {
    const root = buildFileTree(files)
    expect(show(root, [])).toEqual(['src', 'file2.txt', 'file10.txt', 'README.md'])
    expect(show(root, ['src'])).toEqual([
      'src',
      '  lib',
      '  a.ts',
      '  b.ts',
      'file2.txt',
      'file10.txt',
      'README.md',
    ])
    expect(show(root, [], true)).toContain('    util.ts')
  })

  it('adds ignored folders (not openable) and files', () => {
    const root = buildFileTree(['src/a.ts'], ['node_modules/', 'src/debug.log'])
    const rows = visibleRows(root, new Set(['node_modules', 'src']))
    expect(rows.map((r) => [r.node.name, r.node.ignored, r.open])).toEqual([
      ['node_modules', true, false],
      ['src', false, true],
      ['a.ts', false, false],
      ['debug.log', true, false],
    ])
  })
})

describe('filterTree', () => {
  it('keeps matching files and the folders leading to them', () => {
    const root = filterTree(buildFileTree(files, ['dist/']), ['util'])
    expect(show(root, [], true)).toEqual(['src', '  lib', '    util.ts'])
  })

  it('needs every word, anywhere in the path', () => {
    const root = filterTree(buildFileTree(files), ['src', 'b.'])
    expect(show(root, [], true)).toEqual(['src', '  b.ts'])
  })
})

describe('parentFolders / foldersContaining', () => {
  it('lists the folders above a path', () => {
    expect(parentFolders('a/b/c.ts')).toEqual(['a', 'a/b'])
    expect(parentFolders('top.ts')).toEqual([])
    expect([...foldersContaining(['a/b/c.ts', 'a/d.ts'])].sort()).toEqual(['a', 'a/b'])
  })
})

describe('matchScore / rankFiles', () => {
  it('matches characters in order', () => {
    expect(matchScore('features/files/files-view.tsx', 'flvw')).not.toBeNull()
    expect(matchScore('features/files/files-view.tsx', 'wvf')).toBeNull()
  })

  it('prefers matches in the file name, exact names and shorter paths', () => {
    const list = ['src/view/files.ts', 'src/files/view.ts', 'docs/view.md', 'view.ts']
    expect(rankFiles(list, 'view.ts')[0]).toBe('view.ts')
    expect(rankFiles(list, 'files').slice(0, 1)).toEqual(['src/view/files.ts'])
  })

  it('prefers files whose own name holds the whole query', () => {
    const list = [
      'apps/desktop/src/renderer/src/features/diff/special-views.tsx',
      'apps/desktop/src/renderer/src/features/files/files-view.tsx',
    ]
    expect(rankFiles(list, 'flvw')[0]).toMatch(/files-view/)
  })

  it('returns the first files when the query is empty', () => {
    expect(rankFiles(['a', 'b', 'c'], ' ', 2)).toEqual(['a', 'b'])
  })
})
