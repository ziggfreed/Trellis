/**
 * Works out what "Push" should do for the current branch. Pure, so the
 * rules are easy to test:
 *
 * - The branch has an upstream with the same name (e.g. origin/feature for
 *   feature): push to it.
 * - The upstream has a different name (e.g. the branch "ZFM-1990" tracks
 *   origin/development, which happens when a branch was made from a remote
 *   branch by another tool or older Trellis): ask. Pushing there would put
 *   the branch's commits straight onto development, so we don't guess. This
 *   matches git's own default (`push.default=simple`), which refuses such a
 *   push from the command line.
 * - No upstream yet: push to a branch of the same name on "origin" (or the
 *   only remote) and remember it as the upstream (`--set-upstream`).
 * - Detached HEAD or no remotes: explain why we can't push.
 */
import type { BranchStatus, PushRequest, Remote } from '@shared/ipc'

export type PushPlan =
  | { ok: true; request: PushRequest }
  | {
      ok: 'choose'
      /** Push to the tracked branch even though its name differs. */
      upstream: PushRequest
      /** Push to a same-named branch on the same remote and track it instead. */
      sameName: PushRequest
    }
  | { ok: false; reason: string }

export function planPush(branch: BranchStatus, remotes: Remote[]): PushPlan {
  if (!branch.head)
    return {
      ok: false,
      reason: 'You’re not on a branch (detached HEAD), so there’s nothing to push.',
    }
  if (branch.oid === null)
    return { ok: false, reason: 'This branch has no commits yet. Make a commit first.' }

  if (branch.upstream) {
    // An upstream like "origin/feature/x" is "<remote>/<branch>". Match the
    // remote by name, since branch names can contain slashes too.
    const remote = remotes
      .map((r) => r.name)
      .sort((a, b) => b.length - a.length)
      .find((name) => branch.upstream!.startsWith(`${name}/`))
    if (remote) {
      const remoteBranch = branch.upstream.slice(remote.length + 1)
      const upstream = { remote, branch: branch.head, remoteBranch }
      if (remoteBranch === branch.head) return { ok: true, request: upstream }
      return {
        ok: 'choose',
        upstream,
        sameName: { remote, branch: branch.head, setUpstream: true },
      }
    }
  }

  const remote = remotes.find((r) => r.name === 'origin') ?? remotes[0]
  if (!remote)
    return { ok: false, reason: 'This repository has no remotes to push to. Add one first.' }
  return { ok: true, request: { remote: remote.name, branch: branch.head, setUpstream: true } }
}
