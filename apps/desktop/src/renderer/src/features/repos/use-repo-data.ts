/**
 * React hooks that load repository data from the main process.
 * Each hook wraps one IPC call in a TanStack Query, so data is cached per
 * repository and refreshed automatically when files change.
 */
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { CommitFilter, DiffTarget, LogOrder, LogScope } from '@shared/ipc'
import { api } from '@/lib/api'
import { queryClient, repoKeys } from '@/lib/query-client'
import { firstPageFetched, reloadHasEnough } from '@/features/history/reload-depth'
import { writesSettled } from '@/lib/pending-writes'

/** How many commits to load at a time in the history list. */
export const LOG_PAGE_SIZE = 500

export function useStatus(path: string) {
  return useQuery({
    queryKey: repoKeys.status(path),
    // Wait for a stage/unstage/discard still running, so the answer can't
    // undo the lists' instant update (see lib/pending-writes.ts).
    queryFn: async () => {
      await writesSettled(path)
      return api.invoke('repo:getStatus', path)
    },
  })
}

export function useRefs(path: string) {
  return useQuery({
    queryKey: repoKeys.refs(path),
    queryFn: () => api.invoke('repo:getRefs', path),
  })
}

export function useRemotes(path: string) {
  return useQuery({
    queryKey: repoKeys.remotes(path),
    queryFn: () => api.invoke('repo:getRemotes', path),
  })
}

export function useStashes(path: string) {
  return useQuery({
    queryKey: repoKeys.stashes(path),
    queryFn: () => api.invoke('repo:getStashes', path),
  })
}

/**
 * Commit history, loaded one page at a time as the user scrolls. A reload
 * (after a refresh) only fetches the pages covering what's on screen; see
 * features/history/reload-depth.ts.
 */
export function useLog(path: string, scope: LogScope, order: LogOrder = 'topo') {
  const queryKey = [...repoKeys.log(path), scope, order]
  const keyText = JSON.stringify(queryKey)
  return useInfiniteQuery({
    queryKey,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const page = await api.invoke('repo:getLog', path, {
        skip: pageParam,
        limit: LOG_PAGE_SIZE,
        scope,
        order,
      })
      if (pageParam === 0) {
        const loaded = queryClient.getQueryData<{ pages: unknown[] }>(queryKey)?.pages.length ?? 0
        firstPageFetched(keyText, path, page, loaded, LOG_PAGE_SIZE)
      }
      return page
    },
    getNextPageParam: (lastPage, pages) =>
      lastPage.hasMore && !reloadHasEnough(keyText, pages)
        ? pages.length * LOG_PAGE_SIZE
        : undefined,
  })
}

export function useCommitDetails(path: string, sha: string | null) {
  return useQuery({
    queryKey: repoKeys.commit(path, sha ?? ''),
    queryFn: () => api.invoke('repo:getCommit', path, sha!),
    enabled: sha !== null,
    // A commit never changes, so keep showing the previous one while the next loads.
    placeholderData: keepPreviousData,
  })
}

export function useFileDiff(path: string, target: DiffTarget | null) {
  return useQuery({
    queryKey: repoKeys.fileDiff(path, target),
    queryFn: () => api.invoke('repo:getFileDiff', path, target!),
    enabled: target !== null,
  })
}

/** Hashes of commits matching a search/filter, newest first (disabled when `filter` is null). */
export function useCommitSearch(
  path: string,
  filter: CommitFilter | null,
  scope: LogScope,
  order: LogOrder = 'topo',
) {
  return useQuery({
    queryKey: [...repoKeys.all(path), 'search', scope, order, filter],
    queryFn: () => api.invoke('repo:findCommits', path, filter!, scope, order),
    enabled: filter !== null,
    placeholderData: keepPreviousData,
  })
}

/** What can be undone or redone right now (labels shown on the Undo/Redo buttons). */
export function useUndoState(path: string) {
  return useQuery({
    queryKey: [...repoKeys.all(path), 'undo'],
    queryFn: () => api.invoke('repo:getUndoState', path),
  })
}

export function useFileHistory(path: string, file: string) {
  return useQuery({
    queryKey: [...repoKeys.all(path), 'file-history', file],
    queryFn: () => api.invoke('repo:getFileHistory', path, file),
  })
}

/** Blame for a file; `revision` undefined means the working-tree version. */
export function useBlame(path: string, file: string, revision?: string) {
  return useQuery({
    // Working-tree blame lives under 'diff' so it refreshes when files change.
    queryKey: [...repoKeys.all(path), revision ? 'blame' : 'diff', 'blame', file, revision ?? null],
    queryFn: () => api.invoke('repo:getBlame', path, file, revision),
  })
}

export function useComparison(path: string, base: string, head: string) {
  return useQuery({
    queryKey: [...repoKeys.all(path), 'compare', base, head],
    queryFn: () => api.invoke('repo:getComparison', path, base, head),
  })
}

export function useWorktrees(path: string) {
  return useQuery({
    queryKey: [...repoKeys.all(path), 'worktrees'],
    queryFn: () => api.invoke('repo:getWorktrees', path),
  })
}
