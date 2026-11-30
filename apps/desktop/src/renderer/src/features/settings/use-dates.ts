/**
 * Dates in lists (history, file history, compare, reflog...) in the style
 * chosen in Settings > General > Dates: date and time ("Today, 14:05"), the
 * default, or relative ("3 hours ago"). Hover text always gives the full
 * date and time and how long ago, whichever is shown.
 */
import { useMemo } from 'react'
import { formatListDate, listDateTitle } from '@/lib/format'
import { useSettingsStore } from './settings-store'

export function useDates() {
  const display = useSettingsStore((s) => s.settings.dateDisplay)
  return useMemo(
    () => ({
      display,
      /** The date as shown in a list. */
      format: (timestamp: number) => formatListDate(timestamp, display),
      /** Hover text for it. */
      title: (timestamp: number) => listDateTitle(timestamp),
    }),
    [display],
  )
}

export type Dates = ReturnType<typeof useDates>
