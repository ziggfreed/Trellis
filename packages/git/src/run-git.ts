/**
 * Low-level helper that runs the `git` program and collects its output.
 *
 * Every git operation in Trellis goes through this file. Keeping it in one
 * place means we can:
 *   - set a consistent environment (English output, no interactive prompts),
 *   - log every command for the "show git command" panel (see `onGitCommand`),
 *   - cancel long-running commands with an AbortSignal.
 *
 * Use `runGit` for text output (most commands) and `runGitBuffer` when the
 * output may be binary, such as file contents from `git show`.
 *
 * Higher-level functions (e.g. `getStatus`) build on these and parse the
 * output into typed objects. Prefer adding a new high-level function over
 * calling `runGit` directly from the app.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'

export interface RunGitOptions {
  /** Directory to run git in. Usually the repository root. */
  cwd: string
  /** Cancel the command (the git process is killed). */
  signal?: AbortSignal
  /** Extra environment variables, merged over the defaults. */
  env?: Record<string, string>
  /**
   * Exit codes that should NOT throw. Some git commands use a non-zero exit
   * code to mean "no" rather than "error" (e.g. `git diff --quiet` exits 1
   * when there are changes). Defaults to `[0]`.
   */
  okExitCodes?: number[]
  /** Text to write to git's standard input. */
  stdin?: string
  /**
   * Called with each chunk of stderr as it arrives. Git writes progress
   * information (e.g. during clone) to stderr.
   */
  onStderr?: (chunk: string) => void
}

export interface GitResult<T = string> {
  stdout: T
  stderr: string
  exitCode: number
  /** How long git ran, in milliseconds, not counting time spent queued (set by runGit). */
  durationMs?: number
}

/**
 * Lines git writes to show progress ("Receiving objects: 81% (45905/56505)",
 * "remote: Counting objects: ..."). Network commands run with --progress so
 * the UI can show a progress bar, which floods stderr with them; they say
 * nothing about why a command failed.
 */
const PROGRESS_LINE =
  /^(?:remote: )?(?:Enumerating|Counting|Compressing|Receiving|Resolving|Writing|Unpacking|Updating files|Checking out files|Filtering content|Updating index flags|Finding sources|Auto packing)\b.*(?:\d+%|done\.?)|^(?:remote: )?Total \d+/

/** Most lines of git's error output to keep in a message. */
const MAX_ERROR_LINES = 12

/**
 * One call in a stack trace, "   at Some.Method(String arg)". Git Credential
 * Manager (.NET) and Node-based hooks print these when they crash.
 */
const STACK_FRAME = /^\s+at \S/

/**
 * The useful part of git's error output for an error message: progress
 * lines dropped (git separates their updates with \r), and at most the last
 * MAX_ERROR_LINES lines, since git prints the actual error last.
 *
 * A crashed helper does the opposite: its error comes first, followed by a
 * long stack trace that would push it out of those last lines. So when the
 * output is too long, each run of stack frames is first cut to its top one
 * (where the crash happened).
 */
export function errorDetail(stderr: string): string {
  const lines = stderr
    .split(/\r\n|\r|\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '' && !PROGRESS_LINE.test(line))
  if (lines.length <= MAX_ERROR_LINES) return lines.join('\n')
  const short = lines.filter(
    (line, i) => !(STACK_FRAME.test(line) && i > 0 && STACK_FRAME.test(lines[i - 1]!)),
  )
  if (short.length <= MAX_ERROR_LINES) return short.join('\n')
  return ['…', ...short.slice(-MAX_ERROR_LINES)].join('\n')
}

/** Thrown when git exits with an unexpected code or can't be started. */
export class GitError extends Error {
  constructor(
    message: string,
    readonly args: readonly string[],
    readonly result?: GitResult<unknown>,
    /** Set when the git program itself could not be found. */
    readonly notInstalled = false,
  ) {
    super(message)
    this.name = 'GitError'
  }
}

