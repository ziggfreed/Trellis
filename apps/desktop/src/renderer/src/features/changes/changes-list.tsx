/**
 * The changed files in the working tree, split in two lists, one above the
 * other: Staged (what the next commit will contain) on top, and Unstaged
 * below (with any merge conflicts first). The divider between them can be
 * dragged, and its position is remembered.
 *
 * - Click a file to see its diff (and stage single hunks or lines there).
 * - Ctrl/Cmd+click and Shift+click select several files (file-selection.ts);
 *   the diff panel then shows all their changes (changes-diff.tsx).
 * - ↑/↓ move through the files (showing each diff), Shift+↑/↓ extend the
 *   selection, Home/End jump to the ends; ↓ from the last staged file goes
 *   on into Unstaged, and ↑ from the first unstaged file back up.
 * - Each list's header has buttons for the whole list, or for the selected
 *   files when several are selected: stage/unstage, stash, discard.
 * - Hover a file for buttons; double-click it to move it to the other list.
 *   Both act on all the selected files if the file is one of them.
 * - Drag files (one, or the selection) from one list to the other.
 * - The swap button on the Staged header exchanges the two lists (swap.ts).
 * - Right-click a file for the same actions plus blame, history, ignore...
 * - Only the rows on screen are rendered (virtualized, like the history
 *   list). Each row carries a context menu and tooltips, and every click
 *   re-rendered all of them: with a few hundred changed files, selecting
 *   one took a noticeable moment, and thousands (often a build folder
 *   missing from .gitignore) made every refresh slow.
 */
import { LoadingState } from '@/components/loading-state'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Archive, ArrowUpDown, Check, ExternalLink, Minus, Plus, Undo2 } from 'lucide-react'
import type { DiffTarget } from '@shared/ipc'
import { cn } from '@/lib/utils'
import { api } from '@/lib/api'
import { runAction } from '@/lib/run-action'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { ChangeBadge } from '@/components/change-badge'
import { FilePath } from '@/components/file-path'
import { useStatus } from '@/features/repos/use-repo-data'
import { useRepoView } from '@/features/repo-view/repo-view-store'
import { usePanelLayout } from '@/features/layout/panel-layout'
import { FileMenu } from '@/features/repo-actions/menus'
import { groupChanges, type ChangeEntry } from './group-changes'
import {
  discardEntries,
  discardStagedEntries,
  stageEntries,
  stashEntries,
  swapStagedAndUnstaged,
  unstageEntries,
} from './change-actions'
import { planSwap, swapChangesSomething } from './swap'
import {
  NO_SELECTION,
  clickSelection,
  focusAfterClick,
  selectedIn,
  type FileSelection,
  type ListArea,
  keySelection,
  type KeyStep,
} from './file-selection'

/** The diff to show for a change entry. */
export function targetFor(entry: ChangeEntry): DiffTarget {
  return entry.area === 'staged'
    ? { kind: 'staged', path: entry.path, ...(entry.origPath ? { oldPath: entry.origPath } : {}) }
    : { kind: 'unstaged', path: entry.path }
}

/**
 * Drag data types, one per source list. The type (unlike the data) can be
 * read while dragging, so a list can tell whether files come from the other
 * list and only then accept the drop.
 */
const DRAG_TYPE: Record<ListArea, string> = {
  staged: 'application/x-trellis-staged-files',
  unstaged: 'application/x-trellis-unstaged-files',
}
const other = (area: ListArea): ListArea => (area === 'staged' ? 'unstaged' : 'staged')

/** Height of a file row in pixels (the virtualized lists position rows by it). */
const ROW_HEIGHT = 28

/** Scrolls a list so the file at an index is rendered and on screen. */
type Reveal = (index: number) => void

