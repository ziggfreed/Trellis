/**
 * The home screen's search: every repository Trellis knows about
 * (favourites, workspaces, recent, open tabs) that matches what's typed.
 *
 * A repository can be in several of those lists; it's listed once. Every
 * word typed must appear in its name or folder path (ignoring case, any
 * order, as in the sidebar search), and repositories whose name matches
 * come before those that only match by path. Pure, so it's unit-tested
 * (repo-search.test.ts).
 */
import type { RepoTab } from '@shared/ipc'
import { matchesWords } from '@/features/sidebar/sidebar-search'

/**
 * Repositories matching `words` (from searchWords), from `lists` in order
 * (earlier lists first among equals), without duplicates.
 */
export function searchRepos(
  lists: readonly (readonly RepoTab[])[],
  words: readonly string[],
): RepoTab[] {
  const seen = new Set<string>()
  const byName: RepoTab[] = []
  const byPath: RepoTab[] = []
  for (const list of lists) {
    for (const repo of list) {
      if (seen.has(repo.path)) continue
      seen.add(repo.path)
      if (matchesWords(repo.name, words)) byName.push(repo)
      else if (matchesWords(`${repo.name} ${repo.path}`, words)) byPath.push(repo)
    }
  }
  return [...byName, ...byPath]
}
