/**
 * Shows the changes to one working-tree file as hunks, and lets you stage,
 * unstage or discard individual hunks or lines.
 *
 * - Each hunk header has buttons for the whole hunk.
 * - Click changed lines to select them (Shift+click selects a range), then
 *   use the buttons in the toolbar for just those lines.
 *
 * - The Unified / Side-by-side buttons (shared with the history's diff) show
 *   the hunks in one column or two (old left, new right; see split-rows.ts).
 *   Selecting lines and the hunk buttons work the same in both.
 *
 * Partial changes are applied by building a smaller patch in the UI
 * (buildPartialPatch from @trellis/git/patch) and applying it with git.
 *
 * The header's view switch also offers Edit (change a working-tree file in
 * place) and, for Markdown and JSON files, Rendered / Data views; those live
 * in file-alternate-view.tsx.
 *
 * With several files selected, combined-patch-view.tsx shows one of these per
 * file, `embedded` in a single scrolling list.
 */
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Minus, Plus, Undo2 } from 'lucide-react'
import {
  allLineIds,
  buildPartialPatch,
  hunkLineIds,
  lineId,
  type FilePatch,
} from '@trellis/git/patch'
import type { PatchLine } from '@shared/ipc'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { repoKeys } from '@/lib/query-client'
import { runAction } from '@/lib/run-action'
import { Button } from '@/components/ui/button'
import { FilePath } from '@/components/file-path'
import { confirmDialog } from '@/features/dialogs/dialog-store'
import { useStatus } from '@/features/repos/use-repo-data'
import { selectRange, toggleLine } from './line-selection'
import { ConflictEditor } from '@/features/conflicts/conflict-editor'
import { highlightLines, type Segment } from '@/features/diff/highlight-lines'
import { useLanguageParser } from '@/features/diff/load-language'
import { specialViews } from '@/features/diff/structured-diff'
import { ViewSwitch, type DiffMode } from '@/features/diff/view-switch'
import { FileAlternateView } from './file-alternate-view'
import { ImageDiffView, isImagePath } from '@/features/diff/image-diff'
import { DiffLayoutButtons } from '@/features/diff/layout-buttons'
import { useSettingsStore } from '@/features/settings/settings-store'
import { splitRows } from './split-rows'

/** Stop rendering lines after this many, to keep huge diffs responsive. */
const MAX_LINES = 5000

interface PatchViewProps {
  repoPath: string
  file: string
  /** 'staged' shows HEAD→index; 'unstaged' shows index→working tree. */
  area: 'staged' | 'unstaged'
  /**
   * One of several files in a scrolling list: as tall as its content, with a
   * header that sticks to the top, and only the hunk view (the others need a
   * panel of their own).
   */
  embedded?: boolean
}

