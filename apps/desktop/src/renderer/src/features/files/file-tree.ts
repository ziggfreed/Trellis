/**
 * The Files view's folder tree, built from a flat list of paths, plus the
 * rows on screen (which folders are open), the name filter, and the ranking
 * for "Go to file" (quick open).
 *
 * Pure, so it's unit-tested (file-tree.test.ts); files-view.tsx renders it.
 */

export interface TreeFolder {
  kind: 'folder'
  /** This folder's own name; "" for the root. */
  name: string
  /** Full path, e.g. "src/app"; "" for the root. */
  path: string
  children: TreeNode[]
  /** An ignored folder: shown greyed out, not opened (its files aren't listed). */
  ignored: boolean
}

export interface TreeFile {
  kind: 'file'
  name: string
  path: string
  ignored: boolean
}

export type TreeNode = TreeFolder | TreeFile

/** Natural order ignoring case: folders first, then files ("file2" before "file10"). */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
function sortChildren(folder: TreeFolder): void {
  folder.children.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1) || collator.compare(a.name, b.name),
  )
  for (const child of folder.children) if (child.kind === 'folder') sortChildren(child)
}

/**
 * Build the tree from file paths and ignored entries (ignored folders end
 * with "/", as `git ls-files --directory` gives them).
 */
export function buildFileTree(
  files: readonly string[],
  ignored: readonly string[] = [],
): TreeFolder {
  const root: TreeFolder = { kind: 'folder', name: '', path: '', children: [], ignored: false }
  const folders = new Map<string, TreeFolder>([['', root]])

  /** The folder at `path`, created (with its parents) if needed. */
  const folderAt = (path: string): TreeFolder => {
    const existing = folders.get(path)
    if (existing) return existing
    const slash = path.lastIndexOf('/')
    const parent = folderAt(slash === -1 ? '' : path.slice(0, slash))
    const folder: TreeFolder = {
      kind: 'folder',
      name: path.slice(slash + 1),
      path,
      children: [],
      ignored: false,
    }
    parent.children.push(folder)
    folders.set(path, folder)
    return folder
  }
  const parentOf = (path: string) =>
    folderAt(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

  for (const path of files) {
    parentOf(path).children.push({
      kind: 'file',
      name: path.split('/').pop()!,
      path,
      ignored: false,
    })
  }
  for (const entry of ignored) {
    const isFolder = entry.endsWith('/')
    const path = isFolder ? entry.slice(0, -1) : entry
    if (!path || folders.has(path)) continue
    const name = path.split('/').pop()!
    if (isFolder) {
      const folder: TreeFolder = { kind: 'folder', name, path, children: [], ignored: true }
      parentOf(path).children.push(folder)
      folders.set(path, folder)
    } else {
      parentOf(path).children.push({ kind: 'file', name, path, ignored: true })
    }
  }
  sortChildren(root)
  return root
}

export interface TreeRow {
  node: TreeNode
  /** Nesting depth (0 = at the top). */
  depth: number
  /** For folders: whether it's open. */
  open: boolean
}

/**
 * The rows on screen: the tree's nodes in order, going into folders that are
 * in `open` (or every folder, with `openAll`, used while filtering).
 */
export function visibleRows(
  root: TreeFolder,
  open: ReadonlySet<string>,
  openAll = false,
): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (folder: TreeFolder, depth: number) => {
    for (const node of folder.children) {
      const isOpen = node.kind === 'folder' && !node.ignored && (openAll || open.has(node.path))
      rows.push({ node, depth, open: isOpen })
      if (isOpen) walk(node as TreeFolder, depth + 1)
    }
  }
  walk(root, 0)
  return rows
}

/**
 * The tree with only the files whose path contains every word (ignoring
 * case), and the folders leading to them. Ignored entries are left out.
 */
export function filterTree(root: TreeFolder, words: readonly string[]): TreeFolder {
  if (words.length === 0) return root
  const keep = (folder: TreeFolder): TreeFolder | null => {
    const children: TreeNode[] = []
    for (const node of folder.children) {
      if (node.ignored) continue
      if (node.kind === 'folder') {
        const kept = keep(node)
        if (kept) children.push(kept)
      } else if (words.every((w) => node.path.toLowerCase().includes(w))) {
        children.push(node)
      }
    }
    return children.length > 0 || folder === root ? { ...folder, children } : null
  }
  return keep(root)!
}

/** The folders containing `path`, from the top: "a/b/c.ts" → ["a", "a/b"]. */
export function parentFolders(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** Folders containing any of `paths` (to mark folders with changes inside). */
export function foldersContaining(paths: Iterable<string>): Set<string> {
  const folders = new Set<string>()
  for (const path of paths) for (const folder of parentFolders(path)) folders.add(folder)
  return folders
}

/**
 * How well `path` matches `query` for "Go to file", or null if it doesn't:
 * the query's characters must appear in order (so "flvw" finds
 * "features/files/files-view.tsx"). Higher is better: matches in the file
 * name, at the start of a word, and in a row score more; shorter paths win
 * ties.
 */
export function matchScore(path: string, query: string): number | null {
  const text = path.toLowerCase()
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return 0
  const nameStart = text.lastIndexOf('/') + 1
  let score = 0
  let from = 0
  let previous = -2
  for (const char of q) {
    const i = text.indexOf(char, from)
    if (i === -1) return null
    score += 1
    if (i >= nameStart) score += 2 // in the file name
    if (i === previous + 1) score += 3 // straight after the previous match
    const before = text[i - 1]
    if (i === 0 || before === '/' || before === '-' || before === '_' || before === '.') score += 2
    previous = i
    from = i + 1
  }
  const name = text.slice(nameStart)
  // An exact name match beats everything.
  if (name === q) score += 50
  // Every letter found in the file name itself (not spread over folders):
  // "flvw" should find files-view.tsx before special-views.tsx.
  else if (isSubsequence(q, name)) score += 20
  return score - path.length / 1000
}

/** True if `query`'s characters all appear in `text`, in order. */
function isSubsequence(query: string, text: string): boolean {
  let from = 0
  for (const char of query) {
    const i = text.indexOf(char, from)
    if (i === -1) return false
    from = i + 1
  }
  return true
}

/** The best matches for "Go to file", best first. */
export function rankFiles(files: readonly string[], query: string, limit = 50): string[] {
  if (!query.trim()) return files.slice(0, limit)
  const scored: { path: string; score: number }[] = []
  for (const path of files) {
    const score = matchScore(path, query)
    if (score !== null) scored.push({ path, score })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => s.path)
}
