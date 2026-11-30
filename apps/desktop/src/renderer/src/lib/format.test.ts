import { describe, expect, it } from 'vitest'
import {
  formatAgo,
  formatBytes,
  formatListDate,
  formatRelativeDate,
  formatWhen,
  listDateTitle,
  shortSha,
  splitPath,
} from './format'

describe('formatRelativeDate', () => {
  const now = Date.UTC(2026, 10, 24, 12, 0, 0)
  it('describes recent times relatively', () => {
    expect(formatRelativeDate(now - 10_000, now)).toBe('just now')
    expect(formatRelativeDate(now - 5 * 60_000, now)).toMatch(/5 minutes ago/)
    expect(formatRelativeDate(now - 3 * 3_600_000, now)).toMatch(/3 hours ago/)
    expect(formatRelativeDate(now - 2 * 86_400_000, now)).toMatch(/2 days ago/)
  })

  it('shows a date for older times', () => {
    expect(formatRelativeDate(now - 30 * 86_400_000, now)).toMatch(/2026/)
  })
})

describe('shortSha', () => {
  it('keeps 7 characters', () => {
    expect(shortSha('0123456789abcdef')).toBe('0123456')
  })
})

describe('formatBytes', () => {
  it.each([
    [512, '512 B'],
    [1536, '1.5 KB'],
    [5 * 1024 * 1024, '5.0 MB'],
  ])('%d -> %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text)
  })
})

describe('splitPath', () => {
  it('splits folders from the file name', () => {
    expect(splitPath('src/lib/utils.ts')).toEqual({ dir: 'src/lib/', name: 'utils.ts' })
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' })
  })
})

describe('formatWhen', () => {
  // Local times, so the tests pass in any time zone.
  const now = new Date(2026, 10, 30, 16, 0).getTime()
  const at = (month: number, day: number, hour: number, minute = 5, year = 2026) =>
    new Date(year, month, day, hour, minute).getTime()
  const clock = (timestamp: number) =>
    new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(timestamp)

  it('says Today or Yesterday with the time', () => {
    expect(formatWhen(at(10, 30, 9), now)).toBe(`Today, ${clock(at(10, 30, 9))}`)
    expect(formatWhen(at(10, 29, 23), now)).toBe(`Yesterday, ${clock(at(10, 29, 23))}`)
  })

  it('gives the day and month this year, and the year before that', () => {
    const thisYear = formatWhen(at(2, 12, 14), now)
    expect(thisYear).toMatch(/12/)
    expect(thisYear).not.toMatch(/2026/)
    expect(thisYear.endsWith(clock(at(2, 12, 14)))).toBe(true)
    expect(formatWhen(at(2, 12, 14, 5, 2025), now)).toMatch(/2025/)
  })
})

describe('formatAgo', () => {
  const now = Date.UTC(2026, 10, 30, 12)
  it('stays relative at any age', () => {
    expect(formatAgo(now - 3 * 3_600_000, now)).toMatch(/3 hours ago/)
    expect(formatAgo(now - 15 * 86_400_000, now)).toMatch(/2 weeks ago/)
    expect(formatAgo(now - 800 * 86_400_000, now)).toMatch(/2 years ago/)
  })
})

describe('formatListDate / listDateTitle', () => {
  const now = new Date(2026, 10, 30, 16, 0).getTime()
  const twoHoursAgo = now - 2 * 3_600_000
  it('follows the Dates setting', () => {
    expect(formatListDate(twoHoursAgo, 'relative', now)).toMatch(/2 hours ago/)
    expect(formatListDate(twoHoursAgo, 'absolute', now)).toMatch(/^Today, /)
  })
  it('hover text has the full date and how long ago', () => {
    expect(listDateTitle(twoHoursAgo, now)).toMatch(/2026.*\(2 hours ago\)$/)
  })
})