export function ChangesList({
  repoPath,
  selection,
  setSelection,
}: {
  repoPath: string
  /** The selected files; kept by the parent, since the diff panel shows them too. */
  selection: FileSelection
  setSelection: (selection: FileSelection) => void
}) {
  const { data, error } = useStatus(repoPath)
  const [view, setView] = useRepoView(repoPath)
  /** Each list's way to bring a row on screen, for arrow-key moves (set by the lists). */
  const reveal = useRef<Partial<Record<ListArea, Reveal>>>({})
  const layout = usePanelLayout('changes-files-layout', ['staged', 'unstaged'])

  if (error) return <p className="p-4 text-sm text-destructive">{error.message}</p>
  if (!data) return <LoadingState label="Loading changes…" />

  const groups = groupChanges(data.files)
  const focused = view.selectedFile
  const isFocused = (entry: ChangeEntry) =>
    focused?.kind !== 'commit' &&
    focused?.path === entry.path &&
    focused.kind === (entry.area === 'staged' ? 'staged' : 'unstaged')

  const common = {
    repoPath,
    selection,
    setSelection,
    isFocused,
    onFocus: (entry: ChangeEntry) => setView({ selectedFile: targetFor(entry) }),
    reveal,
  }

  /** The files of each list, top to bottom (Staged is above Unstaged). */
  const lists: Record<ListArea, ChangeEntry[]> = {
    staged: groups.staged,
    unstaged: groups.unstaged,
  }
  const STEPS: Record<string, KeyStep> = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' }

  /** Arrow keys on a file: move to the next/previous one (see keySelection). */
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[event.key]
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-change-row]')
    if (step === undefined || !row) return
    const area = row.dataset.changeRow as ListArea
    const paths = (a: ListArea) => lists[a].map((e) => e.path)
    let targetArea = area
    let target = keySelection(
      selection,
      area,
      paths(area),
      row.dataset.path ?? null,
      step,
      event.shiftKey,
    )
    // Off the end of a list: carry on into the other one (not while
    // extending a selection, which stays within one list).
    const crossing = (area === 'staged' && step === 1) || (area === 'unstaged' && step === -1)
    if (!target && crossing && !event.shiftKey) {
      targetArea = other(area)
      target = keySelection(NO_SELECTION, targetArea, paths(targetArea), null, step, false)
    }
    event.preventDefault()
    if (!target) return
    setSelection(target.selection)
    const index = lists[targetArea].findIndex((e) => e.path === target.path)
    const entry = lists[targetArea][index]
    if (entry) setView({ selectedFile: targetFor(entry) })
    const container = event.currentTarget
    const selector = `[data-change-row="${targetArea}"][data-path="${CSS.escape(target.path)}"]`
    // The row may be off screen, and so not rendered (the lists are
    // virtualized): scroll to it, then focus it once it's there, which can
    // take a frame or two.
    reveal.current[targetArea]?.(index)
    const focusTarget = (framesLeft: number) => {
      const row = container.querySelector<HTMLElement>(selector)
      if (row) row.focus()
      else if (framesLeft > 0) requestAnimationFrame(() => focusTarget(framesLeft - 1))
    }
    focusTarget(5)
  }

  return (
    <div className="h-full" data-testid="changes-list" onKeyDown={onKeyDown}>
      <ResizablePanelGroup orientation="vertical" {...layout}>
        <ResizablePanel id="staged" defaultSize="40%" minSize="15%">
          <FileListPane
            {...common}
            area="staged"
            entries={groups.staged}
            otherEntries={groups.unstaged}
          />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="unstaged" minSize="15%">
          <FileListPane
            {...common}
            area="unstaged"
            entries={groups.unstaged}
            otherEntries={groups.staged}
            conflicts={groups.conflicted}
          />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}

interface PaneProps {
  repoPath: string
  area: ListArea
  entries: ChangeEntry[]
  /** The other list's files (where dropped files come from). */
  otherEntries: ChangeEntry[]
  /** Conflicted files, shown at the top of the Unstaged list. */
  conflicts?: ChangeEntry[]
  selection: FileSelection
  setSelection: (selection: FileSelection) => void
  isFocused: (entry: ChangeEntry) => boolean
  onFocus: (entry: ChangeEntry) => void
  /** Where each list registers its Reveal function. */
  reveal: RefObject<Partial<Record<ListArea, Reveal>>>
}

