/**
 * Selecting several files in the Changes view (pure, so it's easy to test).
 *
 * - Click: select just that file.
 * - Ctrl/Cmd+click: add or remove a file.
 * - Shift+click: select everything between the last clicked file and this one.
 * - ↑/↓ (and Home/End): move to the previous/next file; with Shift, extend
 *   the selection the same way Shift+click does (see `keySelection`).
 *
 * A selection belongs to one list (Staged or Unstaged); clicking in the other
 * list starts a new one. The selected files are what the list's buttons,
 * right-click menu and drag and drop act on, and what the diff panel shows
 * (see `filesToShow`).
 */

export type ListArea = 'staged' | 'unstaged'

export interface FileSelection {
  area: ListArea | null
  paths: ReadonlySet<string>
  /** The last file clicked without Shift: one end of a Shift+click range. */
  anchor: string | null
}

export const NO_SELECTION: FileSelection = { area: null, paths: new Set(), anchor: null }

/**
 * The selection after clicking `path` in `area`, whose files are `ordered`
 * (top to bottom).
 */
export function clickSelection(
  current: FileSelection,
  area: ListArea,
  path: string,
  ordered: string[],
  modifiers: { toggle: boolean; range: boolean },
): FileSelection {
  const sameList = current.area === area
  if (modifiers.range && sameList && current.anchor && ordered.includes(current.anchor)) {
    const from = ordered.indexOf(current.anchor)
    const to = ordered.indexOf(path)
    const [start, end] = from < to ? [from, to] : [to, from]
    return { area, paths: new Set(ordered.slice(start, end + 1)), anchor: current.anchor }
  }
  if (modifiers.toggle && sameList) {
    const paths = new Set(current.paths)
    if (paths.has(path)) paths.delete(path)
    else paths.add(path)
    return { area, paths, anchor: path }
  }
  return { area, paths: new Set([path]), anchor: path }
}

/** The selected files of `area` that are still in the list, in list order. */
export function selectedIn(selection: FileSelection, area: ListArea, ordered: string[]): string[] {
  if (selection.area !== area) return []
  return ordered.filter((path) => selection.paths.has(path))
}

/**
 * The file that becomes the current one (its diff shown when it's the only
 * one) after clicking `path`. That's the clicked file, unless Ctrl/Cmd+click
 * just removed it from the selection: then it's the last file still selected.
 */
export function focusAfterClick(selection: FileSelection, path: string, ordered: string[]): string {
  if (selection.paths.has(path)) return path
  return ordered.findLast((p) => selection.paths.has(p)) ?? path
}

/**
 * The files whose changes the diff panel shows because several are selected,
 * in list order. Null when it should show just the current file instead.
 *
 * One path is returned when files have left the list since they were
 * selected (staged hunk by hunk, say) and only one of them remains.
 */
export function filesToShow(
  selection: FileSelection,
  lists: Record<ListArea, string[]>,
): { area: ListArea; paths: string[] } | null {
  if (!selection.area || selection.paths.size < 2) return null
  const paths = selectedIn(selection, selection.area, lists[selection.area])
  return paths.length ? { area: selection.area, paths } : null
}

/**
 * The files to act on when a row's button is used or the row is dragged: the
 * whole selection if the row is part of it, otherwise just that row.
 */
export function filesForRow(
  selection: FileSelection,
  area: ListArea,
  path: string,
  ordered: string[],
): string[] {
  const selected = selectedIn(selection, area, ordered)
  return selected.includes(path) ? selected : [path]
}

/** Where an arrow key moves: one file up or down, or to the first or last. */
export type KeyStep = 1 | -1 | 'first' | 'last'

/**
 * The selection after a key press in `area` (files `ordered`), moving from
 * the file `from` (the one with focus, or null). Without `extend` the new
 * file is selected on its own; with it (Shift), everything from the anchor
 * to the new file is. Returns null when the move would leave the list (the
 * caller then carries on into the other list).
 */
export function keySelection(
  current: FileSelection,
  area: ListArea,
  ordered: string[],
  from: string | null,
  step: KeyStep,
  extend: boolean,
): { selection: FileSelection; path: string } | null {
  if (ordered.length === 0) return null
  const index = from === null ? -1 : ordered.indexOf(from)
  const target =
    step === 'first'
      ? 0
      : step === 'last'
        ? ordered.length - 1
        : index === -1
          ? step === 1
            ? 0
            : ordered.length - 1
          : index + step
  if (target < 0 || target >= ordered.length) return null
  const path = ordered[target]!
  if (extend) {
    // The range starts at the anchor (or the file we're moving from).
    const anchor =
      current.area === area && current.anchor && ordered.includes(current.anchor)
        ? current.anchor
        : (from ?? path)
    const a = ordered.indexOf(anchor)
    const [start, end] = a < target ? [a, target] : [target, a]
    return { selection: { area, paths: new Set(ordered.slice(start, end + 1)), anchor }, path }
  }
  return { selection: { area, paths: new Set([path]), anchor: path }, path }
}
