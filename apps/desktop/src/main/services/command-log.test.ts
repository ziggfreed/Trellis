import { describe, expect, it } from 'vitest'
import { isReadOnlyCommand } from './command-log'

describe('isReadOnlyCommand', () => {
  it.each([
    [['status', '--porcelain=v2'], true],
    [['log', '-z'], true],
    [['stash', 'list'], true],
    [['stash', 'push'], false],
    [['remote', '-v'], true],
    [['commit', '-F', '-'], false],
    [['push', 'origin', 'main'], false],
    [['config', '--get', 'user.name'], true],
    [['config', 'user.name', 'x'], false],
    // What a refresh runs for the side panels, which looked like part of a pull.
    [['worktree', 'list', '--porcelain'], true],
    [['config', '-f', '.gitmodules', '--get-regexp', '^submodule\\.'], true],
    [['bisect', 'log'], true],
    [['lfs', 'version'], true],
    [['remote', 'get-url', 'origin'], true],
    [['worktree', 'add', '../x'], false],
    [['bisect', 'start'], false],
  ])('%j -> %s', (args, readOnly) => {
    expect(isReadOnlyCommand(args)).toBe(readOnly)
  })
})
