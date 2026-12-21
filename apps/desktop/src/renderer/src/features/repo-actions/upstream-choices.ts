/**
 * The remote branches offered in a local branch's "Track remote branch"
 * menu. Pure, so the ordering is easy to test.
 */
import type { Ref } from '@shared/ipc'

/**
 * Remote branches `branch` could track, best first: branches with the same
 * name (origin/feature for feature, the usual choice) come before the rest,
 * which are in name order. The current upstream is left out, since tracking
 * it again would change nothing.
 */
export function upstreamChoices(branch: Ref, refs: Ref[]): string[] {
  const sameName = (ref: Ref) =>
    ref.remote !== undefined && ref.name === `${ref.remote}/${branch.name}`
  return refs
    .filter((ref) => ref.type === 'remote-branch' && ref.name !== branch.upstream)
    .sort((a, b) => Number(sameName(b)) - Number(sameName(a)) || a.name.localeCompare(b.name))
    .map((ref) => ref.name)
}
