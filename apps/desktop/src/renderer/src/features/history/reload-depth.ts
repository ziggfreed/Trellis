/**
 * Keeps a history reload to the pages that cover what's on screen.
 *
 * WHY: the history list is one TanStack infinite query, a page (500
 * commits) at a time. When it's refreshed (after a commit, fetch, pull...),
 * TanStack Query fetches every page loaded so far again, one after another,
 * and shows nothing new until the last one is back. Someone who scrolled
 * ten pages down once waited for 5,000 commits to be re-read, re-sent and
 * re-laid out on every refresh, while looking at the top.
 *
 * How: during a reload, TanStack Query asks `getNextPageParam` before each
 * further page and stops when it answers undefined (see
 * infiniteQueryBehavior in @tanstack/query-core; reload-depth.test.ts
 * checks this against the real library). So when a reload starts (the
 * first page is requested again) we note how many pages are needed: those
 * covering the rows on screen and the selected commit, as the commit list
 * reports. `nextPageParam` then answers undefined once the reload has that
 * many. Older pages load again as the user scrolls, as they did at first.
 *
 * Telling the reload apart from other questions matters: the list also
 * asks `getNextPageParam` (as `hasNextPage`) about the data it shows,
 * which would stop scrolling from loading more if answered wrongly. The
 * reload's own calls are the only ones whose first page is the very object
 * the first-page fetch just returned.
 */

/** Pages a reload needs per log query, while one is running. */
const reloads = new Map<string, { firstPage: object; pages: number }>()
/** The deepest row the commit list needs (on screen or selected), per repository. */
const deepestRow = new Map<string, number>()

/** The commit list says which row is the deepest it needs, for `repoPath`. */
export function setDeepestRowNeeded(repoPath: string, row: number): void {
  deepestRow.set(repoPath, row)
}

/**
 * Call with each first page fetched (`pageParam` 0). `loadedPages` is how
 * many pages the query held before; a reload needing fewer is cut short.
 */
export function firstPageFetched(
  queryKey: string,
  repoPath: string,
  page: object,
  loadedPages: number,
  pageSize: number,
): void {
  const needed = Math.floor((deepestRow.get(repoPath) ?? 0) / pageSize) + 1
  if (loadedPages > needed) reloads.set(queryKey, { firstPage: page, pages: needed })
  else reloads.delete(queryKey)
}

/**
 * Whether `pages` is a reload in progress that already has the pages it
 * needs, in which case getNextPageParam should answer undefined.
 */
export function reloadHasEnough(queryKey: string, pages: readonly object[]): boolean {
  const reload = reloads.get(queryKey)
  if (!reload || pages[0] !== reload.firstPage || pages.length < reload.pages) return false
  reloads.delete(queryKey)
  return true
}
