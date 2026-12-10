/**
 * Housekeeping that keeps git fast on big repositories. Trellis does this
 * in the background (see apps/desktop/src/main/services/repo-upkeep.ts).
 *
 * Two kinds:
 *
 * - Refreshing the index's file timestamps (`refreshIndex`). To tell
 *   whether a file changed, git compares its size and timestamps with the
 *   ones saved in the index, and only reads the file when they differ.
 *   When something touches files without changing them (a build, an
 *   editor, a sync tool, switching branches in another program), every
 *   `git status` reads them all again. Normally status saves what it
 *   learned, so it pays once, but Trellis runs git with
 *   GIT_OPTIONAL_LOCKS=0 (so its constant background reads never lock the
 *   index while you use git in a terminal), and status can't save then.
 *   Measured on a test repository with 5,000 touched files: about 450 ms
 *   for every status, then 9 ms after one refresh.
 *
 * - The commit-graph file (`hasCommitGraph`, `writeCommitGraph`). It lets
 *   git walk history without opening each commit, so `git log
 *   --topo-order` (the history view) can show its first page without
 *   reading all of history first: 255 ms down to 33 ms on a test
 *   repository with 60,000 commits, and far more on real large ones. Git's
 *   automatic maintenance writes it, but Trellis turns that off for its
 *   background fetches (it can keep the disk busy for minutes), so the app
 *   writes it itself after fetches (`writeCommitGraph` with --split only
 *   adds the new commits, which is cheap).
 *
 *   Not with `fetch.writeCommitGraph`: a fetch that can't take the
 *   commit-graph lock (another write running, or a lock file left behind
 *   by a process that was killed) fails with exit code 128 even though the
 *   fetch itself worked. A separate write can fail without harming the fetch.
 */
import { existsSync } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { runGit } from './run-git'
import { gitPath } from './git-paths'

/**
 * Update the index's saved timestamps for files whose contents haven't
 * changed, so later `git status` calls needn't read them again. Takes the
 * index lock while it runs (well under a second unless many files were
 * touched). Does nothing harmful when files really changed or conflicts
 * are unresolved: those are just reported (exit code 1), not staged.
 */
export async function refreshIndex(repoPath: string, signal?: AbortSignal): Promise<void> {
  await runGit(['update-index', '-q', '--refresh'], {
    cwd: repoPath,
    okExitCodes: [0, 1],
    ...(signal ? { signal } : {}),
  })
}

/** Whether the repository has a commit-graph file (a single file or a split chain). */
export async function hasCommitGraph(repoPath: string): Promise<boolean> {
  const info = await gitPath(repoPath, 'objects/info')
  return (
    existsSync(join(info, 'commit-graph')) ||
    existsSync(join(info, 'commit-graphs', 'commit-graph-chain'))
  )
}

/** A lock file this old can't belong to a running commit-graph write: it was left behind. */
export const STALE_LOCK_MS = 10 * 60_000

/**
 * Write a commit-graph covering every commit reachable from a ref, with
 * changed-path filters (which also speed up a file's history). `--split`
 * adds a layer to an existing graph instead of rewriting it, so writes
 * after fetches stay cheap.
 *
 * Callers should run one at a time per repository (git refuses a second
 * while one holds the lock). A lock file older than STALE_LOCK_MS is
 * removed first: a write takes seconds, so it was left by a git process
 * that was killed, and it would block every later write.
 *
 * Not cancellable on purpose: a forced stop (taskkill on Windows) is what
 * leaves those lock files behind. It doesn't need the repository's
 * operation queue either: it only adds files under objects/info, behind
 * git's own lock.
 */
export async function writeCommitGraph(repoPath: string): Promise<void> {
  const info = await gitPath(repoPath, 'objects/info')
  for (const lock of [
    join(info, 'commit-graph.lock'),
    join(info, 'commit-graphs', 'commit-graph-chain.lock'),
  ]) {
    const age = await stat(lock).then(
      (s) => Date.now() - s.mtimeMs,
      () => null,
    )
    if (age !== null && age > STALE_LOCK_MS) await unlink(lock).catch(() => {})
  }
  await runGit(['commit-graph', 'write', '--reachable', '--split', '--changed-paths'], {
    cwd: repoPath,
  })
}
