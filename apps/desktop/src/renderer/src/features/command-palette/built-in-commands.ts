/**
 * Trellis's own commands for the command palette. Most call the same
 * functions as the menus and toolbar (features/repo-actions/actions.ts).
 */
import { copyDiagnostics, openLogFolder } from '@/features/diagnostics/diagnostics'
import { openQuickOpen } from '@/features/files/quick-open'
import { api } from '@/lib/api'
import { runAction } from '@/lib/run-action'
import { localBranches, remoteBranchShortName } from '@/features/sidebar/group-refs'
import { repoActions } from '@/features/repos/repo-actions'
import { useRepoViewStore } from '@/features/repo-view/repo-view-store'
import { useSettingsStore } from '@/features/settings/settings-store'
import { toggleCommandLog } from '@/features/command-log/command-log-store'
import { openSettings } from '@/features/settings/settings-dialog'
import { openWorkspace, saveTabsAsWorkspace } from '@/features/workspaces/workspace-actions'
import { groupChanges } from '@/features/changes/group-changes'
import {
  stageEntries,
  swapStagedAndUnstaged,
  unstageEntries,
} from '@/features/changes/change-actions'
import { shortcutLabel } from '@/features/shortcuts/shortcut-label'
import { openInEditor, openInTerminal } from '@/features/repo-actions/open-external'
import * as actions from '@/features/repo-actions/actions'
import { openRepoTab } from '@/features/repos/use-repos'
import { splitCommitMessage } from '@/features/changes/commit-message'
import { openCompareDialog } from '@/features/compare/compare-dialog'
import { scanFolder } from '@/features/home/scan-dialog'
import { reloadPlugins } from '@/features/plugins/plugin-actions'
import type { Command, CommandContext } from './registry'
import { openIdentityDialog } from '@/features/onboarding/git-identity'
import { openReflog } from '@/features/repo-tools/reflog-dialog'
import { addSubmodule, updateSubmodules } from '@/features/submodules/submodules'
import { openLfsLocks } from '@/features/lfs/lfs'
import { openStack } from '@/features/stacks/stack-dialog'
import { openPruneDialog } from '@/features/repo-tools/prune-dialog'
import * as remoteActions from '@/features/repo-tools/remote-actions'
import { toast } from 'sonner'
import { GUIDE_PAGES, openIssueTracker, openUserGuide } from '@/lib/help'

/** Focus an element after the palette has closed and the view has updated. */
function focusLater(selector: string) {
  setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus(), 50)
}

