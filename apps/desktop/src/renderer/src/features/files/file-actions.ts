/**
 * Opening the Files view from elsewhere: a file (Go to file, "Show in
 * Files"), or the files of a branch, tag or commit ("Browse files").
 */
import { shortSha } from '@/lib/format'
import { useRepoViewStore, type FilesState } from '@/features/repo-view/repo-view-store'

function updateFiles(repo: string, patch: Partial<FilesState>) {
  const store = useRepoViewStore.getState()
  const current = store.byRepo[repo]?.files ?? {
    revision: null,
    revisionLabel: null,
    path: null,
    reveal: false,
  }
  store.update(repo, { view: 'files', files: { ...current, ...patch } })
}

/** Show `path` in the Files view (in the commit already shown there, if any), opening its folders. */
export function showFile(repo: string, path: string) {
  updateFiles(repo, { path, reveal: true })
}

/** Show a working-tree file (from the changes list, say): switches back from a commit if needed. */
export function showWorkingFile(repo: string, path: string) {
  updateFiles(repo, { path, reveal: true, revision: null, revisionLabel: null })
}

/**
 * Browse the files of commit `sha`, named `label` (a branch or tag name;
 * defaults to the short hash). The selected file stays selected if it exists there.
 */
export function browseFilesAt(repo: string, sha: string, label?: string) {
  updateFiles(repo, { revision: sha, revisionLabel: label ?? shortSha(sha), reveal: true })
}

/** Back to the working tree (the files on disk). */
export function browseWorkingTree(repo: string) {
  updateFiles(repo, { revision: null, revisionLabel: null, reveal: true })
}
