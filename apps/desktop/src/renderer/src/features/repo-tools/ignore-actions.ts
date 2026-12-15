/**
 * "Ignore" in a file's right-click menu: add this file, every file with its
 * extension, or one of the folders it's in (any level, from its own folder up
 * to the top) to the repository's .gitignore.
 *
 * Ignoring only affects files git isn't tracking yet. If matching files are
 * already committed, Trellis offers to stop tracking them (they stay on
 * disk; the next commit removes them from the repository).
 */
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { runAction } from '@/lib/run-action'
import { confirmDialog } from '@/features/dialogs/dialog-store'

export type IgnoreKind = 'file' | 'extension' | 'folder'

/** One entry in the Ignore menu. */
export interface IgnoreChoice {
  kind: IgnoreKind
  /**
   * What to pass to 'repo:ignore': the file itself, or for a folder choice
   * the folder's path ending in "/" (which git/gitignore.ts reads as "this
   * folder" rather than "this file's folder").
   */
  target: string
  label: string
}

/**
 * The folders `path` is inside, nearest first: "a/b/c/file.jpg" gives
 * "a/b/c/", "a/b/", "a/". A path ending in "/" (an untracked folder in the
 * Changes list) is itself the nearest folder.
 */
export function enclosingFolders(path: string): string[] {
  const parts = path.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
  // Drop the file's own name, unless the path is already a folder.
  const depth = path.endsWith('/') ? parts.length : parts.length - 1
  const folders: string[] = []
  for (let i = depth; i > 0; i--) folders.push(parts.slice(0, i).join('/') + '/')
  return folders
}

/**
 * The menu choices that make sense for `path`, with their labels. Every
 * folder level is offered (not just the nearest), so a file deep inside
 * "assets/raw/2024/" can ignore all of "assets/raw/" in one go.
 */
export function ignoreChoices(path: string): IgnoreChoice[] {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return [
    { kind: 'file' as const, target: path, label: 'Ignore this file' },
    ...(dot > 0
      ? [
          {
            kind: 'extension' as const,
            target: path,
            label: `Ignore all *${name.slice(dot)} files`,
          },
        ]
      : []),
    ...enclosingFolders(path).map((folder) => ({
      kind: 'folder' as const,
      target: folder,
      label: `Ignore the folder ${folder}`,
    })),
  ]
}

export async function ignore(repo: string, path: string, kind: IgnoreKind) {
  const result = await runAction(repo, () => api.invoke('repo:ignore', repo, path, kind))
  if (!result) return
  toast.success(
    result.added
      ? `Added ${result.pattern} to .gitignore`
      : `${result.pattern} is already in .gitignore`,
  )
  const tracked = result.trackedMatches
  if (tracked.length === 0) return
  const shown = tracked.slice(0, 5).join(', ') + (tracked.length > 5 ? '…' : '')
  const ok = await confirmDialog({
    title: `Stop tracking ${tracked.length} ${tracked.length === 1 ? 'file' : 'files'}?`,
    description: `Already committed, so .gitignore doesn’t affect ${tracked.length === 1 ? 'it' : 'them'}: ${shown}. Stop tracking ${tracked.length === 1 ? 'it' : 'them'}? The files stay on your computer; your next commit removes them from the repository.`,
    confirmLabel: 'Stop tracking',
  })
  if (ok) {
    await runAction(repo, () => api.invoke('repo:untrack', repo, tracked), {
      success: 'Stopped tracking. Commit to record the change.',
    })
  }
}
