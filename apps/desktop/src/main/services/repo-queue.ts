/**
 * Runs write operations on a repository one at a time, and reports the ones
 * that take a while so the UI can say what's happening.
 *
 * Two git commands that both change the repository (e.g. clicking "Stage"
 * twice quickly) can collide on git's index.lock file and fail. Queueing
 * writes per repository avoids that. Different repositories don't wait for
 * each other, and read-only commands aren't queued.
 *
 * A task given a `label` (e.g. "Merge feature") that's still running after
 * BUSY_DELAY_MS is reported to the busy listener, and again when it ends.
 * Every write the user starts passes through here, so this one place gives
 * them all a "Merge feature…" notice, while quick ones show nothing (no
 * flicker). Network operations report their own progress instead.
 *
 * Background work (the periodic fetch) goes through the same queue, so it
 * can't collide with the user's writes either, but it gives way to them:
 * starting a user task cancels any background task running or waiting on
 * that repository (see runInBackground). Without that, clicking Pull while
 * a background fetch of a slow remote was running sat on "Pulling" for up
 * to the fetch's two-minute time limit before anything happened.
 */
import { withGitContext } from '@trellis/git'

const tails = new Map<string, Promise<unknown>>()

/** Cancellers of the background tasks running or queued, per repository. */
const background = new Map<string, Set<AbortController>>()

/** How long a labelled task runs before it's reported as busy. */
export const BUSY_DELAY_MS = 400

export interface BusyNotice {
  /** Identifies this task, so its "done" notice matches its "busy" one. */
  id: number
  repoPath: string
  /** What's happening, e.g. "Merge feature"; null when it has finished. */
  label: string | null
}

let busyListener: (notice: BusyNotice) => void = () => {}
let nextId = 1

/** A user task that waited at least this long for earlier tasks is reported (see onSlowWait). */
export const SLOW_WAIT_MS = 1000

/** A user task that waited a long time for its turn. */
export interface SlowWait {
  repoPath: string
  /** What waited, e.g. "Merge feature"; undefined for unlabelled tasks (pull, push...). */
  label: string | undefined
  waitedMs: number
}

let slowWaitListener: (wait: SlowWait) => void = () => {}

/**
 * Be told when something the user started waited SLOW_WAIT_MS or more for
 * earlier tasks on the repository. The app writes it to the diagnostics
 * log: "the pull took ages" is often time spent waiting, not pulling.
 */
export function onSlowWait(listener: (wait: SlowWait) => void): void {
  slowWaitListener = listener
}

/** Where busy notices go (the IPC layer forwards them to the UI). */
export function onBusy(listener: (notice: BusyNotice) => void): void {
  busyListener = listener
}

/**
 * Run a write the user asked for, after the repository's earlier tasks.
 * Background tasks on the repository are cancelled first, so the user only
 * waits for other things they started themselves.
 */
export function runExclusive<T>(
  repoPath: string,
  task: () => Promise<T>,
  label?: string,
): Promise<T> {
  cancelBackground(repoPath)
  const queuedAt = Date.now()
  return enqueue(
    repoPath,
    () => {
      const waitedMs = Date.now() - queuedAt
      if (waitedMs >= SLOW_WAIT_MS) slowWaitListener({ repoPath, label, waitedMs })
      return interactive(task)
    },
    label,
  )
}

/**
 * Run `work` with its git commands ahead of background reads in git's
 * queue (see GitContext in packages/git): for things someone is waiting
 * on, like a write they started or the diff of a file they clicked.
 */
export function interactive<T>(work: () => Promise<T>): Promise<T> {
  return withGitContext({ priority: 'interactive' }, work)
}

/**
 * Run work nobody is waiting for (e.g. the periodic fetch) in the
 * repository's queue. `task` gets a signal that aborts as soon as the user
 * starts a task on the same repository; pass it on to git, which then stops
 * (or never starts, if the task was still waiting its turn).
 */
export function runInBackground<T>(
  repoPath: string,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  let set = background.get(repoPath)
  if (!set) background.set(repoPath, (set = new Set()))
  set.add(controller)
  const forget = () => {
    set.delete(controller)
    if (set.size === 0 && background.get(repoPath) === set) background.delete(repoPath)
  }
  return enqueue(repoPath, () => task(controller.signal)).finally(forget)
}

/** Abort every background task on `repoPath`, running or still queued. */
function cancelBackground(repoPath: string): void {
  const set = background.get(repoPath)
  if (!set) return
  for (const controller of set) controller.abort()
  background.delete(repoPath)
}

function enqueue<T>(repoPath: string, task: () => Promise<T>, label?: string): Promise<T> {
  const previous = tails.get(repoPath) ?? Promise.resolve()
  const run = label ? () => reportIfSlow(repoPath, label, task) : task
  // Run after the previous task finishes, whether it succeeded or failed.
  const result = previous.then(run, run)
  const tail = result.catch(() => {})
  tails.set(repoPath, tail)
  // Forget the queue once it's empty, so the map doesn't grow forever.
  void tail.then(() => {
    if (tails.get(repoPath) === tail) tails.delete(repoPath)
  })
  return result
}

/** Run `task`, telling the busy listener if it takes longer than BUSY_DELAY_MS. */
async function reportIfSlow<T>(repoPath: string, label: string, task: () => Promise<T>) {
  const id = nextId++
  let reported = false
  const timer = setTimeout(() => {
    reported = true
    busyListener({ id, repoPath, label })
  }, BUSY_DELAY_MS)
  try {
    return await task()
  } finally {
    clearTimeout(timer)
    if (reported) busyListener({ id, repoPath, label: null })
  }
}
