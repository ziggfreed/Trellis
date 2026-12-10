/**
 * Runs a real TanStack infinite query, set up like useLog, to check that a
 * reload stops at the pages needed and that scrolling can still load more.
 * If a TanStack Query upgrade changes how reloads ask for pages, this fails.
 */
import { InfiniteQueryObserver, QueryClient, type InfiniteData } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { firstPageFetched, reloadHasEnough, setDeepestRowNeeded } from './reload-depth'

const PAGE = 10
interface Page {
  skip: number
  hasMore: boolean
  version: number
}

function setup(repoPath: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const queryKey = ['repo', repoPath, 'log']
  const keyText = JSON.stringify(queryKey)
  const fetched: number[] = []
  let version = 1
  const observer = new InfiniteQueryObserver<
    Page,
    Error,
    InfiniteData<Page, number>,
    string[],
    number
  >(client, {
    queryKey,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      fetched.push(pageParam)
      // A long history: 100 pages. `version` changes on each reload, as new commits would.
      const page = { skip: pageParam, hasMore: pageParam < 100 * PAGE, version }
      if (pageParam === 0) {
        const loaded = client.getQueryData<InfiniteData<Page, number>>(queryKey)?.pages.length ?? 0
        firstPageFetched(keyText, repoPath, page, loaded, PAGE)
      }
      return page
    },
    getNextPageParam: (lastPage, pages) =>
      lastPage.hasMore && !reloadHasEnough(keyText, pages) ? pages.length * PAGE : undefined,
  })
  const unsubscribe = observer.subscribe(() => {})
  return {
    observer,
    fetched,
    newCommits: () => version++,
    reload: () => client.invalidateQueries({ queryKey }),
    pages: () => observer.getCurrentResult().data?.pages ?? [],
    cleanup: () => {
      unsubscribe()
      client.clear()
    },
  }
}

describe('reloading history', () => {
  it('fetches only the pages covering the rows needed, and can still scroll for more', async () => {
    const q = setup('/repo-a')
    await q.observer.refetch()
    for (let i = 0; i < 5; i++) await q.observer.fetchNextPage()
    expect(q.pages()).toHaveLength(6)

    // Looking at the top: a reload fetches one page, not six.
    setDeepestRowNeeded('/repo-a', 3)
    q.newCommits()
    q.fetched.length = 0
    await q.reload()
    expect(q.fetched).toEqual([0])
    expect(q.pages()).toHaveLength(1)
    expect(q.pages()[0]?.version).toBe(2)

    // Scrolling down still loads the next pages.
    expect(q.observer.getCurrentResult().hasNextPage).toBe(true)
    await q.observer.fetchNextPage()
    expect(q.pages()).toHaveLength(2)
    q.cleanup()
  })

  it('keeps the pages down to the deepest row needed', async () => {
    const q = setup('/repo-b')
    await q.observer.refetch()
    for (let i = 0; i < 7; i++) await q.observer.fetchNextPage()
    setDeepestRowNeeded('/repo-b', 3 * PAGE + 4) // a row on the fourth page
    q.newCommits()
    q.fetched.length = 0
    await q.reload()
    expect(q.fetched).toEqual([0, PAGE, 2 * PAGE, 3 * PAGE])
    expect(q.pages()).toHaveLength(4)
    q.cleanup()
  })

  it('reloads everything loaded when all of it is needed', async () => {
    const q = setup('/repo-c')
    await q.observer.refetch()
    await q.observer.fetchNextPage()
    setDeepestRowNeeded('/repo-c', 2 * PAGE - 1)
    q.fetched.length = 0
    await q.reload()
    expect(q.fetched).toEqual([0, PAGE])
    q.cleanup()
  })
})