/** Information about one finished git command, sent to `onGitCommand` listeners. */
export interface GitCommandEvent {
  args: readonly string[]
  cwd: string
  exitCode: number | null
  durationMs: number
  /**
   * How long it waited for one of the MAX_RUNNING_GIT places before it
   * started, in milliseconds (0 for streaming commands, which don't wait).
   * Separate from durationMs so a slow moment can be blamed correctly: git
   * itself being slow, or too many commands at once.
   */
  queuedMs: number
  /** Why Trellis ran it, when the caller said (see withGitContext), e.g. "undo snapshot". */
  purpose?: string
  /**
   * Why it failed (git's error output, progress lines dropped), or undefined
   * if it succeeded. An exit code the caller expects (some commands use 1 to
   * mean "no") isn't a failure. Just "cancelled" if Trellis stopped it.
   */
  error?: string
}

type GitCommandListener = (event: GitCommandEvent) => void
const listeners = new Set<GitCommandListener>()

/**
 * Subscribe to every git command that runs. Used for the command log panel.
 * Returns a function that unsubscribes.
 */
export function onGitCommand(listener: GitCommandListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Facts about the work a git command belongs to, set with `withGitContext`
 * around a piece of work rather than passed to every function: the git
 * helpers call each other deeply, and threading an option through all of
 * them for what is only scheduling and logging would touch every file.
 */
export interface GitContext {
  /**
   * 'interactive': someone is waiting for it right now (the diff of a file
   * they clicked, a pull they started). These commands go ahead of the
   * queue, and one place is kept free for them (see takeSlot), so they
   * aren't stuck behind a dozen refresh reads for panels nobody's looking at.
   */
  priority?: 'interactive'
  /** Why the commands run, shown in the command log (e.g. "undo snapshot"). */
  purpose?: string
}

const gitContext = new AsyncLocalStorage<GitContext>()

/**
 * Run `work` with `context` applying to every git command it starts,
 * including ones started after awaits (AsyncLocalStorage follows the async
 * chain). Nested calls add to the outer context.
 */
export function withGitContext<T>(context: GitContext, work: () => Promise<T>): Promise<T> {
  return gitContext.run({ ...gitContext.getStore(), ...context }, work)
}

/**
 * Environment applied to every git process.
 * - `LC_ALL=C` keeps git's messages in English so we can parse them reliably.
 * - `GIT_TERMINAL_PROMPT=0` makes git fail instead of waiting forever for a
 *   username/password on a terminal the user can't see. Credential prompts
 *   will be handled by the app in a later phase.
 * - `GIT_OPTIONAL_LOCKS=0` stops read-only commands like `git status` from
 *   taking locks that could clash with the user's own terminal.
 */
const BASE_ENV: Record<string, string> = {
  LC_ALL: 'C',
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  // Commands like `merge --continue` would otherwise open a text editor and
  // wait forever. `true` is a shell command that exits immediately, so git
  // keeps the default message. (Git for Windows runs this through its own sh.)
  GIT_EDITOR: 'true',
}

/**
 * Extra environment variables added to every git command, set once by the
 * app at start-up. Used to tell git how to ask the user for passwords
 * (GIT_ASKPASS / SSH_ASKPASS, see the desktop app's askpass service).
 */
let appEnv: Record<string, string> = {}

export function setGitEnvironment(env: Record<string, string>): void {
  appEnv = { ...env }
}

/** The full environment for a git process. */
function gitEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return { ...process.env, ...BASE_ENV, ...appEnv, ...extra }
}

/** The git executable. Trellis requires git to be installed and on PATH. */
const GIT_BINARY = 'git'

/**
 * Global options added before every command:
 * - `core.quotePath=false` prints non-ASCII file names as-is instead of
 *   escaping them as "\303\251" octal sequences.
 * - `color.ui=false` guarantees no colour codes in output we parse, whatever
 *   the user's config says.
 */
