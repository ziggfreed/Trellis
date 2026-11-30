/**
 * Data for the Files view: the list of files and a file's content, for the
 * working tree or a commit.
 *
 * Working-tree queries live under ['repo', path, 'diff', ...], which the
 * app refreshes whenever files change on disk, so new, deleted and edited
 * files show up by themselves. A commit's files never change, so those are
 * kept as they are.
 */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export function useFileList(repoPath: string, revision: string | null) {
  return useQuery({
    queryKey:
      revision === null
        ? ['repo', repoPath, 'diff', 'file-list']
        : ['repo', repoPath, 'files', revision],
    queryFn: () => api.invoke('repo:listFiles', repoPath, revision),
    staleTime: revision === null ? undefined : Infinity,
  })
}

export function useFileContent(repoPath: string, revision: string | null, path: string | null) {
  return useQuery({
    queryKey:
      revision === null
        ? ['repo', repoPath, 'diff', 'file-content', path]
        : ['repo', repoPath, 'file-at', revision, path],
    queryFn: () =>
      revision === null
        ? api.invoke('repo:readWorkingFile', repoPath, path!)
        : api.invoke('repo:readFileAt', repoPath, revision, path!),
    enabled: path !== null,
  })
}
