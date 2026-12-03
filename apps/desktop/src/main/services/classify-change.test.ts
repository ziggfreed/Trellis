import { describe, expect, it } from 'vitest'
import { classifyChange, isRefsChange, mergeScopes } from './classify-change'

describe('classifyChange', () => {
  it.each([
    ['src/app.ts', 'status'],
    ['.gitignore', 'status'],
    ['.github/workflows/ci.yml', 'status'],
    ['.git/index', 'status'],
    ['.git/HEAD', 'all'],
    ['.git/refs/heads/main', 'all'],
    ['.git/packed-refs', 'all'],
    ['.git/refs/stash', 'all'],
    ['.git/index.lock', null],
    ['.git/refs/heads/main.lock', null],
    ['.git/objects/ab/cdef', null],
    ['.git/logs/HEAD', null],
    ['.git/trellis/oplog.json', null],
    // Git's file monitor writes these on every `git status` (see classifyChange).
    ['.git/fsmonitor--daemon/cookies/1234-5', null],
    ['.git/fsmonitor--daemon/cookies', null],
    ['.git/fsmonitor--daemon.ipc', null],
  ] as const)('%s -> %s', (path, scope) => {
    expect(classifyChange(path)).toBe(scope)
  })
})

describe('mergeScopes', () => {
  it('keeps the larger scope', () => {
    expect(mergeScopes(null, 'status')).toBe('status')
    expect(mergeScopes('status', 'all')).toBe('all')
    expect(mergeScopes(null, null)).toBeNull()
  })
})

describe('isRefsChange', () => {
  it.each([
    ['.git/HEAD', true],
    ['.git/FETCH_HEAD', true],
    ['.git/packed-refs', true],
    ['.git/refs/remotes/origin/main', true],
    ['.git/config', false], // remotes or upstreams may have changed
    ['.git/MERGE_HEAD', false],
    ['.git/rebase-merge/done', false],
    ['src/refs/a.ts', false],
  ] as const)('%s -> %s', (path, refs) => {
    expect(isRefsChange(path)).toBe(refs)
  })
})
