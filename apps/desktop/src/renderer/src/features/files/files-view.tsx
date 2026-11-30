/**
 * The Files view: every file in the repository as a folder tree on the
 * left, and the selected file on the right.
 *
 * - The tree shows the working tree (with each file's change marked, and
 *   ignored folders greyed out), or the files of any branch, tag or commit
 *   (the picker at the top). A filter box narrows it by name.
 * - The file opens in an editor: editable for working-tree files (Save or
 *   Ctrl/Cmd+S; unsaved edits are kept as drafts, see drafts.ts), read-only
 *   at a commit. Buttons open its blame, history, its changes in the
 *   Changes view, or the file in your own editor.
 * - Ctrl/Cmd+P (Go to file, quick-open.tsx) jumps straight to a file.
 *
 * The tree is virtualised (only rows on screen are rendered), so big
 * repositories with tens of thousands of files stay quick. Tree logic is in
 * file-tree.ts.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ChevronRight,
  ExternalLink,
  FileDiff,
  FileText,
  Folder,
  FolderOpen,
  History,
  Save,
  ScanText,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { create } from 'zustand'
import type { ChangeKind } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { ChangeBadge } from '@/components/change-badge'
import { FilePath } from '@/components/file-path'
import { LoadingState } from '@/components/loading-state'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatBytes } from '@/lib/format'
import { runAction } from '@/lib/run-action'
import { useStatus } from '@/features/repos/use-repo-data'
import { useRepoView, useRepoViewStore } from '@/features/repo-view/repo-view-store'
import { usePanelLayout } from '@/features/layout/panel-layout'
import { openFileView, copyToClipboard } from '@/features/repo-actions/actions'
import { searchWords } from '@/features/sidebar/sidebar-search'
import { shortcutLabel } from '@/features/shortcuts/shortcut-label'
import {
  buildFileTree,
  filterTree,
  foldersContaining,
  parentFolders,
  visibleRows,
} from './file-tree'
import { useFileContent, useFileList } from './use-files'
import { draftText, setDraft, useDraft, useDraftPaths } from './drafts'
import { RevisionPicker } from './revision-picker'

const FileEditor = lazy(() => import('./file-editor').then((m) => ({ default: m.FileEditor })))

const ROW_HEIGHT = 24

// ---------------------------------------------------------------------------
// Open folders, remembered per repository and commit for the session
// ---------------------------------------------------------------------------

interface OpenFolderStore {
  /** "<repo>\0<revision or 'working'>" -> open folder paths. */
  open: Record<string, string[]>
  set: (key: string, folders: string[]) => void
}
const useOpenFolderStore = create<OpenFolderStore>((set) => ({
  open: {},
  set: (key, folders) => set((s) => ({ open: { ...s.open, [key]: folders } })),
}))

function useOpenFolders(repoPath: string, revision: string | null) {
  const key = `${repoPath}\0${revision ?? 'working'}`
  const folders = useOpenFolderStore((s) => s.open[key])
  const set = useOpenFolderStore((s) => s.set)
  const open = useMemo(() => new Set(folders ?? []), [folders])
  return {
    open,
    toggle: (folder: string) =>
      set(key, open.has(folder) ? [...open].filter((f) => f !== folder) : [...open, folder]),
    add: (more: string[]) => set(key, [...new Set([...open, ...more])]),
  }
}

