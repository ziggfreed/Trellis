import { describe, expect, it } from 'vitest'
import {
  NO_SELECTION,
  clickSelection,
  filesForRow,
  filesToShow,
  focusAfterClick,
  keySelection,
  selectedIn,
  type FileSelection,
} from './file-selection'

const files = ['a', 'b', 'c', 'd']
const plain = { toggle: false, range: false }
const toggle = { toggle: true, range: false }
const range = { toggle: false, range: true }

describe('file selection', () => {
  it('selects one file on a plain click', () => {
    const s = clickSelection(NO_SELECTION, 'unstaged', 'b', files, plain)
    expect(selectedIn(s, 'unstaged', files)).toEqual(['b'])
  })

  it('adds and removes files with Ctrl/Cmd+click', () => {
    let s = clickSelection(NO_SELECTION, 'unstaged', 'a', files, plain)
    s = clickSelection(s, 'unstaged', 'c', files, toggle)
    expect(selectedIn(s, 'unstaged', files)).toEqual(['a', 'c'])
    s = clickSelection(s, 'unstaged', 'a', files, toggle)
    expect(selectedIn(s, 'unstaged', files)).toEqual(['c'])
  })

  it('selects a range with Shift+click, in either direction', () => {
    let s = clickSelection(NO_SELECTION, 'staged', 'c', files, plain)
    s = clickSelection(s, 'staged', 'a', files, range)
    expect(selectedIn(s, 'staged', files)).toEqual(['a', 'b', 'c'])
    s = clickSelection(s, 'staged', 'd', files, range) // same anchor (c)
    expect(selectedIn(s, 'staged', files)).toEqual(['c', 'd'])
  })

  it('starts a new selection when clicking in the other list', () => {
    let s = clickSelection(NO_SELECTION, 'staged', 'a', files, plain)
    s = clickSelection(s, 'unstaged', 'b', files, toggle)
    expect(selectedIn(s, 'staged', files)).toEqual([])
    expect(selectedIn(s, 'unstaged', files)).toEqual(['b'])
  })

  it('drops files that left the list, and acts on the selection or just the row', () => {
    let s = clickSelection(NO_SELECTION, 'unstaged', 'a', files, plain)
    s = clickSelection(s, 'unstaged', 'b', files, toggle)
    expect(selectedIn(s, 'unstaged', ['b', 'c'])).toEqual(['b'])
    expect(filesForRow(s, 'unstaged', 'a', files)).toEqual(['a', 'b'])
    expect(filesForRow(s, 'unstaged', 'd', files)).toEqual(['d'])
  })
})

describe('what the diff panel shows', () => {
  const select = (...paths: string[]): FileSelection => ({
    area: 'unstaged',
    paths: new Set(paths),
    anchor: paths[0] ?? null,
  })

  it('shows all the selected files in list order, whatever order they were clicked in', () => {
    expect(filesToShow(select('c', 'a'), { staged: ['a'], unstaged: files })).toEqual({
      area: 'unstaged',
      paths: ['a', 'c'],
    })
  })

  it('leaves it to the current file when fewer than two are selected', () => {
    const lists = { staged: [], unstaged: files }
    expect(filesToShow(NO_SELECTION, lists)).toBeNull()
    expect(filesToShow(select('a'), lists)).toBeNull()
  })

  it('drops files that left the list, down to none', () => {
    expect(filesToShow(select('a', 'b'), { staged: ['a'], unstaged: ['b'] })?.paths).toEqual(['b'])
    expect(filesToShow(select('a', 'b'), { staged: ['a', 'b'], unstaged: [] })).toBeNull()
  })

  it('moves to a file still selected when one is Ctrl+clicked off', () => {
    expect(focusAfterClick(select('a', 'c'), 'c', files)).toBe('c')
    expect(focusAfterClick(select('a', 'c'), 'b', files)).toBe('c')
    expect(focusAfterClick(select(), 'b', files)).toBe('b')
  })
})

describe('keySelection', () => {
  const files = ['a', 'b', 'c', 'd']
  const one = (path: string): FileSelection => ({
    area: 'unstaged',
    paths: new Set([path]),
    anchor: path,
  })
  const paths = (result: ReturnType<typeof keySelection>) =>
    result ? [...result.selection.paths] : null

  it('moves up and down, and to the first or last file', () => {
    expect(keySelection(one('b'), 'unstaged', files, 'b', 1, false)?.path).toBe('c')
    expect(keySelection(one('b'), 'unstaged', files, 'b', -1, false)?.path).toBe('a')
    expect(keySelection(one('b'), 'unstaged', files, 'b', 'last', false)?.path).toBe('d')
    expect(paths(keySelection(one('b'), 'unstaged', files, 'b', 'first', false))).toEqual(['a'])
  })

  it('starts at the top or bottom when nothing has focus', () => {
    expect(keySelection(NO_SELECTION, 'staged', files, null, 1, false)?.path).toBe('a')
    expect(keySelection(NO_SELECTION, 'staged', files, null, -1, false)?.path).toBe('d')
  })

  it('returns null at the edges, so the caller can move into the other list', () => {
    expect(keySelection(one('d'), 'unstaged', files, 'd', 1, false)).toBeNull()
    expect(keySelection(one('a'), 'unstaged', files, 'a', -1, false)).toBeNull()
    expect(keySelection(NO_SELECTION, 'unstaged', [], null, 1, false)).toBeNull()
  })

  it('extends from the anchor with Shift, either way', () => {
    const down = keySelection(one('b'), 'unstaged', files, 'b', 1, true)!
    expect([...down.selection.paths]).toEqual(['b', 'c'])
    const further = keySelection(down.selection, 'unstaged', files, 'c', 1, true)!
    expect([...further.selection.paths]).toEqual(['b', 'c', 'd'])
    const back = keySelection(further.selection, 'unstaged', files, 'd', 'first', true)!
    expect([...back.selection.paths]).toEqual(['a', 'b'])
    expect(back.selection.anchor).toBe('b')
  })
})
