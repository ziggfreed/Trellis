/**
 * Working-tree writes (staging, unstaging, discarding, swapping) still
 * running in each repository, so status requests can wait for them.
 *
 * WHY: those actions update the changes lists before git runs (see
 * features/changes/optimistic-status.ts). If something else asks for the
 * status while git is still working (the file watcher noticing a change,
 * or its start-up check, which on Windows can land at any moment), the
 * answer reflects the moment before the action, and the file you just
 * staged jumps back to Unstaged until the next refresh. That also rebuilt
 * its row and lost keyboard focus. Making those status requests wait until
 * the write is done means they always see its result.
 *
 * Only these quick writes are tracked; status never waits for fetches or
 * other long operations.
 */
const pending = new Map<string, Set<Promise<unknown>>>()

/** Remember `write` as running in `repoPath` until it settles. Returns it unchanged. */
export function trackWrite<T>(repoPath: string, write: Promise<T>): Promise<T> {
  let set = pending.get(repoPath)
  if (!set) pending.set(repoPath, (set = new Set()))
  set.add(write)
  const forget = () => {
    set.delete(write)
    if (set.size === 0 && pending.get(repoPath) === set) pending.delete(repoPath)
  }
  write.then(forget, forget)
  return write
}

/** Resolves once no tracked write is running in `repoPath` (straight away if none is). */
export async function writesSettled(repoPath: string): Promise<void> {
  for (let set = pending.get(repoPath); set && set.size > 0; set = pending.get(repoPath)) {
    await Promise.allSettled([...set])
  }
}
