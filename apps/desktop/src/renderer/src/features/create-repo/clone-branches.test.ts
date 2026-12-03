import { describe, expect, it } from 'vitest'
import { branchListStatus } from './clone-branches'

const url = 'https://example.com/repo.git'

describe('branchListStatus', () => {
  it('shows nothing until the branches are looked up', () => {
    expect(branchListStatus({ status: 'idle' }, url)).toEqual({
      placeholder: 'Default branch',
      branches: [],
      message: null,
    })
  })

  it('names the default branch and suggests the rest', () => {
    const status = branchListStatus(
      { status: 'loaded', url, branches: ['main', 'develop'], defaultBranch: 'main' },
      url,
    )
    expect(status.placeholder).toBe('Default branch (main)')
    expect(status.branches).toEqual(['main', 'develop'])
    expect(status.message).toMatch(/^2 branches found/)
  })

  it('ignores a listing for a URL the user has since changed', () => {
    const status = branchListStatus(
      { status: 'loaded', url, branches: ['main'], defaultBranch: 'main' },
      'https://example.com/other.git',
    )
    expect(status.branches).toEqual([])
  })

  it('still lets the user type a branch when listing fails', () => {
    expect(branchListStatus({ status: 'error', url, message: 'denied' }, url).message).toMatch(
      /still type/,
    )
  })
})