const GLOBAL_ARGS = ['-c', 'core.quotePath=false', '-c', 'color.ui=false']

/** How many git processes Trellis has running right now (see runningGitProcesses). */
let running = 0

/**
 * The number of git processes started by this module that haven't exited
 * yet. Written to the diagnostics log on events like waking from sleep, so
 * a bug report shows whether git processes are piling up.
 */
export function runningGitProcesses(): number {
  return running
}

/** Count `child` in runningGitProcesses until it exits (or fails to start). */
function track(child: ChildProcessWithoutNullStreams): void {
  running++
  let done = false
  const end = () => {
    if (done) return
    done = true
    running--
  }
  child.once('exit', end)
  child.once('error', end)
}

/**
 * Stop a git process. On Windows, killing git.exe leaves the helpers it
 * started running (git-remote-https, a credential manager waiting for a
 * login...), and those can then hang around for good, so end the whole
 * process tree with taskkill. Elsewhere killing git is enough: its helpers
 * exit when their pipes to it close.
 */
function stop(child: ChildProcessWithoutNullStreams): void {
  if (process.platform === 'win32' && child.pid !== undefined) {
    const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    })
    taskkill.on('error', () => child.kill()) // taskkill missing: at least stop git itself
  } else {
    child.kill()
  }
}

/**
 * Start git and return the running process, for commands whose output is
 * read as a stream (see LogReader). Uses the same environment and global
 * options as `runGit`. The caller must handle the process's events and
 * kill it when finished.
 */
export function spawnGit(
  args: readonly string[],
  options: Pick<RunGitOptions, 'cwd' | 'env'>,
): ChildProcessWithoutNullStreams {
  const started = Date.now()
  const child = spawn(GIT_BINARY, [...GLOBAL_ARGS, ...args], {
    cwd: options.cwd,
    env: gitEnv(options.env),
    windowsHide: true,
  })
  track(child)
  const purpose = gitContext.getStore()?.purpose
  child.on('exit', (code) => {
    const event: GitCommandEvent = {
      args,
      cwd: options.cwd,
      exitCode: code,
      durationMs: Date.now() - started,
      queuedMs: 0,
      ...(purpose ? { purpose } : {}),
    }
    for (const listener of listeners) listener(event)
  })
  return child
}

/**
 * How long to keep reading git's output after git has exited, if its pipes
 * are still open (see the comment in runGitBuffer).
 */
const OUTPUT_GRACE_MS = 250

/**
 * The most git commands `runGit` runs at the same time; the rest wait.
 *
 * WHY: a customer's laptop ended up with so many git.exe processes that
 * even Task Manager froze. Refreshes start new git commands without
 * waiting for earlier ones (the UI drops an answer it no longer needs, but
 * the git process carries on), so once git got slower than the refresh
 * rate, which is easy on a busy Windows laptop, processes piled up, making
 * git slower still. A hard limit turns that spiral into a short queue.
 * Streaming commands (spawnGit, the history reader) aren't counted: they
 * can stay open while paused, and would hold a place for nothing.
 */
export const MAX_RUNNING_GIT = 8
/**
 * Places only interactive commands may use (see GitContext.priority): even
 * when ordinary commands fill every other place with something slow, the
 * file someone clicked starts at once.
 */
export const RESERVED_FOR_INTERACTIVE = 1
/** A queue this long is worth a line in the diagnostics log (see onGitBacklog). */
export const BACKLOG_WARNING = 40
const BACKLOG_WARNING_EVERY_MS = 60_000

let slotsInUse = 0
/** Commands waiting for a place: interactive ones are always started first. */
const waiting: { interactive: QueueEntry[]; normal: QueueEntry[] } = { interactive: [], normal: [] }
interface QueueEntry {
  start: () => void
}
let backlogListener: (queued: number) => void = () => {}
let lastBacklogWarning = -Infinity

