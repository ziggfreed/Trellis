/**
 * Stops identical read-only IPC calls (getStatus, getLog, getRefs...) from
 * running many times at once.
 *
 * WHY: the UI can ask for the same data again before the first answer
 * arrives (a refresh, then another one). Each request used to start its
 * own git commands, and the earlier ones kept running even though nobody
 * wanted their answers any more. On a slow machine that piled up git
 * processes until the whole computer struggled.
 *
 * Now, while a request runs, a repeat of it waits for it to finish and
 * then runs once more, and every further repeat in the meantime shares
 * that second run. So at most two of the same request exist at a time, and
 * nobody gets an answer older than their question (which simply sharing
 * the running request could give: it may have read the files before they
 * changed).
 *
 * Only for reads: two identical writes (staging a file twice) must both run.
 */

/** Channels that only read, by naming convention: "repo:getStatus", "repo:listFiles"... */
export function isReadChannel(channel: string): boolean {
  return /^[a-z]+:(get|list|find|read)[A-Z]/.test(channel) || channel === 'settings:get'
}

interface Entry {
  /** The run in progress. */
  current: Promise<unknown>
  /** The run that starts when `current` finishes, shared by every repeat meanwhile. */
  next: Promise<unknown> | null
}

export class InFlight {
  private readonly entries = new Map<string, Entry>()

  /** Run `task` now, or once the identical request in progress finishes (see above). */
  run<T>(channel: string, args: unknown[], task: () => Promise<T>): Promise<T> {
    let key: string
    try {
      key = `${channel}\0${JSON.stringify(args)}`
    } catch {
      return task() // arguments that can't be compared: don't coalesce
    }
    const entry = this.entries.get(key)
    if (!entry) {
      const created: Entry = { current: Promise.resolve(), next: null }
      this.entries.set(key, created)
      return this.start(key, created, task)
    }
    entry.next ??= entry.current
      .catch(() => {}) // the earlier run's failure is its callers' business
      .then(() => {
        entry.next = null
        return this.start(key, entry, task)
      })
    return entry.next as Promise<T>
  }

  private start<T>(key: string, entry: Entry, task: () => Promise<T>): Promise<T> {
    const promise = task().finally(() => {
      // Nothing waiting after this run: forget the request.
      if (entry.current === promise && !entry.next) this.entries.delete(key)
    })
    entry.current = promise
    return promise
  }
}
