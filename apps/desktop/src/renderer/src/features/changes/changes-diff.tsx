/**
 * The right side of the Changes view: the changes to the current file, or to
 * all the selected files when several are selected.
 */
import { useMemo } from 'react'
import { useStatus } from '@/features/repos/use-repo-data'
import { useRepoView } from '@/features/repo-view/repo-view-store'
import { CombinedPatchView } from './combined-patch-view'
import { filesToShow, type FileSelection } from './file-selection'
import { groupChanges } from './group-changes'
import { PatchView } from './patch-view'

/** Shows the diff for the selection made in ChangesList. */
export function ChangesDiff({
  repoPath,
  selection,
}: {
  repoPath: string
  selection: FileSelection
}) {
  const [view] = useRepoView(repoPath)
  const files = useStatus(repoPath).data?.files
  const shown = useMemo(() => {
    // Skip sorting the whole status again when there's no multi-selection.
    if (!files || selection.paths.size < 2) return null
    const groups = groupChanges(files)
    return filesToShow(selection, {
      staged: groups.staged.map((e) => e.path),
      unstaged: groups.unstaged.map((e) => e.path),
    })
  }, [files, selection])

  if (shown && shown.paths.length > 1) {
    return <CombinedPatchView repoPath={repoPath} area={shown.area} files={shown.paths} />
  }

  const current = view.selectedFile
  const single = shown
    ? { area: shown.area, path: shown.paths[0]! }
    : current?.kind === 'staged' || current?.kind === 'unstaged'
      ? { area: current.kind, path: current.path }
      : null
  if (!single) {
    return (
      <p className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Select a file to see its changes.
      </p>
    )
  }
  return (
    <PatchView
      key={`${single.area}:${single.path}`}
      repoPath={repoPath}
      file={single.path}
      area={single.area}
    />
  )
}
