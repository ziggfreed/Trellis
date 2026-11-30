/**
 * The files of a repository for the Files view: either the working tree as
 * it is now, or the tree of any branch, tag or commit.
 *
 * The working tree list is what git knows about plus new files it doesn't
 * ignore (`ls-files --cached --others --exclude-standard`), so build output
 * and node_modules stay out of the way. Ignored folders are listed
 * separately, as single entries, so the UI can show them greyed out
 * without listing the thousands of files inside.
 */
import { runGit } from './run-git'
import { readBlob } from './file-contents'
import type { FileContent, FileList } from './types'

const split = (output: string) => output.split('\0').filter(Boolean)

/**
 * Every file at `revision` (a branch, tag or commit), or in the working tree
 * when `revision` is null. Paths are relative to the repository root, with
 * forward slashes, sorted.
 */
export async function listFiles(repoPath: string, revision: string | null): Promise<FileList> {
  if (revision !== null) {
    const { stdout } = await runGit(['ls-tree', '-r', '-z', '--name-only', revision, '--'], {
      cwd: repoPath,
    })
    return { files: split(stdout).sort(), ignored: [] }
  }
  const [known, ignored] = await Promise.all([
    runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repoPath }),
    // --directory lists an ignored folder once ("node_modules/") instead of every file in it.
    runGit(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], {
      cwd: repoPath,
    }),
  ])
  // A file with conflicts is listed once per side; keep one of each.
  const files = [...new Set(split(known.stdout))].sort()
  return { files, ignored: split(ignored.stdout).sort() }
}

/** A file's content at `revision` (a branch, tag or commit), with the usual size and binary checks. */
export function readFileAt(repoPath: string, revision: string, path: string): Promise<FileContent> {
  return readBlob(repoPath, `${revision}:${path}`)
}
