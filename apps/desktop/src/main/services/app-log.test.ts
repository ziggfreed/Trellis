import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppLog, describe as describeError } from './app-log'

let dir: string | undefined
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})
const tempLog = (maxBytes?: number) => {
  dir = mkdtempSync(join(tmpdir(), 'trellis-log-'))
  return new AppLog(join(dir, 'logs'), maxBytes)
}

describe('AppLog', () => {
  it('writes timestamped lines in order, indenting continuation lines', async () => {
    const log = tempLog()
    log.info('started')
    log.warn('git switch x failed:\nerror: pathspec x did not match')
    await log.flush()
    const text = readFileSync(log.file, 'utf8')
    expect(text).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z INFO {2}started\n/)
    expect(text).toContain('WARN  git switch x failed:\n    error: pathspec x did not match\n')
  })

  it('records an error with its stack', async () => {
    const log = tempLog()
    log.error('Handler failed', new Error('boom'))
    expect(await log.tail()).toMatch(/ERROR Handler failed: Error: boom\n\s+at /)
    expect(describeError('plain')).toBe('plain')
  })

  it('rotates past the size limit, and tail reads across both files', async () => {
    const log = tempLog(200)
    for (let i = 1; i <= 6; i++) log.info(`entry ${i} ${'x'.repeat(40)}`)
    const lines = (await log.tail(100)).split('\n')
    expect(lines.at(-1)).toContain('entry 6')
    expect(readFileSync(log.oldFile, 'utf8')).toContain('entry')
    expect((await log.tail(2)).split('\n')).toHaveLength(2)
  })

  it('returns nothing when there is no log yet', async () => {
    expect(await tempLog().tail()).toBe('')
  })
})