/** The change to show for a working-tree file: the unsaved one if there is one, else the staged one. */
function useChanges(repoPath: string, enabled: boolean) {
  const status = useStatus(repoPath).data
  return useMemo(() => {
    const changes = new Map<string, ChangeKind>()
    if (enabled) for (const f of status?.files ?? []) changes.set(f.path, (f.unstaged ?? f.staged)!)
    return changes
  }, [status, enabled])
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

export function FilesView({ repoPath }: { repoPath: string }) {
  const [view] = useRepoView(repoPath)
  const layout = usePanelLayout('files-layout', ['tree', 'file'])
  return (
    <ResizablePanelGroup orientation="horizontal" {...layout} data-testid="files-view">
      <ResizablePanel id="tree" defaultSize="30%" minSize="15%">
        <FileTreePanel repoPath={repoPath} />
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id="file" minSize="30%">
        {view.files.path ? (
          <FilePanel repoPath={repoPath} path={view.files.path} />
        ) : (
          <p className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
            Choose a file, or press {shortcutLabel('files.quickOpen') || 'Go to file'} to find one
            by name.
          </p>
        )}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

function FileTreePanel({ repoPath }: { repoPath: string }) {
  const [view, setView] = useRepoView(repoPath)
  const { revision, path: selected, reveal } = view.files
  const list = useFileList(repoPath, revision).data
  const changes = useChanges(repoPath, revision === null)
  const drafts = useDraftPaths(repoPath)
  const [filter, setFilter] = useState('')
  const words = searchWords(filter)
  const filtering = words.length > 0
  const { open, toggle, add } = useOpenFolders(repoPath, revision)

  const tree = useMemo(() => buildFileTree(list?.files ?? [], list?.ignored ?? []), [list])
  const shown = useMemo(() => filterTree(tree, words), [tree, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => visibleRows(shown, open, filtering), [shown, open, filtering])
  const changedFolders = useMemo(
    () => foldersContaining([...changes.keys(), ...drafts]),
    [changes, drafts],
  )
  const draftSet = useMemo(() => new Set(drafts), [drafts])

  const select = (path: string) => setView({ files: { ...view.files, path, reveal: false } })

  const scrollRef = useRef<HTMLDivElement>(null)
  // eslint-disable-next-line react-hooks/incompatible-library -- not using the React Compiler
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  })
  const selectedIndex = rows.findIndex((r) => r.node.path === selected)

  // A file opened from elsewhere: open its folders, then scroll to it.
  useEffect(() => {
    if (!reveal || !selected || !list) return
    const folders = parentFolders(selected).filter((f) => !open.has(f))
    if (folders.length) add(folders)
    else {
      if (selectedIndex >= 0) virtualizer.scrollToIndex(selectedIndex, { align: 'center' })
      setView({ files: { ...view.files, reveal: false } })
    }
  }, [reveal, selected, list, open, selectedIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Arrow keys: move, open and close folders; Enter opens a folder or file. */
  const onKeyDown = (event: React.KeyboardEvent) => {
    const index = selectedIndex
    const row = rows[index]
    const go = (i: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, i))]
      if (!target) return
      select(target.node.path)
      virtualizer.scrollToIndex(rows.indexOf(target), { align: 'auto' })
    }
    switch (event.key) {
      case 'ArrowDown':
        go(index + 1)
        break
      case 'ArrowUp':
        go(index === -1 ? 0 : index - 1)
        break
      case 'ArrowRight':
        if (row?.node.kind === 'folder' && !row.open && !row.node.ignored) toggle(row.node.path)
        else go(index + 1)
        break
      case 'ArrowLeft':
        if (row?.node.kind === 'folder' && row.open) toggle(row.node.path)
        else if (row) {
          const parent = parentFolders(row.node.path).at(-1)
          if (parent) go(rows.findIndex((r) => r.node.path === parent))
        }
        break
      case 'Enter':
        if (row?.node.kind === 'folder' && !row.node.ignored) toggle(row.node.path)
        break
      default:
        return
    }
    event.preventDefault()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-1">
        <RevisionPicker repoPath={repoPath} />
        <div className="ml-auto flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border bg-background px-2 focus-within:ring-2 focus-within:ring-ring/50">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
            placeholder="Filter files…"
            aria-label="Filter files"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {filter && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setFilter('')}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      {!list ? (
        <LoadingState label="Loading files…" />
      ) : rows.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted-foreground">
          {filtering ? 'No files match.' : 'No files.'}
        </p>
      ) : (
        <div
          ref={scrollRef}
          role="tree"
          aria-label="Files"
          tabIndex={0}
          aria-activedescendant={selectedIndex >= 0 ? `file-row-${selectedIndex}` : undefined}
          onKeyDown={onKeyDown}
          className="min-h-0 flex-1 overflow-auto py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <div style={{ height: virtualizer.getTotalSize() }} className="relative">
            {virtualizer.getVirtualItems().map((item) => {
              const { node, depth, open: isOpen } = rows[item.index]!
              const isFolder = node.kind === 'folder'
              const change = isFolder ? undefined : changes.get(node.path)
              const Icon = isFolder ? (isOpen ? FolderOpen : Folder) : FileText
              const row = (
                <div
                  id={`file-row-${item.index}`}
                  role="treeitem"
                  aria-level={depth + 1}
                  aria-selected={node.path === selected}
                  aria-expanded={isFolder && !node.ignored ? isOpen : undefined}
                  data-testid="file-row"
                  data-path={node.path}
                  title={node.ignored ? `${node.path} (ignored by .gitignore)` : node.path}
                  onClick={() => {
                    if (isFolder) {
                      if (!node.ignored) toggle(node.path)
                    } else select(node.path)
                  }}
                  style={{
                    height: ROW_HEIGHT,
                    transform: `translateY(${item.start}px)`,
                    paddingLeft: 8 + depth * 14,
                  }}
                  className={cn(
                    'absolute inset-x-0 top-0 flex cursor-default items-center gap-1.5 pr-2',
                    node.path === selected ? 'bg-accent' : 'hover:bg-accent/50',
                    node.ignored && 'text-muted-foreground/70 italic',
                  )}
                >
                  <ChevronRight
                    className={cn(
                      'size-3.5 shrink-0 text-muted-foreground transition-transform',
                      (!isFolder || node.ignored) && 'invisible',
                      isOpen && 'rotate-90',
                    )}
                  />
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className={cn('truncate', change && 'text-foreground')}>{node.name}</span>
                  {draftSet.has(node.path) && (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-brand"
                      title="Unsaved changes"
                      data-testid="draft-dot"
                    />
                  )}
                  <span className="ml-auto flex shrink-0 items-center">
                    {change && <ChangeBadge change={change} />}
                    {isFolder && changedFolders.has(node.path) && (
                      <span
                        className="size-1.5 rounded-full bg-muted-foreground/60"
                        title="Has changes inside"
                      />
                    )}
                  </span>
                </div>
              )
              return isFolder || node.ignored ? (
                <div key={node.path}>{row}</div>
              ) : (
                <FileRowMenu
                  key={node.path}
                  repoPath={repoPath}
                  path={node.path}
                  revision={revision}
                >
                  {row}
                </FileRowMenu>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/** Right-click menu for a file in the tree. */
function FileRowMenu(props: {
  repoPath: string
  path: string
  revision: string | null
  children: React.ReactElement
}) {
  const { repoPath, path, revision } = props
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{props.children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={() => openBlame(repoPath, path, revision)}>
          Blame
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => openFileView(repoPath, path, 'history')}>
          File history
        </ContextMenuItem>
        {revision === null && (
          <ContextMenuItem
            onSelect={() =>
              void runAction(repoPath, () => api.invoke('repo:openFile', repoPath, path))
            }
          >
            Open in editor
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => void copyToClipboard(path, 'path')}>
          Copy path
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Open the blame view for a file: as it is now, or as it was at `revision`. */
function openBlame(repoPath: string, path: string, revision: string | null) {
  openFileView(repoPath, path, 'blame')
  if (revision) {
    // The blame view shows the newest of `revisions` (see FileViewState).
    useRepoViewStore.getState().update(repoPath, {
      file: { path, mode: 'blame', revisions: [{ sha: revision, path }] },
    })
  }
}

// ---------------------------------------------------------------------------
// The selected file
// ---------------------------------------------------------------------------

function FilePanel({ repoPath, path }: { repoPath: string; path: string }) {
  const [view, setView] = useRepoView(repoPath)
  const { revision, revisionLabel } = view.files
  const content = useFileContent(repoPath, revision, path)
  const draft = useDraft(repoPath, path)
  const status = useStatus(repoPath).data
  const entry = revision === null ? status?.files.find((f) => f.path === path) : undefined
  const editable = revision === null
  const text = content.data?.kind === 'text' ? content.data.text : null

  /** Remember an edit as a draft (or forget it, if the text is back to what's on disk). */
  const change = (next: string) => {
    if (text === null) return
    setDraft(repoPath, path, next === text ? null : { text: next, base: draft?.base ?? text })
  }
  const save = async () => {
    const current = draftText(repoPath, path)
    if (current === undefined) return
    const ok = await runAction(
      repoPath,
      async () => {
        await api.invoke('repo:writeWorkingFile', repoPath, path, current)
        return true
      },
      { refresh: 'working-tree', success: `Saved ${path.split('/').pop()}` },
    )
    if (ok) setDraft(repoPath, path, null)
  }

  // Ctrl/Cmd+S saves while there's an unsaved edit, wherever the focus is
  // in the window (the tree, the editor, a button).
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  const hasDraft = draft !== undefined
  useEffect(() => {
    if (!hasDraft) return
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasDraft])

  /** Open this file's changes in the Changes view. */
  const showChanges = () =>
    entry &&
    setView({
      view: 'changes',
      selectedFile: { kind: entry.unstaged ? 'unstaged' : 'staged', path },
    })

  let body: React.ReactNode
  if (content.error) body = <Message className="text-destructive">{content.error.message}</Message>
  else if (!content.data) body = <LoadingState label="Loading file…" />
  else if (content.data.kind === 'missing')
    body = (
      <Message>
        {revision ? `This file isn’t in ${revisionLabel}.` : 'This file was deleted from disk.'}
      </Message>
    )
  else if (content.data.kind === 'binary' || content.data.kind === 'too-large')
    body = (
      <Message>
        {content.data.kind === 'binary' ? 'Binary file' : 'This file is too large to show here'} (
        {formatBytes(content.data.size)}).
        {editable && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() =>
              void runAction(repoPath, () => api.invoke('repo:openFile', repoPath, path))
            }
          >
            <ExternalLink />
            Open in editor
          </Button>
        )}
      </Message>
    )
  else
    body = (
      <Suspense fallback={<LoadingState label="Loading editor…" />}>
        <FileEditor
          key={`${revision ?? 'working'}:${path}`}
          path={path}
          text={draft?.text ?? text!}
          editable={editable}
          onChange={change}
        />
      </Suspense>
    )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-3 text-sm">
        <FilePath path={path} />
        {revision !== null && (
          <span
            className="ml-2 shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground"
            title="Files at a commit can't be edited"
          >
            {revisionLabel} · read-only
          </span>
        )}
        {entry && <ChangeBadge change={(entry.unstaged ?? entry.staged)!} className="ml-2" />}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="sm" onClick={() => openBlame(repoPath, path, revision)}>
            <ScanText />
            Blame
          </Button>
          <Button variant="ghost" size="sm" onClick={() => openFileView(repoPath, path, 'history')}>
            <History />
            History
          </Button>
          {entry && (
            <Button variant="ghost" size="sm" onClick={showChanges} title="Show its changes">
              <FileDiff />
              Changes
            </Button>
          )}
          {editable && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Open in editor"
              title="Open in your editor"
              onClick={() =>
                void runAction(repoPath, () => api.invoke('repo:openFile', repoPath, path))
              }
            >
              <ExternalLink />
            </Button>
          )}
        </div>
      </div>
      {draft && (
        <div
          className="flex shrink-0 items-center gap-2 border-b bg-brand/10 px-3 py-1 text-xs"
          data-testid="unsaved-bar"
        >
          <span>
            Unsaved changes
            {text !== null && text !== draft.base && (
              <span className="text-destructive">
                {' '}
                · the file changed on disk since you started editing; saving replaces it
              </span>
            )}
          </span>
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            onClick={() => setDraft(repoPath, path, null)}
          >
            <Undo2 />
            Discard
          </Button>
          <Button size="xs" onClick={() => void save()} title="Save (Ctrl/Cmd+S)">
            <Save />
            Save
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  )
}

function Message({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-full flex-col items-center justify-center p-6 text-center text-sm text-muted-foreground',
        className,
      )}
    >
      {children}
    </div>
  )
}
