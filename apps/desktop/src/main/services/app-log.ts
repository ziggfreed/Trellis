/**
 * Trellis's log file, for working out what went wrong from a user's report:
 * failed git commands (with git's error message), errors in IPC handlers
 * and the main process, and errors from the UI.
 *
 * It lives in the "logs" folder of Trellis's settings folder (Settings >
 * General > Diagnostics has "Open log folder"), as plain text, one line per
 * entry. It's capped: past MAX_BYTES the file is renamed to trellis.old.log
 * (replacing the previous one) and a new one started, so it never takes
 * more than about 2 × MAX_BYTES.
 *
 * Writes are queued and done in order without blocking the caller; tail()
 * and flush() wait for them.
 */
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Size at which the log is rotated. */
const MAX_BYTES = 1024 * 1024
/** Longest message kept (a huge error output is cut, keeping its end). */
const MAX_MESSAGE = 4000

export type LogLevel = 'info' | 'warn' | 'error'

export class AppLog {
  readonly file: string
  readonly oldFile: string
  private queue: Promise<void> = Promise.resolve()

  constructor(
    readonly dir: string,
    private readonly maxBytes = MAX_BYTES,
  ) {
    this.file = join(dir, 'trellis.log')
    this.oldFile = join(dir, 'trellis.old.log')
  }

  /** Add an entry. Never throws: a log that can't be written mustn't break the app. */
  write(level: LogLevel, message: string): void {
    const text = message.length > MAX_MESSAGE ? `…${message.slice(-MAX_MESSAGE)}` : message
    // Continuation lines are indented, so each entry is easy to spot.
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${text.replace(/\r?\n/g, '\n    ')}\n`
    this.queue = this.queue.then(() => this.append(line)).catch(() => {})
  }

  info(message: string): void {
    this.write('info', message)
  }

  warn(message: string): void {
    this.write('warn', message)
  }

  error(message: string, error?: unknown): void {
    this.write('error', error === undefined ? message : `${message}: ${describe(error)}`)
  }

  /** The last `maxLines` lines (from the old file too, if needed). */
  async tail(maxLines = 200): Promise<string> {
    await this.flush()
    const read = (path: string) => readFile(path, 'utf8').catch(() => '')
    const lines = `${await read(this.oldFile)}${await read(this.file)}`.split('\n')
    if (lines.at(-1) === '') lines.pop()
    return lines.slice(-maxLines).join('\n')
  }

  /** Wait until everything written so far is on disk. */
  flush(): Promise<void> {
    return this.queue
  }

  private async append(line: string): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const size = await stat(this.file).then(
      (info) => info.size,
      () => 0,
    )
    if (size + line.length > this.maxBytes && size > 0) await rename(this.file, this.oldFile)
    await appendFile(this.file, line)
  }
}

/** An error's message and stack (the stack says where it came from). */
export function describe(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`
  return String(error)
}
