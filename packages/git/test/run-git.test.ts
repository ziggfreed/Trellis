import { afterEach, describe, expect, it } from 'vitest'
import {
  GitError,
  MAX_RUNNING_GIT,
  RESERVED_FOR_INTERACTIVE,
  errorDetail,
  onGitCommand,
  queuedGitCommands,
  runGit,
  runningGitProcesses,
  spawnGit,
  withGitContext,
  type GitCommandEvent,
} from '../src'
import { createTempRepo, type TempRepo } from './helpers'

let repo: TempRepo | undefined
afterEach(async () => {
  await repo?.cleanup()
  repo = undefined
})

describe('runGit', () => {
  it('returns stdout of a successful command', async () => {
    repo = await createTempRepo()
    const result = await runGit(['rev-parse', '--is-inside-work-tree'], { cwd: repo.path })
    expect(result).toMatchObject({ stdout: 'true\n', exitCode: 0 })
  })

  it('throws GitError with stderr on failure', async () => {
    repo = await createTempRepo()
    const error = await runGit(['checkout', 'no-such-branch'], { cwd: repo.path }).catch((e) => e)
    expect(error).toBeInstanceOf(GitError)
    expect((error as GitError).result?.exitCode).not.toBe(0)
  })

  it('logs a command Trellis stopped as cancelled, not with what it printed', async () => {
    repo = await createTempRepo()
    const events: GitCommandEvent[] = []
    const unsubscribe = onGitCommand((event) => events.push(event))
    try {
      const controller = new AbortController()
      // An alias that complains, then keeps running until it's stopped.
      const command = runGit(['-c', 'alias.hang=!echo crashed >&2; exec sleep 5', 'hang'], {
        cwd: repo.path,
        signal: controller.signal,
        onStderr: () => controller.abort(),
      })
      await expect(command).rejects.toBeInstanceOf(GitError)
      expect(events.at(-1)?.error).toBe('cancelled')
    } finally {
      unsubscribe()
    }
  })

  it('does not throw for exit codes listed in okExitCodes', async () => {
    repo = await createTempRepo()
    await repo.write('a.txt', 'a')
    await repo.commit('first')
    await repo.write('a.txt', 'changed')
    const result = await runGit(['diff', '--quiet'], { cwd: repo.path, okExitCodes: [0, 1] })
    expect(result.exitCode).toBe(1)
  })

  it('decodes UTF-8 output', async () => {
    repo = await createTempRepo()
    await repo.write('a.txt', 'a')
    await repo.commit('héllo wörld ✓')
    const { stdout } = await runGit(['log', '-1', '--format=%s'], { cwd: repo.path })
    expect(stdout.trim()).toBe('héllo wörld ✓')
  })

  it('notifies onGitCommand listeners', async () => {
    repo = await createTempRepo()
    const seen: string[][] = []
    const off = onGitCommand((e) => seen.push([...e.args]))
    await runGit(['status'], { cwd: repo.path })
    off()
    await runGit(['status'], { cwd: repo.path })
    expect(seen).toEqual([['status']])
  })

  it('tells listeners why a command failed, but not when a non-zero exit code was expected', async () => {
    repo = await createTempRepo()
    const events: { exitCode: number | null; error?: string }[] = []
    const off = onGitCommand((e) => events.push({ exitCode: e.exitCode, error: e.error }))
    await runGit(['switch', 'no-such-branch'], { cwd: repo.path }).catch(() => {})
    await runGit(['config', '--get', 'no.such.key'], { cwd: repo.path, okExitCodes: [0, 1] })
    await runGit(['status'], { cwd: repo.path })
    off()
    expect(events[0]?.exitCode).not.toBe(0)
    expect(events[0]?.error).toMatch(/no-such-branch/)
    expect(events[1]).toEqual({ exitCode: 1, error: undefined }) // expected "no"
    expect(events[2]).toEqual({ exitCode: 0, error: undefined })
  })

  it('finishes when git exits even if a background process keeps its output open', async () => {
    repo = await createTempRepo()
    // A shell alias that leaves `sleep` running in the background, holding
    // git's stdout open after git itself has exited (like an fsmonitor
    // daemon or background maintenance can on Windows).
    const started = Date.now()
    const { stdout } = await runGit(['-c', 'alias.bg=!sleep 4 & echo done', 'bg'], {
      cwd: repo.path,
    })
    expect(stdout.trim()).toBe('done')
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('counts the git processes still running', async () => {
    repo = await createTempRepo()
    const before = runningGitProcesses()
    // `cat-file --batch` waits for input, so it keeps running until stopped.
    const child = spawnGit(['cat-file', '--batch'], { cwd: repo.path })
    const pending = runGit(['cat-file', '--batch'], { cwd: repo.path, stdin: 'HEAD\n' })
    await new Promise((resolve) => setImmediate(resolve)) // runGit starts git asynchronously
    expect(runningGitProcesses()).toBe(before + 2)
    await pending
    expect(runningGitProcesses()).toBe(before + 1)
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill()
    await exited
    expect(runningGitProcesses()).toBe(before)
  })

  it(`runs at most ${MAX_RUNNING_GIT} commands at once, queueing the rest`, async () => {
    repo = await createTempRepo()
    const count = MAX_RUNNING_GIT + 4
    let most = 0
    let queued = 0
    const watch = setInterval(() => {
      most = Math.max(most, runningGitProcesses())
      queued = Math.max(queued, queuedGitCommands())
    }, 20)
    const results = await Promise.all(
      Array.from({ length: count }, () =>
        runGit(['-c', 'alias.nap=!sleep 0.4', 'nap'], { cwd: repo!.path }),
      ),
    )
    clearInterval(watch)
    expect(results).toHaveLength(count)
    expect(most).toBeLessThanOrEqual(MAX_RUNNING_GIT)
    expect(queued).toBeGreaterThan(0)
    expect(queuedGitCommands()).toBe(0)
  })

  it('drops a queued command that is cancelled before it starts', async () => {
    repo = await createTempRepo()
    // Fill every place ordinary commands may use.
    const busy = Array.from({ length: MAX_RUNNING_GIT - RESERVED_FOR_INTERACTIVE }, () =>
      runGit(['-c', 'alias.nap=!sleep 0.4', 'nap'], { cwd: repo!.path }),
    )
    const controller = new AbortController()
    const queuedRun = runGit(['status'], { cwd: repo.path, signal: controller.signal })
    await new Promise((resolve) => setImmediate(resolve))
    expect(queuedGitCommands()).toBe(1)
    controller.abort()
    await expect(queuedRun).rejects.toThrow('cancelled')
    expect(queuedGitCommands()).toBe(0)
    await Promise.all(busy)
  })

  it('starts interactive commands ahead of a queue of ordinary ones', async () => {
    repo = await createTempRepo()
    const nap = () => runGit(['-c', 'alias.nap=!sleep 0.6', 'nap'], { cwd: repo!.path })
    // More ordinary commands than there are places: some have to wait.
    const busy = Array.from({ length: MAX_RUNNING_GIT + 4 }, nap)
    await new Promise((resolve) => setImmediate(resolve))
    expect(queuedGitCommands()).toBeGreaterThan(0)
    const started = Date.now()
    await withGitContext({ priority: 'interactive' }, () =>
      runGit(['rev-parse', '--git-dir'], { cwd: repo!.path }),
    )
    // Done well before even the first naps finish, let alone the queued ones.
    expect(Date.now() - started).toBeLessThan(500)
    await Promise.all(busy)
  })

  it('reports how long a command queued and why it ran', async () => {
    repo = await createTempRepo()
    const events: GitCommandEvent[] = []
    const stop = onGitCommand((event) => events.push(event))
    await withGitContext({ purpose: 'undo snapshot' }, () =>
      withGitContext({ priority: 'interactive' }, () =>
        runGit(['rev-parse', '--git-dir'], { cwd: repo!.path }),
      ),
    )
    await runGit(['rev-parse', '--git-dir'], { cwd: repo.path })
    stop()
    expect(events[0]).toMatchObject({ purpose: 'undo snapshot', queuedMs: expect.any(Number) })
    expect(events[1]?.purpose).toBeUndefined()
  })

  it('stops a running command when cancelled', async () => {
    repo = await createTempRepo()
    const controller = new AbortController()
    const before = runningGitProcesses()
    // A command that takes 30 seconds unless stopped.
    const pending = runGit(['-c', 'alias.wait=!sleep 30', 'wait'], {
      cwd: repo.path,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 100)
    const started = Date.now()
    await expect(pending).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(5000)
    expect(runningGitProcesses()).toBe(before)
  })

  it('can be cancelled with an AbortSignal', async () => {
    repo = await createTempRepo()
    const controller = new AbortController()
    controller.abort()
    await expect(
      runGit(['status'], { cwd: repo.path, signal: controller.signal }),
    ).rejects.toThrow()
  })
})

describe('errorDetail', () => {
  it('drops progress lines, keeping the actual error', () => {
    const stderr =
      'remote: Enumerating objects: 56505, done.\n' +
      'remote: Counting objects:  50% (1/2)\rremote: Counting objects: 100% (2/2), done.\n' +
      'remote: Total 56505 (delta 0), reused 0 (delta 0), pack-reused 56505\n' +
      Array.from(
        { length: 300 },
        (_, i) => `Receiving objects: ${i % 100}% (${i}/56505), 32.40 MiB | 21.57 MiB/s`,
      ).join('\r') +
      '\nerror: RPC failed; curl 56 Recv failure: Connection was reset\n' +
      'fatal: early EOF\n'
    expect(errorDetail(stderr)).toBe(
      'error: RPC failed; curl 56 Recv failure: Connection was reset\nfatal: early EOF',
    )
  })

  it('keeps ordinary messages, and only the last lines of a very long one', () => {
    expect(errorDetail("fatal: couldn't find remote ref nope\n")).toBe(
      "fatal: couldn't find remote ref nope",
    )
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
    const detail = errorDetail(long).split('\n')
    expect(detail[0]).toBe('…')
    expect(detail.at(-1)).toBe('line 29')
    expect(detail).toHaveLength(13)
  })

  it("keeps a crashed helper's message, which comes before its long stack trace", () => {
    const frames = Array.from({ length: 30 }, (_, i) => `   at Some.Class.Method${i}(Object o)`)
    const stderr = [
      'Unhandled Exception: System.Exception: Failed to read the config',
      ...frames,
      "fatal: could not read Username for 'https://example.com'",
    ].join('\r\n')
    expect(errorDetail(stderr)).toBe(
      'Unhandled Exception: System.Exception: Failed to read the config\n' +
        '   at Some.Class.Method0(Object o)\n' +
        "fatal: could not read Username for 'https://example.com'",
    )
  })
})
