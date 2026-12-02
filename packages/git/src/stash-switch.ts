/**
 * Switching branch when uncommitted changes are in the way: put them in the
 * stash, switch, and bring them back, but only promise they'll come back
 * cleanly when git can show they will.
 *
 * Predicting (planStashSwitch) changes nothing:
 *  - `git stash create` records the tracked changes as a commit without
 *    touching the working tree, the index or the stash list;
 *  - `git merge-tree --write-tree --merge-base=HEAD <target> <that commit>`
 *    does, in memory, the same three-way merge `git stash pop` will do after
 *    the switch (base: the commit the changes were made on; one side: the
 *    target; other side: the changes). Exit code 0 means clean; 1 means
 *    conflicts, and it lists the files. That form needs git 2.40; older git
 *    can't tell, and the UI only offers to keep the changes in the stash.
 *  - New (untracked) files aren't in that commit; they'd clash if the target
 *    has a file at the same path, so those are checked separately.
 */
import { runGit } from './run-git'
import type { StashSwitchPlan, StashSwitchResult } from './types'

const split = (output: string, separator = '\0') => output.split(separator).filter(Boolean)

/** Would the uncommitted changes come back cleanly after switching to `target` (a commit-ish)? */
export async function planStashSwitch(repoPath: string, target: string): Promise<StashSwitchPlan> {
  const [created, head, targetSha, untracked] = await Promise.all([
    runGit(['stash', 'create'], { cwd: repoPath }),
    runGit(['rev-parse', 'HEAD'], { cwd: repoPath }),
    runGit(['rev-parse', '--verify', `${target}^{commit}`], { cwd: repoPath }),
    runGit(['ls-files', '-z', '--others', '--exclude-standard'], { cwd: repoPath }),
  ])
  const files: string[] = []

  // New files clash with files of the same name on the target.
  const newFiles = new Set(split(untracked.stdout))
  if (newFiles.size) {
    const onTarget = await runGit(['ls-tree', '-r', '-z', '--name-only', targetSha.stdout.trim()], {
      cwd: repoPath,
    })
    for (const path of split(onTarget.stdout)) if (newFiles.has(path)) files.push(path)
  }

  const stash = created.stdout.trim()
  if (stash) {
    const merge = await runGit(
      [
        'merge-tree',
        '--write-tree',
        '--name-only',
        '--no-messages',
        `--merge-base=${head.stdout.trim()}`,
        targetSha.stdout.trim(),
        stash,
      ],
      { cwd: repoPath, okExitCodes: [0, 1, 128, 129] },
    )
    // 0: clean. 1: conflicts (first line is the tree, then the files).
    // Anything else: this git doesn't know the options.
    if (merge.exitCode === 1) files.push(...split(merge.stdout, '\n').slice(1))
    else if (merge.exitCode !== 0) return { reapply: 'unknown' }
  }
  return files.length
    ? { reapply: 'conflicts', files: [...new Set(files)].sort() }
    : { reapply: 'clean' }
}

/**
 * Stash the uncommitted changes (new files included), run `switchBranch`,
 * then, with `reapply`, bring the changes back. If switching fails, the
 * changes are restored straight away and the error passed on.
 */
export async function stashSwitch(
  repoPath: string,
  switchBranch: () => Promise<void>,
  options: { reapply: boolean; message: string },
): Promise<StashSwitchResult> {
  await runGit(['stash', 'push', '--include-untracked', '-m', options.message], { cwd: repoPath })
  try {
    await switchBranch()
  } catch (error) {
    await runGit(['stash', 'pop', '--index'], { cwd: repoPath, okExitCodes: [0, 1] })
    throw error
  }
  if (!options.reapply) return { reapplied: false, stashKept: true, conflicts: false }

  // Keep what was staged staged if possible; if the staged part can't be
  // restored exactly ("Conflicts in index"), git changes nothing, so bring
  // the changes back without the staging instead.
  const withIndex = await runGit(['stash', 'pop', '--index'], {
    cwd: repoPath,
    okExitCodes: [0, 1],
  })
  if (withIndex.exitCode === 0) return { reapplied: true, stashKept: false, conflicts: false }
  const plain = await runGit(['stash', 'pop'], { cwd: repoPath, okExitCodes: [0, 1] })
  // A pop that conflicts keeps the stash entry and leaves conflict markers.
  return plain.exitCode === 0
    ? { reapplied: true, stashKept: false, conflicts: false }
    : { reapplied: false, stashKept: true, conflicts: true }
}
