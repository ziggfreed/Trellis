/**
 * "Swap staged and unstaged": what moves where.
 *
 * A file that's only staged is unstaged; a file with only unstaged changes
 * (new files included) is staged. A file with both (partly staged, so it's
 * in both lists) is left alone: swapping two sets of changes inside one
 * file isn't something git can do cleanly. Pure, so it's unit-tested
 * (swap.test.ts).
 */
import type { ChangeEntry } from './group-changes'

export interface SwapPlan {
  /** Paths to stage. */
  stage: string[]
  /** Paths to unstage (a staged rename includes its old path too). */
  unstage: string[]
  /** Partly staged files, left as they are. */
  skipped: string[]
}

/** The swap for the current Staged and Unstaged lists. */
export function planSwap(
  staged: readonly ChangeEntry[],
  unstaged: readonly ChangeEntry[],
): SwapPlan {
  const stagedPaths = new Set(staged.map((e) => e.path))
  const unstagedPaths = new Set(unstaged.map((e) => e.path))
  return {
    stage: unstaged.filter((e) => !stagedPaths.has(e.path)).map((e) => e.path),
    unstage: staged
      .filter((e) => !unstagedPaths.has(e.path))
      .flatMap((e) => (e.origPath ? [e.path, e.origPath] : [e.path])),
    skipped: staged.filter((e) => unstagedPaths.has(e.path)).map((e) => e.path),
  }
}

/** True if the swap would change anything. */
export const swapChangesSomething = (plan: SwapPlan) =>
  plan.stage.length > 0 || plan.unstage.length > 0
