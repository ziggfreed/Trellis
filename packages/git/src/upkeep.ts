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
 *   background fetches (it can keep the disk busy for minutes), so
 *   `FETCH_CONFIG` asks fetches to update it instead, which is cheap.
 */
import { existsSync } from 'node:fs'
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

/**
 * Write a commit-graph covering every commit reachable from a ref, with
 * changed-path filters (which also speed up a file's history). `--split`
 * adds a layer to an existing graph instead of rewriting it, so later
 * writes (after fetches, see FETCH_CONFIG) stay cheap.
 *
 * Not cancellable on purpose: git cleans up its lock file when it finishes
 * or exits normally, but a forced stop on Windows can leave the lock behind,
 * and then no later write succeeds. It doesn't need the repository's
 * operation queue either: it only adds files under objects/info, behind
 * git's own lock.
 */
export async function writeCommitGraph(repoPath: string): Promise<void> {
  await runGit(['commit-graph', 'write', '--reachable', '--split', '--changed-paths'], {
    cwd: repoPath,
  })
}

/**
 * Settings for commands that fetch (fetch, pull; see RunGitOptions.config):
 * keep the commit-graph up to date with the commits just downloaded, as
 * git's maintenance would.
 */
export const FETCH_CONFIG: Readonly<Record<string, string>> = { 'fetch.writeCommitGraph': 'true' }