export function PatchView({ repoPath, file, area, embedded = false }: PatchViewProps) {
  const status = useStatus(repoPath).data
  const entry = status?.files.find((f) => f.path === file)
  const untracked = area === 'unstaged' && entry?.unstaged === 'untracked'
  const conflicted = entry?.unstaged === 'conflicted'
  const patchArea = untracked ? 'untracked' : area
  // Only files on disk can be edited (not staged snapshots or deleted files).
  const editable = area === 'unstaged' && !conflicted && entry?.unstaged !== 'deleted'
  const modes: DiffMode[] = embedded
    ? ['diff']
    : ['diff', ...specialViews(file), ...(editable ? ['edit' as const] : [])]
  const [chosenMode, setChosenMode] = useState<DiffMode>('diff')
  const mode = modes.includes(chosenMode) ? chosenMode : 'diff'
  const [dirty, setDirty] = useState(false)
  const split = useSettingsStore((s) => s.settings.diffLayout) === 'split'
  const changeMode = async (next: DiffMode) => {
    if (dirty) {
      const ok = await confirmDialog({
        title: 'Discard your unsaved edits?',
        description: 'Switching views loses the edits you haven’t saved.',
        confirmLabel: 'Discard edits',
        destructive: true,
      })
      if (!ok) return
      setDirty(false)
    }
    setChosenMode(next)
  }

  const {
    data: patch,
    error,
    isPending,
  } = useQuery({
    queryKey: repoKeys.filePatch(repoPath, file, patchArea),
    queryFn: () => api.invoke('repo:getFilePatch', repoPath, file, patchArea),
    enabled: !conflicted,
  })

  // The selection belongs to one version of the patch; when the patch is
  // reloaded (after staging, or a file change) it starts empty again.
  const [selection, setSelection] = useState<{
    patch: FilePatch | null | undefined
    ids: Set<string>
    anchor: string | null
  }>({ patch: undefined, ids: new Set(), anchor: null })
  const selected = selection.patch === patch ? selection.ids : new Set<string>()
  const anchor = selection.patch === patch ? selection.anchor : null
  const ordered = useMemo(() => (patch ? allLineIds(patch) : []), [patch])

  // Syntax highlighting: highlight each hunk's old and new side separately
  // (each is valid-ish code on its own), then look lines up by position.
  const parser = useLanguageParser(file)
  // The result is looked up as highlighted[hunkIndex][lineIndex].
  const highlighted = useMemo(() => {
    if (!patch || !parser) return null
    return patch.hunks.map((hunk) => {
      const oldSide = highlightLines(
        hunk.lines
          .filter((l) => l.kind !== 'add')
          .map((l) => l.text)
          .join('\n'),
        parser,
      )
      const newSide = highlightLines(
        hunk.lines
          .filter((l) => l.kind !== 'delete')
          .map((l) => l.text)
          .join('\n'),
        parser,
      )
      // Positions of the next line on each side.
      let oldIndex = 0
      let newIndex = 0
      return hunk.lines.map((line): Segment[] | undefined => {
        if (line.kind === 'delete') return oldSide[oldIndex++]
        if (line.kind === 'add') return newSide[newIndex++]
        oldIndex++ // context lines are on both sides
        return newSide[newIndex++]
      })
    })
  }, [patch, parser])

  const header = (
    <div
      className={cn(
        'flex h-9 shrink-0 items-center gap-2 border-b px-3 text-sm',
        embedded && 'sticky top-0 z-20 bg-background',
      )}
    >
      <FilePath path={file} />
      <span className="text-xs text-muted-foreground">
        {area === 'staged' ? 'Staged' : untracked ? 'Untracked' : 'Unstaged'}
      </span>
      <div className="ml-auto flex items-center gap-2">
        {mode === 'diff' && !conflicted && !embedded && <DiffLayoutButtons />}
        <ViewSwitch
          modes={modes}
          mode={mode}
          diffLabel="Hunks"
          onChange={(next) => void changeMode(next)}
        />
      </div>
    </div>
  )

  if (mode !== 'diff') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {header}
        <div className="min-h-0 flex-1">
          <FileAlternateView
            repoPath={repoPath}
            file={file}
            area={area}
            mode={mode}
            onDirtyChange={setDirty}
          />
        </div>
      </div>
    )
  }

  if (conflicted) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {header}
        <div className="min-h-0 flex-1">
          <ConflictEditor repoPath={repoPath} file={file} />
        </div>
      </div>
    )
  }

  let body: React.ReactNode = null
  if (error) body = <Message className="text-destructive">{error.message}</Message>
  // In a list, hold some space while loading, so files further down don't
  // all come into view (and load) at once.
  else if (isPending) body = embedded ? <div className="h-40" /> : null
  else if (!patch) body = <Message>No changes.</Message>
  else if (patch.binary && isImagePath(file))
    body = (
      <div className={embedded ? 'h-96' : 'h-full'}>
        <ImageDiffView repoPath={repoPath} target={{ kind: area, path: file }} />
      </div>
    )
  else if (patch.binary) body = <Message>Binary file. Stage or discard it from the list.</Message>
  else {
    // Line-level unstage/discard of a whole new or deleted file can't be
    // expressed as a patch git will apply, so only whole-file actions then.
    const reversePartialOk = !patch.isNew && !patch.isDeleted
    const apply = async (ids: Iterable<string>, action: 'stage' | 'unstage' | 'discard') => {
      const text = buildPartialPatch(patch, new Set(ids), action !== 'stage')
      if (!text) return
      if (action === 'discard') {
        const ok = await confirmDialog({
          title: 'Discard the selected changes?',
          description: 'They will be removed from the file. This can’t be undone.',
          confirmLabel: 'Discard',
          destructive: true,
        })
        if (!ok) return
      }
      // Only the index and this file change, so refresh just the status and diffs.
      await runAction(repoPath, () => api.invoke('repo:applyPatch', repoPath, text, action), {
        refresh: 'working-tree',
      })
    }

    const actionsFor = (ids: string[]) =>
      area === 'staged' ? (
        reversePartialOk && (
          <SmallButton
            label="Unstage"
            icon={<Minus />}
            onClick={() => void apply(ids, 'unstage')}
          />
        )
      ) : (
        <>
          {!untracked && reversePartialOk && (
            <SmallButton
              label="Discard"
              icon={<Undo2 />}
              onClick={() => void apply(ids, 'discard')}
            />
          )}
          <SmallButton label="Stage" icon={<Plus />} onClick={() => void apply(ids, 'stage')} />
        </>
      )

    let rendered = 0
    body = (
      <div
        className={cn('font-mono text-xs select-text', !embedded && 'flex h-full min-h-0 flex-col')}
        data-testid="patch-view"
      >
        {selected.size > 0 && (
          // Outside the scrolling part below, so that in a list it can stick
          // under the file's header (h-9) as the whole list scrolls.
          <div
            className={cn(
              'flex shrink-0 items-center gap-2 border-b bg-accent px-3 py-1 font-sans',
              embedded && 'sticky top-9 z-10',
            )}
          >
            <span className="text-sm">
              {selected.size} {selected.size === 1 ? 'line' : 'lines'} selected
            </span>
            <div className="ml-auto flex gap-1">
              {actionsFor([...selected])}
              <SmallButton
                label="Clear"
                onClick={() => setSelection({ patch, ids: new Set(), anchor: null })}
              />
            </div>
          </div>
        )}
        <div className={embedded ? 'overflow-x-auto' : 'min-h-0 flex-1 overflow-auto'}>
          {patch.hunks.map((hunk, hunkIndex) => {
            if (rendered >= MAX_LINES) return null
            const lineProps = (index: number) => {
              const line = hunk.lines[index]!
              const id = lineId(hunkIndex, index)
              const selectable = line.kind !== 'context' && (area !== 'staged' || reversePartialOk)
              return {
                line,
                segments: highlighted?.[hunkIndex]?.[index],
                selected: selected.has(id),
                onClick: selectable
                  ? (event: React.MouseEvent) =>
                      setSelection({
                        patch,
                        ids:
                          event.shiftKey && anchor
                            ? selectRange(selected, ordered, anchor, id)
                            : toggleLine(selected, id),
                        anchor: id,
                      })
                  : undefined,
              }
            }
            return (
              <div key={hunkIndex} className="border-b">
                <div className="flex items-center gap-2 bg-muted px-3 py-0.5 text-muted-foreground">
                  <span className="truncate">
                    @@ -{hunk.oldStart},{hunk.oldCount} +{hunk.newStart},{hunk.newCount} @@{' '}
                    {hunk.context}
                  </span>
                  <div className="ml-auto flex gap-1 font-sans">
                    {actionsFor(hunkLineIds(patch, hunkIndex))}
                  </div>
                </div>
                {split
                  ? splitRows(hunk.lines).map((row, rowIndex) => {
                      if (rendered++ >= MAX_LINES) return null
                      return (
                        <div key={rowIndex} className="flex" data-testid="split-row">
                          <div className="flex w-1/2 min-w-0 flex-col border-r">
                            {row.left !== null ? (
                              <Line {...lineProps(row.left)} side="old" />
                            ) : (
                              <EmptySide />
                            )}
                          </div>
                          <div className="flex w-1/2 min-w-0 flex-col">
                            {row.right !== null ? (
                              <Line {...lineProps(row.right)} side="new" />
                            ) : (
                              <EmptySide />
                            )}
                          </div>
                        </div>
                      )
                    })
                  : hunk.lines.map((_, index) => {
                      if (rendered++ >= MAX_LINES) return null
                      return <Line key={index} {...lineProps(index)} />
                    })}
              </div>
            )
          })}
          {rendered > MAX_LINES && (
            <Message>
              This diff is too large to show completely. Stage or discard the whole file from the
              list.
            </Message>
          )}
        </div>
      </div>
    )
  }

  if (embedded) {
    return (
      <>
        {header}
        {body}
      </>
    )
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  )
}

