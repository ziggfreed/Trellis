/**
 * The home screen, shown when no repository tab is selected:
 * - open, clone or create a repository,
 * - favourite (starred) repositories,
 * - workspaces (named groups of repositories) with their live status,
 * - recently opened repositories,
 * - scanning a folder to find and add every repository in it,
 * - a search box that finds any of those repositories by name or folder
 *   (repo-search.ts); while searching, one Results list replaces the sections.
 * New users also see a card asking for their git name and email, and
 * everyone sees a tip card (unless they've turned tips off).
 */
import { useState } from 'react'
import { toast } from 'sonner'
import {
  Download,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  MoreHorizontal,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { TrellisLogo } from '@/components/trellis-logo'
import { useRepos } from '@/features/repos/use-repos'
import { repoActions } from '@/features/repos/repo-actions'
import { useSettingsStore } from '@/features/settings/settings-store'
import * as workspaceActions from '@/features/workspaces/workspace-actions'
import { GitSetupCard } from '@/features/onboarding/git-identity'
import { TipsCard } from '@/features/tips/tips-card'
import { RepoDashboard } from './repo-dashboard'
import { scanFolder } from './scan-dialog'
import { searchRepos } from './repo-search'
import { searchWords } from '@/features/sidebar/sidebar-search'
import { openRepoAtPath } from '@/features/repos/use-repos'
import { shortcutLabel } from '@/features/shortcuts/shortcut-label'

export function HomeScreen() {
  const { recentRepos, openTabs, removeRecent } = useRepos()
  const workspaces = useSettingsStore((s) => s.settings.workspaces)
  const favourites = useSettingsStore((s) => s.settings.favouriteRepos)
  const [query, setQuery] = useState('')
  const words = searchWords(query)
  const searching = words.length > 0
  // Favourites first, then workspaces, recent and open tabs (each repository once).
  const results = searching
    ? searchRepos([favourites, ...workspaces.map((w) => w.repos), recentRepos, openTabs], words)
    : []

  /** Enter in the search box: open the first result. */
  const openFirst = async () => {
    const first = results[0]
    if (!first) return
    const result = await openRepoAtPath(first.path)
    if (result.ok === false) toast.error(result.message)
  }

  return (
    <div className="h-full overflow-auto p-8">
      <div className="mx-auto w-full max-w-3xl space-y-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <TrellisLogo className="size-14" />
          <h1 className="text-2xl font-semibold">Welcome to Trellis</h1>
          <p className="text-sm text-muted-foreground">
            Open a git repository to get started. Each repository opens in its own tab.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button onClick={repoActions.open}>
              <FolderOpen />
              Open repository
            </Button>
            <Button variant="outline" onClick={repoActions.clone}>
              <Download />
              Clone
            </Button>
            <Button variant="outline" onClick={repoActions.create}>
              <FolderPlus />
              New
            </Button>
            <Button variant="outline" onClick={() => void scanFolder()}>
              <FolderSearch />
              Scan folder…
            </Button>
          </div>
        </div>

        <RepoSearchBox value={query} onChange={setQuery} onEnter={() => void openFirst()} />

        <GitSetupCard />

        {searching ? (
          results.length > 0 ? (
            <RepoDashboard
              testId="repo-search-results"
              title={`Results (${results.length})`}
              repos={results}
              highlight={words}
            />
          ) : (
            <p
              className="text-center text-sm text-muted-foreground"
              data-testid="repo-search-empty"
            >
              No repositories match “{query.trim()}”. Repositories you’ve opened, starred or added
              to a workspace are searched; use <strong>Scan folder…</strong> to add a whole folder
              of them.
            </p>
          )
        ) : (
          <>
            <TipsCard />

            {favourites.length > 0 && (
              <RepoDashboard
                testId="favourite-repos"
                title="Favourites"
                repos={favourites}
                actions={
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => void workspaceActions.fetchRepos(favourites.map((r) => r.path))}
                  >
                    <RefreshCw />
                    Fetch all
                  </Button>
                }
              />
            )}

            {workspaces.map((workspace) => (
              <RepoDashboard
                key={workspace.id}
                testId={`workspace-${workspace.name}`}
                title={workspace.name}
                repos={workspace.repos}
                onRemove={(repo) => workspaceActions.removeFromWorkspace(workspace, repo.path)}
                removeLabel="Remove from workspace"
                actions={
                  <>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void workspaceActions.openWorkspace(workspace)}
                    >
                      Open all
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void workspaceActions.fetchRepos(workspace.repos.map((r) => r.path))
                      }
                    >
                      <RefreshCw />
                      Fetch all
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={`More actions for ${workspace.name}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          disabled={openTabs.length === 0}
                          onSelect={() => workspaceActions.addOpenTabsToWorkspace(workspace)}
                        >
                          Add open tabs
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => void workspaceActions.renameWorkspace(workspace)}
                        >
                          Rename…
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => void workspaceActions.deleteWorkspace(workspace)}
                        >
                          Delete workspace…
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
              />
            ))}

            {recentRepos.length > 0 && (
              <RepoDashboard
                testId="recent-repos"
                title="Recent"
                repos={recentRepos}
                onRemove={(repo) => removeRecent(repo.path)}
                removeLabel="Remove from recent"
                actions={
                  <>
                    {openTabs.length > 0 && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void workspaceActions.saveTabsAsWorkspace()}
                      >
                        Save open tabs as workspace…
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void workspaceActions.fetchRepos(recentRepos.map((r) => r.path))
                      }
                    >
                      <RefreshCw />
                      Fetch all
                    </Button>
                  </>
                }
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** The search box above the repository lists. */
function RepoSearchBox(props: {
  value: string
  onChange: (value: string) => void
  onEnter: () => void
}) {
  const shortcut = shortcutLabel('history.search')
  return (
    <div className="flex h-9 items-center gap-2 rounded-lg border bg-background px-3 focus-within:ring-2 focus-within:ring-ring/50">
      <Search className="size-4 shrink-0 text-muted-foreground" />
      <input
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') props.onEnter()
          if (event.key === 'Escape') props.onChange('')
        }}
        placeholder={`Search repositories by name or folder${shortcut ? ` (${shortcut})` : ''}`}
        aria-label="Search repositories"
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      {props.value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => props.onChange('')}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}