/** How many git commands are waiting for one of the MAX_RUNNING_GIT places. */
export function queuedGitCommands(): number {
  return waiting.interactive.length + waiting.normal.length
}

/**
 * Be told (at most once a minute) when BACKLOG_WARNING or more git commands
 * are waiting, i.e. git can't keep up. The app writes it to its log.
 */
export function onGitBacklog(listener: (queued: number) => void): void {
  backlogListener = listener
}

/** Whether a command of this kind may take a place now. */
function hasRoom(interactive: boolean): boolean {
  return slotsInUse < (interactive ? MAX_RUNNING_GIT : MAX_RUNNING_GIT - RESERVED_FOR_INTERACTIVE)
}

/** Start waiting commands while there's room, interactive ones first. */
function startWaiting(): void {
  for (;;) {
    const next =
      waiting.interactive.length > 0 && hasRoom(true)
        ? waiting.interactive.shift()
        : waiting.normal.length > 0 && hasRoom(false)
          ? waiting.normal.shift()
          : undefined
    if (!next) return
    next.start()
  }
}

/** Wait for a place to run git; rejects if `signal` aborts first. */
function takeSlot(args: readonly string[], signal?: AbortSignal): Promise<void> {
  if (signal?.aborted)
    return Promise.reject(new GitError(`git ${args.join(' ')} was cancelled`, args))
  const interactive = gitContext.getStore()?.priority === 'interactive'
  const queue = interactive ? waiting.interactive : waiting.normal
  // Joining an empty queue with room to spare: start now. (If others are
  // already waiting, take a turn behind them, so nothing jumps its own kind.)
  if (queue.length === 0 && hasRoom(interactive)) {
    slotsInUse++
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const entry: QueueEntry = {
      start: () => {
        signal?.removeEventListener('abort', onAbort)
        slotsInUse++
        resolve()
      },
    }
    const onAbort = () => {
      const index = queue.indexOf(entry)
      if (index !== -1) queue.splice(index, 1)
      reject(new GitError(`git ${args.join(' ')} was cancelled`, args))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    queue.push(entry)
    const queued = queuedGitCommands()
    if (queued >= BACKLOG_WARNING && Date.now() - lastBacklogWarning >= BACKLOG_WARNING_EVERY_MS) {
      lastBacklogWarning = Date.now()
      backlogListener(queued)
    }
  })
}

function releaseSlot(): void {
  slotsInUse--
  startWaiting()
}

/** Run git and return stdout as raw bytes. */
export async function runGitBuffer(
  args: readonly string[],
  options: RunGitOptions,
): Promise<GitResult<Buffer>> {
  const queuedAt = Date.now()
  await takeSlot(args, options.signal)
  try {
    return await startGit(args, options, Date.now() - queuedAt)
  } finally {
    releaseSlot()
  }
}