/** One of the two lists: header with buttons, then its files. */
function FileListPane(props: PaneProps) {
  const { repoPath, area, entries, selection } = props
  const [dropping, setDropping] = useState(false)
  const ordered = entries.map((e) => e.path)
  const selected = selectedIn(selection, area, ordered)
  // Sets, not arrays: with thousands of files, checking each row against a
  // list made rendering and select-all actions take seconds.
  const selectedSet = new Set(selected)
  const entriesFor = (paths: string[]) => {
    const wanted = new Set(paths)
    return entries.filter((e) => wanted.has(e.path))
  }
  const scrollRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  // This rule warns that the React Compiler can't optimise this hook. We don't
  // use the React Compiler, so it's safe to ignore.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 15,
    // Conflicts are listed above the files, in the same scroll area.
    scrollMargin: listRef.current?.offsetTop ?? 0,
  })
  useEffect(() => {
    const reveals = props.reveal.current
    reveals[area] = (index) => virtualizer.scrollToIndex(index)
    return () => {
      delete reveals[area]
    }
  }, [props.reveal, area, virtualizer])
  const staged = area === 'staged'
  const title = staged ? 'Staged' : 'Unstaged'

  // Move files to the other list (staging or unstaging them). A moved
  // selection stays selected there, so it can be moved straight back; after
  // a whole-list move nothing is selected, so the "all" buttons stay.
  const move = async (paths: string[], keepSelected: boolean) => {
    const moving = entriesFor(paths)
    if (!moving.length) return
    // Before git runs, not after: the lists update straight away too, and the
    // diff panel would otherwise drop to a single file until git finished.
    props.setSelection(
      keepSelected
        ? { area: other(area), paths: new Set(paths), anchor: paths[0] ?? null }
        : NO_SELECTION,
    )
    await (staged ? unstageEntries : stageEntries)(repoPath, moving)
  }
  const stash = (paths: string[]) => void stashEntries(repoPath, entriesFor(paths))
  const discard = (paths: string[]) =>
    void (staged ? discardStagedEntries : discardEntries)(repoPath, entriesFor(paths))

  // Header buttons act on the selection when several files are selected,
  // otherwise on the whole list.
  const multi = selected.length > 1
  const targets = multi ? selected : ordered
  const suffix = multi ? 'selected' : 'all'
  const labels = {
    move: staged ? `Unstage ${suffix}` : `Stage ${suffix}`,
    stash: multi ? 'Stash selected' : staged ? 'Stash staged files' : 'Stash unstaged files',
    // The Staged discard has its own name so "Discard all" stays unique.
    discard: multi ? 'Discard selected' : staged ? 'Discard staged changes' : 'Discard all',
  }

  // Only offered when it would move something (see swap.ts).
  const canSwap = staged && swapChangesSomething(planSwap(entries, props.otherEntries))

  /** Nothing to list: show a hint instead. */
  const empty = entries.length === 0 && !props.conflicts?.length

  const onDrop = (event: React.DragEvent) => {
    setDropping(false)
    const raw = event.dataTransfer.getData(DRAG_TYPE[other(area)])
    if (!raw) return
    event.preventDefault()
    const paths = JSON.parse(raw) as string[]
    const wanted = new Set(paths)
    const dropped = props.otherEntries.filter((e) => wanted.has(e.path))
    if (!dropped.length) return
    // The files come from the other list: stage or unstage them, and keep
    // them selected here.
    props.setSelection({ area, paths: new Set(paths), anchor: paths[0] ?? null })
    void (staged ? stageEntries : unstageEntries)(repoPath, dropped)
  }

  return (
    <section
      aria-label={title}
      className={cn(
        'flex h-full min-h-0 flex-col',
        dropping && 'bg-brand/10 ring-2 ring-brand ring-inset',
      )}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE[other(area)])) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropping(true)
      }}
      onDragLeave={(event) => {
        // Ignore leaving one child for another inside the list.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={onDrop}
    >
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-3">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title} ({entries.length})
        </h3>
        {multi && (
          <span className="ml-1 text-xs text-muted-foreground" data-testid="selection-count">
            · {selected.length} selected
          </span>
        )}
        <div className="ml-auto flex">
          {staged && (
            // Swapping involves both lists; it lives on the Staged header,
            // between the two.
            <RowButton
              label="Swap staged and unstaged"
              disabled={!canSwap}
              onClick={() => {
                props.setSelection(NO_SELECTION)
                void swapStagedAndUnstaged(repoPath, entries, props.otherEntries)
              }}
            >
              <ArrowUpDown />
            </RowButton>
          )}
          <RowButton label={labels.stash} disabled={!targets.length} onClick={() => stash(targets)}>
            <Archive />
          </RowButton>
          <RowButton
            label={labels.discard}
            disabled={!targets.length}
            onClick={() => discard(targets)}
          >
            <Undo2 />
          </RowButton>
          <RowButton
            label={labels.move}
            disabled={!targets.length}
            onClick={() => void move(targets, multi)}
          >
            {staged ? <Minus /> : <Plus />}
          </RowButton>
        </div>
      </div>

      <div
        ref={scrollRef}
        // relative: the file list's offsetTop (the virtualizer's
        // scrollMargin) is then measured from the top of this scroll area.
        className="relative min-h-0 flex-1 overflow-y-auto py-1"
        // When the list is empty its only content is a hint, which can be
        // taller than a short pane. Nothing inside is focusable then, so make
        // the scroll area itself focusable, letting keyboard users scroll it.
        tabIndex={empty ? 0 : undefined}
      >
        {props.conflicts && props.conflicts.length > 0 && (
          <ConflictsSection {...props} conflicts={props.conflicts} />
        )}
        {empty ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {staged
              ? 'Nothing staged yet. Stage files below (or drag them here) to choose what goes in the next commit.'
              : props.otherEntries.length
                ? 'No unstaged changes.'
                : 'No changes. Your working tree is clean.'}
          </p>
        ) : (
          <ul ref={listRef} className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const entry = entries[item.index]!
              // The same as filesForRow (file-selection.ts), without
              // re-filtering the whole list for every row.
              const files = selectedSet.has(entry.path) ? selected : [entry.path]
              const keep = files.length > 1
              const count = files.length > 1 ? `${files.length} files` : ''
              return (
                <Row
                  key={entry.path}
                  repoPath={repoPath}
                  entry={entry}
                  navArea={area}
                  position={{
                    top: item.start - virtualizer.options.scrollMargin,
                    index: item.index,
                    count: entries.length,
                  }}
                  selected={selection.area === area && selection.paths.has(entry.path)}
                  focused={props.isFocused(entry)}
                  onClick={(event) => {
                    const next = clickSelection(selection, area, entry.path, ordered, {
                      toggle: event.ctrlKey || event.metaKey,
                      range: event.shiftKey,
                    })
                    props.setSelection(next)
                    const focus = focusAfterClick(next, entry.path, ordered)
                    props.onFocus(entries.find((e) => e.path === focus) ?? entry)
                  }}
                  onDoubleClick={() => void move(files, keep)}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE[area], JSON.stringify(files))
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  menuItems={
                    <>
                      <ContextMenuItem onSelect={() => void move(files, keep)}>
                        {staged ? 'Unstage' : 'Stage'} {count}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => stash(files)}>
                        Stash {count}…
                      </ContextMenuItem>
                      <ContextMenuItem variant="destructive" onSelect={() => discard(files)}>
                        {staged ? 'Discard all changes' : 'Discard changes'}
                        {count && ` to ${count}`}…
                      </ContextMenuItem>
                    </>
                  }
                >
                  {staged ? (
                    <RowButton label="Unstage" onClick={() => void move(files, keep)}>
                      <Minus />
                    </RowButton>
                  ) : (
                    <>
                      <RowButton label="Discard changes" onClick={() => discard(files)}>
                        <Undo2 />
                      </RowButton>
                      <RowButton label="Stage" onClick={() => void move(files, keep)}>
                        <Plus />
                      </RowButton>
                    </>
                  )}
                </Row>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

/** Merge conflicts, listed first in the Unstaged list until they're resolved. */
function ConflictsSection(props: PaneProps & { conflicts: ChangeEntry[] }) {
  const { repoPath } = props
  return (
    <section aria-label="Conflicts" className="mb-2">
      <h4 className="px-3 py-1 text-xs font-medium text-change-conflicted">
        Conflicts ({props.conflicts.length})
      </h4>
      <ul>
        {props.conflicts.map((entry) => (
          <Row
            key={entry.path}
            repoPath={repoPath}
            entry={entry}
            selected={false}
            focused={props.isFocused(entry)}
            onClick={() => {
              // Conflicts can't be part of a selection; drop it so the diff
              // panel shows this file rather than the selected ones.
              props.setSelection(NO_SELECTION)
              props.onFocus(entry)
            }}
          >
            <RowButton
              label="Open file"
              onClick={() =>
                void runAction(repoPath, () => api.invoke('repo:openFile', repoPath, entry.path))
              }
            >
              <ExternalLink />
            </RowButton>
            <RowButton
              label="Mark as resolved"
              onClick={() =>
                void runAction(repoPath, () => api.invoke('repo:stage', repoPath, [entry.path]))
              }
            >
              <Check />
            </RowButton>
          </Row>
        ))}
      </ul>
    </section>
  )
}

function Row(props: {
  repoPath: string
  entry: ChangeEntry
  /** The list this row is in, for arrow-key moves (not set for conflicts). */
  navArea?: ListArea
  /** Where a virtualized row goes, and its place in the list for screen readers. */
  position?: { top: number; index: number; count: number }
  /** Part of the multi-selection. */
  selected: boolean
  /** The file whose diff is shown. */
  focused: boolean
  onClick: (event: React.MouseEvent) => void
  onDoubleClick?: () => void
  onDragStart?: (event: React.DragEvent) => void
  menuItems?: React.ReactNode
  children: React.ReactNode
}) {
  const highlighted = props.selected || props.focused
  return (
    <li
      draggable={props.onDragStart !== undefined}
      onDragStart={props.onDragStart}
      data-selected={props.selected || undefined}
      className={cn(
        'group/row flex items-center gap-2 pr-1 pl-3 text-sm',
        highlighted ? 'bg-accent' : 'hover:bg-accent/50',
        props.position && 'absolute inset-x-0 top-0',
      )}
      style={
        props.position
          ? { height: ROW_HEIGHT, transform: `translateY(${props.position.top}px)` }
          : undefined
      }
      // Only the rows on screen exist, so say where this one is in the whole list.
      aria-posinset={props.position ? props.position.index + 1 : undefined}
      aria-setsize={props.position?.count}
    >
      <FileMenu repo={props.repoPath} path={props.entry.path} extraItems={props.menuItems}>
        <button
          type="button"
          aria-pressed={props.onDragStart ? props.selected : undefined}
          data-change-row={props.navArea}
          data-path={props.entry.path}
          onClick={props.onClick}
          onDoubleClick={props.onDoubleClick}
          // Stop Shift+click from selecting text across rows.
          onMouseDown={(event) => event.shiftKey && event.preventDefault()}
          className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
        >
          <ChangeBadge change={props.entry.change} />
          <FilePath path={props.entry.path} oldPath={props.entry.origPath} className="flex-1" />
        </button>
      </FileMenu>
      <div
        className={cn(
          'flex shrink-0 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100',
          highlighted && 'opacity-100',
        )}
      >
        {props.children}
      </div>
    </li>
  )
}

function RowButton(props: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={props.label}
          disabled={props.disabled}
          onClick={props.onClick}
        >
          {props.children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  )
}
