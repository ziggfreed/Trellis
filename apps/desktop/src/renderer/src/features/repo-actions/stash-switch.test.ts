import { describe, expect, it } from 'vitest'
import { isBlockedByLocalChanges, stashSwitchChoice } from './stash-switch'

describe('isBlockedByLocalChanges', () => {
  it('recognises git refusing to overwrite changes or new files', () => {
    expect(
      isBlockedByLocalChanges(
        'git switch other failed: error: Your local changes to the following files would be overwritten by checkout:\n\tREADME.md',
      ),
    ).toBe(true)
    expect(
      isBlockedByLocalChanges(
        'error: The following untracked working tree files would be overwritten by checkout:\n\tnew.txt',
      ),
    ).toBe(true)
    expect(isBlockedByLocalChanges('fatal: invalid reference: nope')).toBe(false)
  })
})

describe('stashSwitchChoice', () => {
  it('offers to reapply only when the prediction is clean', () => {
    expect(stashSwitchChoice({ reapply: 'clean' }, 'feature')).toMatchObject({
      confirmLabel: 'Stash, switch and reapply',
      reapply: true,
    })
    const conflicts = stashSwitchChoice(
      { reapply: 'conflicts', files: ['a.txt', 'b.txt'] },
      'feature',
    )
    expect(conflicts).toMatchObject({ confirmLabel: 'Stash and switch', reapply: false })
    expect(conflicts.description).toContain('would conflict in a.txt, b.txt')
    expect(stashSwitchChoice({ reapply: 'unknown' }, 'feature')).toMatchObject({ reapply: false })
  })

  it('shortens a long list of files', () => {
    const files = ['1', '2', '3', '4', '5', '6', '7']
    expect(stashSwitchChoice({ reapply: 'conflicts', files }, 'x').description).toContain(
      '1, 2, 3, 4, 5 and 2 more',
    )
  })
})