function Line(props: {
  line: PatchLine
  /** Syntax-highlighted pieces of the line, if its language is known. */
  segments?: Segment[] | undefined
  selected: boolean
  onClick?: ((event: React.MouseEvent) => void) | undefined
  /**
   * In the side-by-side view, which column this is: only that side's line
   * number is shown, and long lines wrap (each column is half the width).
   */
  side?: 'old' | 'new'
}) {
  const { line } = props
  const sign = line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : ' '
  return (
    <div
      role={props.onClick ? 'checkbox' : undefined}
      aria-checked={props.onClick ? props.selected : undefined}
      onClick={props.onClick}
      data-line-kind={line.kind}
      className={cn(
        'flex leading-5',
        props.side ? 'flex-1' : 'min-w-max',
        line.kind === 'add' && 'bg-[var(--diff-insert)]',
        line.kind === 'delete' && 'bg-[var(--diff-delete)]',
        props.selected && line.kind === 'add' && 'bg-[var(--diff-insert-strong)]',
        props.selected && line.kind === 'delete' && 'bg-[var(--diff-delete-strong)]',
        props.onClick && 'cursor-pointer',
      )}
    >
      <span className={cn('w-1 shrink-0', props.selected && 'bg-ring')} />
      {props.side !== 'new' && (
        <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none">
          {line.oldLine ?? ''}
        </span>
      )}
      {props.side !== 'old' && (
        <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none">
          {line.newLine ?? ''}
        </span>
      )}
      <span className="w-4 shrink-0 text-center select-none">{sign}</span>
      <span
        className={cn(
          'pr-4',
          props.side ? 'min-w-0 break-all whitespace-pre-wrap' : 'whitespace-pre',
        )}
      >
        {props.segments?.length
          ? props.segments.map((segment, i) =>
              segment.className ? (
                <span key={i} className={segment.className}>
                  {segment.text}
                </span>
              ) : (
                segment.text
              ),
            )
          : line.text || ' '}
      </span>
    </div>
  )
}

/** The blank half of a side-by-side row (a line only on the other side). */
function EmptySide() {
  return <div className="min-h-5 flex-1 bg-muted/40" />
}

function SmallButton(props: { label: string; icon?: React.ReactNode; onClick: () => void }) {
  return (
    <Button variant="outline" size="xs" onClick={props.onClick} className="h-6">
      {props.icon}
      {props.label}
    </Button>
  )
}

function Message({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground',
        className,
      )}
    >
      {children}
    </div>
  )
}
