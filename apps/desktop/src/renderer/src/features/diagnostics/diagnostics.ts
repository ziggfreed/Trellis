/**
 * Diagnostics for bug reports: copying versions and the recent log
 * ("Copy diagnostics"), opening the log folder, and sending errors that
 * happen in the window to the log file (main/services/app-log.ts).
 *
 * Used by Settings > General > Diagnostics and the command palette.
 */
import { useEffect } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/errors'

/** Put the diagnostics text on the clipboard, ready to paste into a bug report. */
export async function copyDiagnostics(): Promise<void> {
  try {
    const text = await api.invoke('app:getDiagnostics')
    await navigator.clipboard.writeText(text)
    toast.success('Copied diagnostics', {
      description:
        'Paste it into your bug report. It has the versions of Trellis, git and your OS, and recent log entries (including repository folder paths).',
    })
  } catch (error) {
    toast.error(`Couldn’t copy diagnostics: ${errorMessage(error)}`)
  }
}

/** Show the folder with the log file in the file manager. */
export async function openLogFolder(): Promise<void> {
  try {
    await api.invoke('app:openLogFolder')
  } catch (error) {
    toast.error(`Couldn’t open the log folder: ${errorMessage(error)}`)
  }
}

/** Send a message about an error to the log file (never throws). */
function report(message: string) {
  api.invoke('app:logError', message).catch(() => {})
}

/**
 * Log errors the window doesn't handle (a bug in the UI), so they show up
 * in diagnostics. Mount once, near the top of the app.
 */
export function useErrorReporting(): void {
  useEffect(() => {
    const onError = (event: ErrorEvent) =>
      report(event.error instanceof Error ? (event.error.stack ?? event.message) : event.message)
    const onRejection = (event: PromiseRejectionEvent) =>
      report(
        `Unhandled promise rejection: ${event.reason instanceof Error ? (event.reason.stack ?? event.reason.message) : String(event.reason)}`,
      )
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])
}