export function builtInCommands(context: CommandContext): Command[] {
  const commands: Command[] = [
    {
      id: 'repo.open',
      title: 'Open repository…',
      group: 'Repository',
      shortcut: shortcutLabel('repo.open'),
      run: repoActions.open,
    },
    {
      id: 'repo.clone',
      title: 'Clone repository…',
      group: 'Repository',
      shortcut: shortcutLabel('repo.clone'),
      run: repoActions.clone,
    },
    {
      id: 'repo.new',
      title: 'New repository…',
      group: 'Repository',
      shortcut: shortcutLabel('repo.new'),
      run: repoActions.create,
    },
    {
      id: 'repo.scan',
      title: 'Scan a folder for repositories…',
      group: 'Repository',
      keywords: ['import', 'find', 'workspace'],
      run: () => void scanFolder(),
    },
    {
      id: 'app.settings',
      title: 'Settings…',
      group: 'View',
      shortcut: shortcutLabel('settings'),
      keywords: ['preferences', 'options'],
      run: () => openSettings(),
    },
    {
      id: 'git.identity',
      title: 'Set your git name and email…',
      group: 'General',
      keywords: ['user.name', 'user.email', 'author', 'identity', 'config'],
      run: openIdentityDialog,
    },
    {
      id: 'ai.settings',
      title: 'AI settings…',
      group: 'AI',
      keywords: ['claude', 'openai', 'api key', 'model'],
      run: () => openSettings('ai'),
    },
    {
      id: 'plugins.manage',
      title: 'Manage plugins…',
      group: 'Plugins',
      keywords: ['extensions', 'install'],
      run: () => openSettings('plugins'),
    },
    {
      id: 'plugins.reload',
      title: 'Reload plugins',
      group: 'Plugins',
      keywords: ['extensions', 'restart'],
      run: () => void reloadPlugins(),
    },
    {
      id: 'repo.saveWorkspace',
      title: 'Save open tabs as workspace…',
      group: 'Repository',
      run: () => void saveTabsAsWorkspace(),
    },
    ...context.workspaces.map((workspace) => ({
      id: `repo.openWorkspace.${workspace.id}`,
      title: `Open workspace: ${workspace.name}`,
      group: 'Repository',
      run: () => void openWorkspace(workspace),
    })),
    {
      id: 'view.commandLog',
      title: 'Toggle git command log',
      group: 'View',
      shortcut: shortcutLabel('commandLog'),
      keywords: ['terminal', 'output', 'history'],
      run: toggleCommandLog,
    },
    ...(['light', 'dark', 'system'] as const).map((theme) => ({
      id: `view.theme.${theme}`,
      title: `Theme: ${theme[0]!.toUpperCase()}${theme.slice(1)}`,
      group: 'View',
      keywords: ['appearance', 'colour', 'color'],
      run: () => useSettingsStore.getState().update({ theme }),
    })),
    {
      id: 'help.guide',
      title: 'Open the user guide',
      group: 'Help',
      keywords: ['help', 'docs', 'documentation', 'manual', 'wiki', 'how'],
      run: () => openUserGuide(),
    },
    {
      id: 'help.page',
      title: 'User guide: choose a page…',
      group: 'Help',
      keywords: ['help', 'docs', 'documentation', 'manual', 'wiki', 'how'],
      run: () => ({
        placeholder: 'Choose a page of the user guide',
        items: GUIDE_PAGES.map(({ page, title }) => ({
          id: page,
          label: title,
          run: () => openUserGuide(page),
        })),
      }),
    },
    {
      id: 'help.diagnostics',
      title: 'Copy diagnostics (for a bug report)',
      group: 'Help',
      keywords: ['bug', 'log', 'logs', 'debug', 'version', 'report'],
      run: () => void copyDiagnostics(),
    },
    {
      id: 'help.logFolder',
      title: 'Open log folder',
      group: 'Help',
      keywords: ['log', 'logs', 'debug'],
      run: () => void openLogFolder(),
    },
    {
      id: 'help.issue',
      title: 'Report a problem or suggest a feature',
      group: 'Help',
      keywords: ['bug', 'issue', 'feedback', 'idea'],
      run: openIssueTracker,
    },
    useSettingsStore.getState().settings.showTips
      ? {
          id: 'help.hideTips',
          title: 'Hide tips on the home screen',
          group: 'Help',
          keywords: ['hints'],
          run: () => useSettingsStore.getState().update({ showTips: false }),
        }
      : {
          id: 'help.showTips',
          title: 'Show tips on the home screen',
          group: 'Help',
          keywords: ['hints'],
          run: () => {
            useSettingsStore.getState().update({ showTips: true })
            toast.info('Tips will show on the home screen')
          },
        },
  ]

  if (context.openTabs.length > 1) {
    commands.push({
      id: 'repo.switch',
      title: 'Switch to repository…',
      group: 'Repository',
      keywords: ['tab'],
      run: () => ({
        placeholder: 'Choose a repository',
        items: context.openTabs.map((tab) => ({
          id: tab.path,
          label: tab.name,
          detail: tab.path,
          run: () => openRepoTab(tab),
        })),
      }),
    })
  }

  const repo = context.repo
  if (!repo) return commands
  const path = repo.path
  const setView = (patch: Parameters<ReturnType<typeof useRepoViewStore.getState>['update']>[1]) =>
    useRepoViewStore.getState().update(path, patch)
  // Read status when the command runs rather than using the palette's
  // snapshot: right after a repo opens that snapshot may not be loaded yet,
  // and "Stage all" would silently do nothing.
  const currentChanges = async () => groupChanges((await api.invoke('repo:getStatus', path)).files)
  const operation = context.status?.operation

  commands.push(
    {
      id: 'view.history',
      title: 'Show history',
      group: 'View',
      run: () => setView({ view: 'history' }),
    },
    {
      id: 'view.changes',
      title: 'Show changes',
      group: 'View',
      run: () => setView({ view: 'changes' }),
    },
    {
      id: 'view.search',
      title: 'Search commits',
      group: 'View',
      shortcut: shortcutLabel('history.search'),
      run: () => {
        setView({ view: 'history' })
        focusLater('[aria-label="Search commits"]')
      },
    },
    {
      id: 'view.files',
      title: 'Show files',
      group: 'View',
      shortcut: shortcutLabel('view.files'),
      run: () => setView({ view: 'files' }),
    },
    {
      id: 'files.quickOpen',
      title: 'Go to file…',
      group: 'View',
      shortcut: shortcutLabel('files.quickOpen'),
      // After the palette closes, so the two dialogs don't fight over focus.
      run: () => void setTimeout(openQuickOpen, 0),
    },
    {
      id: 'sidebar.search',
      title: 'Find branches, tags and stashes',
      group: 'View',
      shortcut: shortcutLabel('sidebar.search'),
      run: () => focusLater('[aria-label="Find branches, tags and stashes"]'),
    },
    {
      id: 'git.undo',
      title: 'Undo last operation',
      group: 'Git',
      shortcut: shortcutLabel('undo'),
      run: () => void actions.undo(path),
    },
    {
      id: 'git.redo',
      title: 'Redo',
      group: 'Git',
      shortcut: shortcutLabel('redo'),
      run: () => void actions.redo(path),
    },
    {
      id: 'repo.terminal',
      title: 'Open in terminal',
      group: 'Repository',
      shortcut: shortcutLabel('terminal'),
      keywords: ['shell', 'console', 'command line'],
      run: () => void openInTerminal(path),
    },
    {
      id: 'repo.editor',
      title: 'Open in editor',
      group: 'Repository',
      shortcut: shortcutLabel('editor'),
      keywords: ['vs code', 'code'],
      run: () => void openInEditor(path),
    },
    {
      id: 'git.fetch',
      title: 'Fetch',
      group: 'Git',
      keywords: ['download', 'update'],
      run: () => void actions.fetchAll(path),
    },
    { id: 'git.pull', title: 'Pull', group: 'Git', run: () => void actions.pull(path) },
    {
      id: 'git.reflog',
      title: 'Find lost commits (reflog)…',
      group: 'Git',
      keywords: ['reflog', 'recover', 'restore', 'deleted', 'undo reset'],
      run: () => openReflog(path),
    },
    {
      id: 'git.pruneMerged',
      title: 'Clean up branches (merged, gone, never pushed)…',
      group: 'Branches',
      keywords: ['delete merged branches', 'prune', 'tidy', 'squash', 'stale', 'gone'],
      run: () => openPruneDialog(path),
    },
    {
      id: 'git.stack',
      title: 'Branch stack: rebase or push stacked branches…',
      group: 'Branches',
      keywords: ['stack', 'stacked', 'update-refs', 'rebase stack'],
      run: () => openStack(path),
    },
    {
      id: 'git.addSubmodule',
      title: 'Add submodule…',
      group: 'Git',
      run: () => void addSubmodule(path),
    },
    {
      id: 'git.updateSubmodules',
      title: 'Update submodules',
      group: 'Git',
      keywords: ['submodule', 'init'],
      run: () => void updateSubmodules(path),
    },
    {
      id: 'git.lfsLocks',
      title: 'Git LFS: locked files…',
      group: 'Git',
      keywords: ['lfs', 'lock', 'unlock'],
      run: () => openLfsLocks(path),
    },
    {
      id: 'git.addRemote',
      title: 'Add remote…',
      group: 'Git',
      keywords: ['origin', 'upstream', 'url'],
      run: () =>
        void api
          .invoke('repo:getRemotes', path)
          .then((remotes) => remoteActions.addRemote(path, remotes)),
    },
    {
      id: 'git.pullRebase',
      title: 'Pull with rebase',
      group: 'Git',
      run: () => void actions.pull(path, true),
    },
    {
      id: 'git.push',
      title: 'Push',
      group: 'Git',
      keywords: ['upload'],
      run: () => void actions.push(path),
    },
    {
      id: 'git.forcePush',
      title: 'Force push (with lease)…',
      group: 'Git',
      run: () => void actions.push(path, { force: true }),
    },
    {
      id: 'git.commit',
      title: 'Commit…',
      group: 'Git',
      run: () => {
        setView({ view: 'changes' })
        focusLater('[aria-label="Commit summary"]')
      },
    },
    {
      id: 'git.amend',
      title: 'Amend last commit…',
      group: 'Git',
      run: () => {
        setView({ view: 'changes', amend: true })
        // Start from the last commit's message, as ticking "Amend" does.
        void api.invoke('repo:getHeadMessage', path).then((message) => {
          if (message) {
            const { summary, description } = splitCommitMessage(message)
            setView({ commitSummary: summary, commitDescription: description })
          }
        })
        focusLater('[aria-label="Commit summary"]')
      },
    },
    {
      id: 'git.stageAll',
      title: 'Stage all changes',
      group: 'Git',
      run: () => void currentChanges().then((c) => stageEntries(path, c.unstaged)),
    },
    {
      id: 'git.unstageAll',
      title: 'Unstage all changes',
      group: 'Git',
      run: () => void currentChanges().then((c) => unstageEntries(path, c.staged)),
    },
    {
      id: 'git.swapStaged',
      title: 'Swap staged and unstaged files',
      group: 'Git',
      run: () =>
        void currentChanges().then((c) => swapStagedAndUnstaged(path, c.staged, c.unstaged)),
    },
    { id: 'git.stash', title: 'Stash changes…', group: 'Git', run: () => void actions.stash(path) },
    {
      id: 'git.stashPop',
      title: 'Pop latest stash',
      group: 'Git',
      run: () => void runAction(path, () => api.invoke('repo:stashApply', path, 0, true)),
    },
    {
      id: 'git.branch',
      title: 'Create branch…',
      group: 'Branches',
      run: () => void actions.createBranch(path),
    },
    {
      id: 'git.checkout',
      title: 'Check out branch…',
      group: 'Branches',
      keywords: ['switch'],
      run: () => ({
        placeholder: 'Choose a branch to check out',
        items: [
          ...localBranches(context.refs)
            .filter((b) => !b.isHead)
            .map((b) => ({
              id: b.fullName,
              label: b.name,
              run: () => void actions.checkoutBranch(path, b.name),
            })),
          ...context.refs
            .filter((r) => r.type === 'remote-branch')
            .map((r) => ({
              id: r.fullName,
              label: r.name,
              detail: `as ${remoteBranchShortName(r)}`,
              run: () => void actions.checkoutRemoteBranch(path, r),
            })),
        ],
      }),
    },
    {
      id: 'git.merge',
      title: 'Merge branch into current…',
      group: 'Branches',
      run: () => ({
        placeholder: 'Choose a branch to merge into the current branch',
        items: context.refs
          .filter((r) => r.type !== 'tag' && !r.isHead)
          .map((r) => ({
            id: r.fullName,
            label: r.name,
            run: () => void actions.mergeIntoCurrent(path, r.name),
          })),
      }),
    },
  )

  commands.push({
    id: 'git.compare',
    title: 'Compare current branch with…',
    group: 'Branches',
    keywords: ['diff', 'pull request'],
    run: () => ({
      placeholder: 'Choose a branch to compare with',
      items: context.refs
        .filter((r) => r.type !== 'tag' && !r.isHead)
        .map((r) => ({
          id: r.fullName,
          label: r.name,
          run: () => void actions.openCompare(path, r.name),
        })),
    }),
  })
  commands.push({
    id: 'git.compareAny',
    title: 'Compare branches, tags or commits…',
    group: 'Branches',
    keywords: ['diff', 'pull request'],
    run: () => openCompareDialog(path),
  })

  if (operation) {
    commands.push(
      {
        id: 'git.continue',
        title: `Continue ${operation}`,
        group: 'Git',
        run: () => void actions.continueOperation(path),
      },
      {
        id: 'git.abort',
        title: `Abort ${operation}…`,
        group: 'Git',
        run: () => void actions.abortOperation(path),
      },
    )
  }
  return commands
}
