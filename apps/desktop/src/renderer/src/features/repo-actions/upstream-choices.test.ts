import { describe, expect, it } from 'vitest'
import type { Ref } from '@shared/ipc'
import { upstreamChoices } from './upstream-choices'

const ref = (name: string, patch: Partial<Ref> = {}): Ref => ({
  fullName: '',
  name,
  type: 'remote-branch',
  sha: 'abc',
  isHead: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  upstreamGone: false,
  remote: name.split('/')[0],
  ...patch,
})

describe('upstreamChoices', () => {
  it('lists same-named remote branches first and leaves out the current upstream', () => {
    const branch = ref('ZFM-1990', { type: 'branch', upstream: 'origin/development' })
    const refs = [
      ref('origin/development'),
      ref('origin/main'),
      ref('upstream/ZFM-1990'),
      ref('origin/ZFM-1990'),
      ref('v1', { type: 'tag' }),
      branch,
    ]
    expect(upstreamChoices(branch, refs)).toEqual([
      'origin/ZFM-1990',
      'upstream/ZFM-1990',
      'origin/main',
    ])
  })
})
