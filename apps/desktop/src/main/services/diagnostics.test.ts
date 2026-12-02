import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from './diagnostics'

describe('buildDiagnostics', () => {
  it('lists the versions, then the recent log', () => {
    const text = buildDiagnostics({
      appVersion: '0.10.0',
      versions: { electron: '39.0.0', chrome: '142', node: '22.20.0' },
      os: { platform: 'win32', release: '10.0.26100', arch: 'x64' },
      git: '2.45.1',
      openRepos: 2,
      log: 'line 1\nline 2\n',
    })
    expect(text.split('\n')).toEqual([
      'Trellis 0.10.0',
      'Electron 39.0.0 (Chrome 142, Node 22.20.0)',
      'OS: win32 10.0.26100 x64',
      'Git: 2.45.1',
      'Open repositories: 2',
      '',
      '--- Recent log ---',
      'line 1',
      'line 2',
    ])
  })

  it('says when the log is empty', () => {
    const text = buildDiagnostics({
      appVersion: '1',
      versions: {},
      os: { platform: 'linux', release: '6', arch: 'x64' },
      git: 'not installed',
      openRepos: 0,
      log: '',
    })
    expect(text).toContain('Electron ? (Chrome ?, Node ?)')
    expect(text.endsWith('(empty)')).toBe(true)
  })
})
