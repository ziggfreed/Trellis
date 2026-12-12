/**
 * Plain-language wording for where the git name and email come from.
 *
 * Git reads user.name/user.email from several config files, and a repository
 * can quietly override the global ones (or a machine-wide config can supply
 * them). People pushing under the wrong name usually don't know which file is
 * responsible, so the commit box says it, and the identity dialog offers to
 * save to the matching place.
 */
import type { GitConfigScope } from '@shared/ipc'

/** Where the identity dialog saves: the global config, or one repository's own. */
export type IdentityTarget = 'global' | 'repo'

/** Whether `scope` is the repository's own config (including a worktree's). */
export const isRepoScope = (scope: GitConfigScope | null | undefined): boolean =>
  scope === 'local' || scope === 'worktree'

/** "set for this repository only", for the commit box's "Committing as" line. */
export function describeIdentitySource(scope: GitConfigScope | null | undefined): string {
  switch (scope) {
    case 'local':
    case 'worktree':
      return 'set for this repository only'
    case 'global':
      return 'from your global git settings'
    case 'system':
      return 'from this computer’s system-wide git settings'
    case 'command':
      return 'set by a command-line override'
    default:
      return 'not set'
  }
}

/**
 * Where the dialog should save by default: back to the repository when that's
 * where the current identity lives (fixing it there is what the user expects),
 * otherwise the global config every repository shares.
 */
export const defaultIdentityTarget = (scope: GitConfigScope | null | undefined): IdentityTarget =>
  isRepoScope(scope) ? 'repo' : 'global'
