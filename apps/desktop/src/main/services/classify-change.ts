/**
 * Decides what a changed file means for the UI, so we refresh only what's
 * needed. Kept separate from the watcher so it can be unit tested.
 */

/**
 * What to refresh after a file changes:
 * - `status`: the working-tree changes list.
 * - `all`: everything (history, branches, tags, stashes and status).
 * - null: nothing, the change doesn't affect anything we show.
 */
export type ChangeScope = 'status' | 'all' | null

/**
 * Classify one changed path, given relative to the repository root with
 * forward slashes, e.g. "src/app.ts" or ".git/refs/heads/main".
 */
export function classifyChange(relativePath: string): ChangeScope {
  if (relativePath !== '.git' && !relativePath.startsWith('.git/')) {
    // An ordinary file in the working tree.
    return 'status'
  }

  const inside = relativePath.slice('.git/'.length)
  // Lock files appear and disappear during every git command; the real file
  // is written when the lock is released, and we react to that instead.
  if (inside.endsWith('.lock')) return null
  // Object storage changes constantly but only matters once a ref points at
  // the new objects, which shows up as a ref change.
  if (inside.startsWith('objects/') || inside.startsWith('logs/')) return null
  // Trellis's own undo log, written after every operation; refreshing for it would be wasted work.
  if (inside.startsWith('trellis/')) return null
  // Git's built-in file monitor (core.fsmonitor=true, common on Windows and
  // macOS) creates and deletes a "cookie" file in fsmonitor--daemon/cookies/
  // for every command that reads the index, such as the `git status` we run
  // when refreshing. Reacting to those made a refresh trigger the next one,
  // forever, which kept git running non-stop and could slow a whole laptop
  // to a crawl. They never mean anything changed. (The .ipc file is the
  // daemon's socket on macOS.)
  if (inside.startsWith('fsmonitor--daemon') || inside.endsWith('.ipc')) return null
  // The index tracks what's staged.
  if (inside === 'index') return 'status'
  // HEAD, refs, packed-refs, stash, MERGE_HEAD, FETCH_HEAD... all affect history or branches.
  return 'all'
}

/** Combine two scopes, keeping the larger one ("all" beats "status" beats null). */
export function mergeScopes(a: ChangeScope, b: ChangeScope): ChangeScope {
  if (a === 'all' || b === 'all') return 'all'
  if (a === 'status' || b === 'status') return 'status'
  return null
}

/**
 * True if a change to this path (relative, "/"-separated, as for
 * classifyChange) can only mean branches, tags or HEAD moved: worth
 * checking whether they really did before reloading the history (see
 * RefreshScheduler's `refsChanged`). FETCH_HEAD is rewritten by every
 * fetch, even one that found nothing new.
 */
export function isRefsChange(relativePath: string): boolean {
  if (!relativePath.startsWith('.git/')) return false
  const inside = relativePath.slice('.git/'.length)
  return (
    ['HEAD', 'packed-refs', 'FETCH_HEAD', 'ORIG_HEAD'].includes(inside) ||
    inside.startsWith('refs/')
  )
}
