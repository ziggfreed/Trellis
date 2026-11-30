/**
 * Small formatting helpers for dates, hashes and sizes shown in the UI.
 */
import type { DateDisplay } from '@shared/ipc'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

/**
 * "just now", "5 minutes ago", "yesterday", "3 days ago"... up to a week,
 * then the plain date (e.g. "12 Mar 2026"), which is easier to read for old commits.
 */
export function formatRelativeDate(timestamp: number, now = Date.now()): string {
  const diff = now - timestamp
  if (diff < MINUTE) return 'just now'
  if (diff < HOUR) return relative.format(-Math.floor(diff / MINUTE), 'minute')
  if (diff < DAY) return relative.format(-Math.floor(diff / HOUR), 'hour')
  if (diff < 7 * DAY) return relative.format(-Math.floor(diff / DAY), 'day')
  return shortDate.format(timestamp)
}

/** Full date and time, e.g. "12 Mar 2026, 14:05". */
export function formatDateTime(timestamp: number): string {
  return absolute.format(timestamp)
}

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
/** "today" / "yesterday" in the user's language, capitalised. */
const dayWord = (offset: 0 | -1) => {
  const word = relative.format(offset, 'day')
  return word.charAt(0).toUpperCase() + word.slice(1)
}
/** Midnight at the start of the day `timestamp` falls on (local time). */
const startOfDay = (timestamp: number) => new Date(timestamp).setHours(0, 0, 0, 0)

/**
 * Date and time, compact enough for a list: "Today, 14:05",
 * "Yesterday, 09:12", "28 Nov, 14:05" this year, "12 Mar 2025, 14:05" before.
 * (Day and month order follow the user's locale.)
 */
export function formatWhen(timestamp: number, now = Date.now()): string {
  const today = startOfDay(now)
  const day = startOfDay(timestamp)
  const clock = time.format(timestamp)
  if (day === today) return `${dayWord(0)}, ${clock}`
  if (day === startOfDay(today - 1)) return `${dayWord(-1)}, ${clock}`
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear()
  return `${(sameYear ? dayMonth : dayMonthYear).format(timestamp)}, ${clock}`
}

/** "5 minutes ago", "3 weeks ago", "2 years ago": relative at any age (for hover text). */
export function formatAgo(timestamp: number, now = Date.now()): string {
  const diff = now - timestamp
  if (diff < MINUTE) return 'just now'
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [365 * DAY, 'year'],
    [30 * DAY, 'month'],
    [7 * DAY, 'week'],
    [DAY, 'day'],
    [HOUR, 'hour'],
    [MINUTE, 'minute'],
  ]
  const [size, unit] = steps.find(([size]) => diff >= size)!
  return relative.format(-Math.floor(diff / size), unit)
}

/** A date for a list, in the chosen style. */
export function formatListDate(timestamp: number, display: DateDisplay, now = Date.now()) {
  return display === 'relative' ? formatRelativeDate(timestamp, now) : formatWhen(timestamp, now)
}

/** Hover text for a list date: the full date and time, and how long ago. */
export function listDateTitle(timestamp: number, now = Date.now()): string {
  return `${formatDateTime(timestamp)} (${formatAgo(timestamp, now)})`
}

/** The short form of a commit hash that git shows, e.g. "1a2b3c4". */
export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** Human-readable file size, e.g. "1.5 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(1)} ${units[unit]}`
}

/** Split "src/lib/utils.ts" into { dir: "src/lib/", name: "utils.ts" }. */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/')
  return { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) }
}
