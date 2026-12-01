import { describe, expect, it } from 'vitest'
import type { ChangeEntry } from './group-changes'
import { planSwap, swapChangesSomething } from './swap'

const staged = (path: string, origPath?: string): ChangeEntry => ({
  path,
  change: origPath ? 'renamed' : 'modified',
  area: 'staged',
  ...(origPath ? { origPath } : {}),
})
const unstaged = (path: string, change: ChangeEntry['change'] = 'modified'): ChangeEntry => ({
  path,
  change,
  area: 'unstaged',
})

describe('planSwap', () => {
  it('unstages the staged files and stages the unstaged ones', () => {
    const plan = planSwap(
      [staged('a.txt'), staged('b.txt')],
      [unstaged('c.txt'), unstaged('new.txt', 'untracked')],
    )
    expect(plan).toEqual({ stage: ['c.txt', 'new.txt'], unstage: ['a.txt', 'b.txt'], skipped: [] })
    expect(swapChangesSomething(plan)).toBe(true)
  })

  it('leaves partly staged files alone, and unstages a rename with its old path', () => {
    const plan = planSwap(
      [staged('both.txt'), staged('new-name.txt', 'old-name.txt')],
      [unstaged('both.txt')],
    )
    expect(plan).toEqual({
      stage: [],
      unstage: ['new-name.txt', 'old-name.txt'],
      skipped: ['both.txt'],
    })
  })

  it('has nothing to do when only partly staged files are left', () => {
    expect(swapChangesSomething(planSwap([staged('x')], [unstaged('x')]))).toBe(false)
    expect(swapChangesSomething(planSwap([], []))).toBe(false)
  })
})
