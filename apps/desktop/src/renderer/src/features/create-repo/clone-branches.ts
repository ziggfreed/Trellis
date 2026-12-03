/**
 * The clone dialog's branch box: what to show while the remote's branches
 * are being listed (git ls-remote), once they are, or if listing failed.
 * Listing is only a convenience: the box always accepts any branch or tag
 * name, and leaving it empty clones the remote's default branch.
 */
import type { RemoteBranchList } from '@shared/ipc'

/** Where listing the branches of `url` has got to. */
export type BranchListing =
  | { status: 'idle'; url?: undefined }
  | { status: 'loading'; url: string }
  | ({ status: 'loaded'; url: string } & RemoteBranchList)
  | { status: 'error'; url: string; message: string }

export interface BranchListStatus {
  /** Placeholder for the empty box (what leaving it empty does). */
  placeholder: string
  /** Suggestions, default branch first. */
  branches: string[]
  /** A line under the box, or null for none. */
  message: string | null
}

/**
 * What the branch box shows for `listing`, given the URL now typed. A listing
 * for a different URL (the user has since edited it) counts as none.
 */
export function branchListStatus(listing: BranchListing, url: string): BranchListStatus {
  const none = { placeholder: 'Default branch', branches: [], message: null }
  if (listing.status === 'idle' || listing.url !== url) return none
  switch (listing.status) {
    case 'loading':
      return { ...none, message: 'Looking up branches…' }
    case 'error':
      return {
        ...none,
        message: 'Couldn’t list the branches. You can still type a branch or tag name.',
      }
    case 'loaded': {
      const { branches, defaultBranch } = listing
      if (branches.length === 0) return { ...none, message: 'The repository has no branches yet.' }
      return {
        placeholder: defaultBranch ? `Default branch (${defaultBranch})` : 'Default branch',
        branches,
        message: `${branches.length} ${branches.length === 1 ? 'branch' : 'branches'} found. Leave empty for the default, or choose or type one.`,
      }
    }
  }
}
