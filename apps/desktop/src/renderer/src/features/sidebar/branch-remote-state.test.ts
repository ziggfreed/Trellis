import { describe, expect, it } from 'vitest'
import type { Ref } from '@shared/ipc'
import { branchRemoteState, differentUpstreamName } from './branch-remote-state'

function ref(partial: Partial<Ref> & Pick<Ref, 'name' | 'type'>): Ref {
  return {
    fullName: partial.name,
    sha: 'a'.repeat(40),
    isHead: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    upstreamGone: false,
    ...partial,
  }
}

describe('branchRemoteState', () => {
  const refs = [ref({ name: 'origin/shared', type: 'remote-branch', remote: 'origin' })]

  it('tells tracking, gone, untracked and local-only branches apart', () => {
    expect(branchRemoteState(ref({ name: 'a', type: 'branch', upstream: 'origin/a' }), refs)).toBe(
      'tracking',
    )
    expect(
      branchRemoteState(
        ref({ name: 'a', type: 'branch', upstream: 'origin/a', upstreamGone: true }),
        refs,
      ),
    ).toBe('gone')
    expect(branchRemoteState(ref({ name: 'shared', type: 'branch' }), refs)).toBe('untracked')
    expect(branchRemoteState(ref({ name: 'mine', type: 'branch' }), refs)).toBe('local-only')
  })
})

describe('differentUpstreamName', () => {
  const refs = [
    ref({ name: 'origin/development', type: 'remote-branch', remote: 'origin' }),
    ref({ name: 'origin/ZFM-1990', type: 'remote-branch', remote: 'origin' }),
    ref({ name: 'my/fork/feature/x', type: 'remote-branch', remote: 'my/fork' }),
  ]
  const local = (name: string, upstream: string | null) => ref({ name, type: 'branch', upstream })

  it('names an upstream whose name differs from the branch', () => {
    expect(differentUpstreamName(local('ZFM-1990', 'origin/development'), refs)).toBe('development')
  })

  it('is null when the names match, there is no upstream, or it is gone', () => {
    expect(differentUpstreamName(local('ZFM-1990', 'origin/ZFM-1990'), refs)).toBeNull()
    expect(differentUpstreamName(local('feature/x', 'my/fork/feature/x'), refs)).toBeNull()
    expect(differentUpstreamName(local('a', null), refs)).toBeNull()
    expect(differentUpstreamName(local('a', 'origin/deleted'), refs)).toBeNull()
  })
})
