import { describe, expect, it } from 'vitest'
import { defaultIdentityTarget, describeIdentitySource, isRepoScope } from './identity-source'

describe('identity source wording', () => {
  it('names where the identity is set', () => {
    expect(describeIdentitySource('local')).toBe('set for this repository only')
    expect(describeIdentitySource('worktree')).toBe('set for this repository only')
    expect(describeIdentitySource('global')).toBe('from your global git settings')
    expect(describeIdentitySource('system')).toMatch(/system-wide/)
    expect(describeIdentitySource(null)).toBe('not set')
  })

  it('saves back to the repository only when that is where the identity lives', () => {
    expect(isRepoScope('worktree')).toBe(true)
    expect(isRepoScope('global')).toBe(false)
    expect(defaultIdentityTarget('local')).toBe('repo')
    expect(defaultIdentityTarget('global')).toBe('global')
    expect(defaultIdentityTarget('system')).toBe('global')
    expect(defaultIdentityTarget(null)).toBe('global')
  })
})