/** Run git now (runGitBuffer, once it has a place). */
function startGit(
  args: readonly string[],
  options: RunGitOptions,
  queuedMs: number,
): Promise<GitResult<Buffer>> {
  const okExitCodes = options.okExitCodes ?? [0]
  const started = Date.now()
  const purpose = gitContext.getStore()?.purpose

  // Node's own `signal` option only kills git.exe; on Windows we stop the
  // whole process tree ourselves instead (see `stop`).
  const treeKill = process.platform === 'win32'

  return new Promise((resolve, reject) => {
    const child = spawn(GIT_BINARY, [...GLOBAL_ARGS, ...args], {
      cwd: options.cwd,
      env: gitEnv(options.env),
      ...(treeKill ? {} : { signal: options.signal }),
      // Never open a console window on Windows.
      windowsHide: true,
    })
    track(child)
    const signal = options.signal
    if (treeKill && signal) {
      const onAbort = () => stop(child)
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
      child.once('exit', () => signal.removeEventListener('abort', onAbort))
    }

    // Collect raw bytes and decode once at the end, so multi-byte UTF-8
    // characters split across chunks are decoded correctly.
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => {
      stderr.push(chunk)
      options.onStderr?.(chunk.toString('utf8'))
    })

    const notify = (exitCode: number | null, failure?: string) => {
      // When Trellis stops a command, git's helpers may complain as they die
      // (a credential manager prints a whole crash report). That isn't why
      // the command failed, so don't log it as if it were.
      const error = failure && options.signal?.aborted ? 'cancelled' : failure
      const event: GitCommandEvent = {
        args,
        cwd: options.cwd,
        exitCode,
        durationMs: Date.now() - started,
        queuedMs,
        ...(purpose ? { purpose } : {}),
        ...(error ? { error } : {}),
      }
      for (const listener of listeners) listener(event)
    }

    // 'error' and 'exit' can both fire for the same process, so only settle once.
    let settled = false

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      // Node reports ENOENT both when the git program is missing AND when the
      // working directory doesn't exist, so check which one it was.
      const cwdMissing = err.code === 'ENOENT' && !existsSync(options.cwd)
      const notInstalled = err.code === 'ENOENT' && !cwdMissing
      const message = cwdMissing
        ? `Folder does not exist: ${options.cwd}`
        : notInstalled
          ? 'Git is not installed or is not on your PATH.'
          : `Failed to run git ${args.join(' ')}: ${err.message}`
      notify(null, message)
      reject(new GitError(message, args, undefined, notInstalled))
    })

    // When is git "done"? Normally Node's 'close' event (process exited AND
    // its output pipes closed). But if git starts a long-lived helper that
    // inherits those pipes (on Windows, e.g. the built-in fsmonitor daemon
    // or background maintenance), the pipes stay open and 'close' never
    // fires, so the operation would hang forever even though git finished.
    // So we treat 'exit' as authoritative: once git has exited, we wait for
    // its output to finish arriving, but at most OUTPUT_GRACE_MS.
    let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null
    let openStreams = 2
    const finish = () => {
      if (settled || !exit) return
      settled = true
      const { code, signal } = exit
      const failed = code === null || !okExitCodes.includes(code)
      notify(
        code,
        failed
          ? errorDetail(Buffer.concat(stderr).toString('utf8')) ||
              (code === null ? `killed (${signal})` : `exit code ${code}`)
          : undefined,
      )
      if (options.signal?.aborted) {
        reject(new GitError(`git ${args.join(' ')} was cancelled`, args))
        return
      }
      if (code === null) {
        // Killed by a signal from outside the app.
        reject(new GitError(`git ${args.join(' ')} was killed (${signal})`, args))
        return
      }
      const result: GitResult<Buffer> = {
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString('utf8'),
        exitCode: code,
        durationMs: Date.now() - started,
      }
      if (okExitCodes.includes(code)) {
        resolve(result)
      } else {
        const detail = errorDetail(result.stderr) || `exit code ${code}`
        reject(new GitError(`git ${args.join(' ')} failed: ${detail}`, args, result))
      }
    }
    const streamEnded = () => {
      openStreams--
      if (openStreams === 0) finish()
    }
    child.stdout.on('end', streamEnded)
    child.stderr.on('end', streamEnded)
    child.on('exit', (code, signal) => {
      exit = { code, signal }
      if (openStreams === 0) finish()
      else setTimeout(finish, OUTPUT_GRACE_MS)
    })

    // Writing to stdin can fail with EPIPE if git exits before reading it;
    // the 'exit' handling above reports the real problem, so ignore this.
    child.stdin.on('error', () => {})
    if (options.stdin !== undefined) child.stdin.end(options.stdin)
    else child.stdin.end()
  })
}

/** Run git and return stdout as UTF-8 text. */
export async function runGit(args: readonly string[], options: RunGitOptions): Promise<GitResult> {
  const result = await runGitBuffer(args, options)
  return { ...result, stdout: result.stdout.toString('utf8') }
}
