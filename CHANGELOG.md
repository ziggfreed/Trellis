# Changelog

All notable changes to Trellis are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- **The git log shows why a credential manager crashed.** Its long stack trace used to push the actual error message out of view.
- **Commands Trellis stops itself are logged as "cancelled".** A background fetch that makes way for something you started could look like a crash in the git log.
- **Build output in a submodule no longer causes needless refreshes.** Trellis now checks files inside a submodule against the submodule's own ignore rules, instead of failing with "Pathspec is in submodule".

## [0.15.2] - 2026-12-29

### Fixed

- **Discarding a submodule change works.** It did nothing before, so the change came straight back. The submodule now goes back to the commit your repository records, and undo returns it to where it was. Uncommitted changes inside the submodule are kept, and Trellis tells you if there are any.

## [0.15.1] - 2026-12-29

### Added

- **Tick all in every Clean up branches section.** Only the remote branches had it before; now you can tick all the branches whose remote was deleted, or all the ones never pushed, in one click.

### Fixed

- **Deleting a merged branch no longer warns about unmerged commits.** Trellis said a branch's commits weren't on any other branch when they were only missing from the branch you had checked out. It now checks every local and remote branch, and only warns if some commits really aren't on any of them.

## [0.15.0] - 2026-12-29

### Added

- **See the changes to several files at once.** Select more than one file in the Changes view (`Ctrl`/`Cmd`+click or `Shift`+click) and the right panel shows all their changes in one scrolling list, where you can still stage, unstage or discard single hunks and lines.

## [0.14.3] - 2026-12-23

### Fixed

- **Double-clicking a branch label in the history checks it out reliably.** The first click used to highlight the branch, which moved the list down so the second click missed. Clicking a label no longer highlights it; right-click it and choose **Highlight** instead.

## [0.14.2] - 2026-12-22

### Fixed

- **Committing with Push ticked locks the toolbar straight away.** The buttons used to stay enabled until the push itself started, which looked as if nothing was being pushed. They're now locked from the moment you commit until the push ends, and the push starts sooner after the commit.

## [0.14.1] - 2026-12-21

### Added

- **See when a branch tracks a differently named one.** The sidebar marks a branch like `ZFM-1990` that tracks `origin/development` with **→ development**, so you notice before Pull or Push uses it.
- **Change what a branch tracks.** Right-click a local branch and choose **Track remote branch** to link it to another remote branch, or **Stop tracking** to unlink it.

### Fixed

- **A branch made from a remote branch no longer pushes onto it.** Creating `ZFM-1990` from `origin/development` used to make `origin/development` its upstream, so **Push** sent the new branch's commits straight to `development`. New branches no longer track the branch they start from; their first push creates their own remote branch. A branch that already tracks a remote branch with a different name now asks where to push, with a new same-named branch as the default.

## [0.14.0] - 2026-12-16

### Added

- **Ignore any folder above a file.** A file's **Ignore** menu now lists every folder it's in, from its own folder up to the top, so you can ignore `FolderA/` straight from `FolderA/FolderB/FolderC/file.jpg` instead of only `FolderC/`.

## [0.13.2] - 2026-12-14

### Added

- **See who you're committing as.** The commit box on the Changes tab now shows the name and email git will record on your commits (and push with them), and says when they're set for that repository only, which is easy to forget. Click **Change** to fix them for every repository or just this one.

## [0.13.1] - 2026-12-10

### Fixed

- A fetch or pull could fail with "exit code 128" (`Unable to create '…commit-graph-chain.lock': File exists`) although it had downloaded everything. This happened when it ran at the same moment as Trellis's commit-graph update, and every time after an interrupted fetch left that lock file behind. Fetches no longer update the commit-graph themselves; Trellis does it separately afterwards, and removes a lock file left behind by an interrupted git.

## [0.13.0] - 2026-12-10

### Changed

- **Much faster status on big repositories after files are touched.** When a build, editor or sync tool touches files without changing them, `git status` had to re-read all of them every time (Trellis can't let status save what it learned without risking clashes with git in your terminal). Trellis now notices a slow status and refreshes the index once in the background: about 450 ms per status down to 9 ms in a test.
- **History opens faster on large repositories.** Trellis keeps git's commit-graph file up to date after each fetch and pull, and a repository without one gets one the first time you open it. The first page of history went from 255 ms to 33 ms on a 60,000-commit test repository; ahead/behind counts and file history benefit too.
- **The Changes lists render only the files on screen.** Selecting a file no longer redraws every row, so it stays quick with hundreds or thousands of changes. The 500-file limit and its **Show all** button are gone: scroll to see every file.
- **Refreshing the history only reloads what you're looking at.** It used to reload every page you had scrolled through before showing anything new; older pages now load again as you scroll back to them.

- **Faster pulls, pushes and other operations while a background fetch runs.** Anything you start now cancels a background fetch of the same repository, instead of waiting for it to finish (which could take up to two minutes on a slow remote).
- **Pull and Push grey out the moment you click them.** They used to stay clickable for a few seconds while Trellis read the repository's status.
- **Clicking a file or commit shows it sooner when Trellis is busy.** Git commands for things you're waiting on (the diff you clicked, an operation you started) go ahead of background refreshes, and one place is always kept free for them.
- Refreshes run fewer git commands: no git at all to check for submodules when there's no `.gitmodules`, or for a bisect when none is running, and the git-lfs version is asked once instead of on every refresh.
- **The git log shows where time goes.** Each command shows how long it waited before starting (when that's noticeable), and why Trellis ran it when it isn't obvious ("undo snapshot", "background fetch", "change check"). Commands that only read (like `worktree list`, `bisect log`, `lfs version`, `remote get-url`) and Trellis's own bookkeeping are now hidden with the other read-only commands, instead of looking like part of a pull. An operation that waited more than a second for earlier ones is noted in the diagnostics log.

## [0.12.0] - 2026-12-04

### Added

- **Clone options**: the clone dialog has a **Branch** box, which suggests the remote's branches and names the default one (leave it empty to use it), and an **Include submodules** box that clones every submodule too, recursively. Trellis remembers the submodules choice, and the progress shows which submodule is downloading.

### Changed

- Only the tab on screen refreshes and is fetched in the background. Changes in other open repositories are picked up when you switch to their tab. A tab whose last fetch is older than the fetch interval is fetched as soon as you open it. On the home screen, every open repository stays up to date as before.
- After a background fetch that found nothing new (or anything else that rewrites git's ref files without moving a branch), Trellis no longer reloads the whole history, only the file status. It checks whether any branch, tag or HEAD actually moved first.
- Refreshing the timeline only reloads its newest period. Older periods you scrolled back to are reused until one of the branches shown moves.
- The GitHub plugin stops checking for pull request updates while Trellis is minimised or the computer sleeps, and catches up when you come back. Plugins can do the same with the new `trellis.window` API (`isVisible()`, `onDidChangeVisibility`).
- While the Trellis window is minimised or hidden, it doesn't refresh or fetch in the background; it catches up as soon as you bring it back. While another app is in front, it refreshes a little less often.
- Pulls, checkouts, merges, rebases and resets are quicker in repositories with untracked files: Trellis no longer copies untracked files into `.git` for undo before them, since git never touches untracked files in those. Discarding still saves them first, so a discarded new file can be brought back with undo.
- Background fetches no longer start git's housekeeping (`gc` / maintenance) afterwards, which could keep the disk busy on big repositories. Fetches you start yourself still do.

### Fixed

- **Trellis could slow the whole computer down**, even making the mouse stutter, when git's built-in file monitor was turned on (`core.fsmonitor=true`, an option in the Git for Windows installer). That monitor writes a small file inside `.git` every time git checks for changes, and Trellis took each one as a reason to refresh, which ran git again, without end. Trellis now ignores those files.
- Trellis no longer refreshes when only gitignored files change (build output, editor caches, logs, `node_modules` at any depth), and refreshes each repository at most about once a second however fast its files change. A repository that keeps changing non-stop is refreshed every 10 seconds instead, and noted in the diagnostics log.
- Opening, undoing or redoing in a repository with many tags or branches no longer briefly freezes the app: the undo history only stores the branches and tags each operation moved, so it stays a few kilobytes instead of growing to megabytes.
- The Changes view stays quick with thousands of changed files: each list shows the first 500, with **Show all** for the rest.
- **Trellis could get stuck after the computer woke from sleep**, slowing the computer down and refusing to close. Fixes:
  - If the file watcher keeps stopping, Trellis now waits longer between restarts and gives up after several tries, instead of starting a new one every 2 seconds forever.
  - While the computer sleeps, Trellis pauses its background work. After waking, it waits 30 seconds, then starts file watching afresh.
  - Background fetches no longer wait for a Git Credential Manager sign-in window nobody can see, and they stop after 2 minutes. On Windows, cancelling or stopping a git command now also ends the helpers it started.
  - A window that doesn't respond still closes about 5 seconds after you close it, and quitting can't hang.
  - **Git processes can no longer pile up.** Each refresh used to start new git commands without waiting for earlier ones, so a slow machine could end up with dozens of `git.exe` processes, slowing it further. Now:
    - at most 8 git commands run at once;
    - the same request (such as the file status of one repository) is never running twice at once;
    - a history reload stops the previous `git log` straight away.
  - With the file watcher stopped, Trellis refreshes each time its window gets focus.
  - The diagnostics log now records file watcher restarts, sleeping and waking (with how many git processes are running), stopped background fetches, forced closes, and when git commands start queueing up.

## [0.11.0] - 2026-12-02

### Added

- **Stash and switch**: when uncommitted changes stop you switching branch, Trellis offers to stash them, switch, and reapply them. It checks beforehand whether reapplying would conflict on the other branch, and if so keeps the changes safely in the stash instead (listing the files that would clash). One undo reverses the whole thing.
- **Diagnostics for bug reports**: Trellis now keeps a log file of failed git commands (with git's error) and errors inside the app. **Copy diagnostics** (Settings → General → Diagnostics, or the command palette) copies the versions of Trellis, git and your system plus the recent log, ready to paste into a report; **Open log folder** shows the file.
- The git log panel shows git's error message under failed commands.
- **Swap staged and unstaged**: a button on the Staged header (and a command palette entry) moves every staged file to Unstaged and every unstaged file to Staged in one step. Partly staged files stay as they are; one undo reverses the swap.

### Fixed

- A file you just staged (or unstaged or discarded) could briefly jump back to its old list if the status refreshed while git was still working, which also lost keyboard focus in the list. It happened mostly on slower Windows machines.
- The history no longer logs a stream of `Error occurred in handler for 'repo:getLog': Log reader was closed` errors (and could no longer show that error in the list) when it reloads several times in quick succession, for example after an action and a file change together. The previous history reader now finishes the requests it already has before it stops.

## [0.10.0] - 2026-12-01

### Added

- **Search on the home screen**: find a repository by name or folder among your favourites, workspaces, recent and open repositories. `Ctrl/Cmd+F` on the home screen jumps to the box, and `Enter` opens the first result.

## [0.9.0] - 2026-12-01

### Added

- **Keyboard navigation in the Changes view**: `↑`/`↓` move through the staged and unstaged files (showing each diff, and crossing from one list to the other), `Shift`+`↑`/`↓` extends the selection, and `Home`/`End` jump to the ends.

## [0.8.1] - 2026-11-30

Version 0.8.0 was never published (its Windows build stopped on a failing test), so this release also brings everything listed under 0.8.0 in the changelog: the Files tab with Go to file and quick edits, browsing any branch, tag or commit, and Show in Files.

### Fixed

- Screen readers no longer read the page behind a dialog that opens while something is still loading (for example the history, just after opening a repository).
- The Windows release build: a test compared file paths written with forward slashes (as git gives them) against backslashes.

## [0.8.0] - 2026-11-30

### Added

- **Files tab**: every file in the repository as a folder tree, with changed files marked and ignored folders greyed out. Open a file to read it with syntax highlighting, see its **Blame** or **History**, jump to its changes, or open it in your editor. **Go to file** (`Ctrl/Cmd+P`) finds a file from a few letters of its name.
- **Quick edits**: edit working-tree files in the Files tab and save with `Ctrl/Cmd+S`. Unsaved edits are kept while you switch files, tabs or repositories, and Trellis asks before closing with any left.
- **Browse any branch, tag or commit's files** (read-only) from the picker above the tree, or **Browse files** in the right-click menu of a branch, tag or commit. Blame from there shows the file as of that commit.
- **Show in Files** in the right-click menu of a changed file.

### Changed

- **Dates show the date and time** at a glance ("Today, 14:05", "28 Nov, 14:05") instead of "3 hours ago". Prefer relative dates? Choose **Relative** under **Dates** in the history's Columns menu or in **Settings > General**. Hovering a date shows the full date and time and how long ago, in either style.
- **Faster staging, unstaging and discarding**: files move between the lists the moment you click, and each action runs a third as many git commands as before (8 instead of 24 for staging a file), which matters most on Windows.
- **Opening a repository is quicker**: it no longer reloads everything a second time once the file watcher is ready (only when branches changed in the meantime).
- **Slow operations say what's happening**: a commit, merge, rebase, checkout, stash, undo and other changes still running after a moment show a "…" notice (for example while a pre-commit hook runs) until they finish. Quick ones show nothing.
- Views that wait for git show a loading message instead of staying blank: history, changes, diffs, blame, file history and compare. History search shows "Searching…" while a slow search runs.

## [0.7.0] - 2026-11-27

### Added

- **Order the commit graph by date**: the **Branches shown** menu above the history has **Order: Branches together** (the default, each branch's commits in one run) or **By date** (commits from all branches mixed in the order they were made). Remembered between launches; search results follow the same order.
- **Delete a tag on the remote too**: the tag's **Delete…** dialog has **Also delete it on origin**. If the remote didn't have the tag, Trellis says so and deletes it locally.
- **Search the sidebar**: a box at the top of the sidebar (`Ctrl/Cmd+Shift+F`, or **Find branches, tags and stashes** in the command palette) filters branches, remote branches, tags, stashes and worktrees as you type, opening folders to show matches and highlighting the matched text. `Enter` shows the first match in the history; `Esc` clears it.

## [0.6.0] - 2026-11-26

### Added

- **Timeline view** of the history: switch between **Graph** and **Timeline** above the history (remembered). Each branch is a horizontal track with its commits placed by date, so you can see when branches started, how long they lived, where they merged and what's happening in parallel.
  - Zoom with Ctrl/Cmd+wheel or the +/− buttons, scroll through time with Shift+wheel, a sideways swipe or by dragging; older history loads as you scroll back.
  - A **minimap** under the tracks shows all loaded history with the visible part boxed: drag it, drag its edges to zoom, or click to jump.
  - **Branches** button: by default local branches and recently active remote ones; tick exactly the branches you want, with search.
  - **Merged branches** shows branches that were merged and deleted, named from their merge commits ("Merge pull request #12 from …").
  - Each track shows how far the branch is ahead of and behind the main branch; branches with no commits for a month are faded and marked **stale**.
  - Click a commit for its details, double-click to check out, right-click for actions; arrow keys move along and between tracks. Search and filters fade non-matching commits, as in the graph.
- **Keep a branch highlighted** in the commit graph: click its label (or choose **Highlight** from the commit's or the sidebar branch's right-click menu) and its line of commits stays highlighted while you scroll. A bar above the list shows which branch; `Esc` or its **✕** clears it.

## [0.5.0] - 2026-11-26

### Changed

- **Branch folders**: branches named with slashes are grouped into folders in the sidebar (`feature/login` and `feature/search` under **feature**), nested as deep as the names go, for local and remote branches. The folder holding the current branch starts open.
- The Changes view lists files by folder, then by name, so each folder's changes are together. In Unstaged, new files still come after changes to existing files, sorted the same way.

### Fixed

- Scrolling the home screen no longer stutters with many repositories. Each row now loads a lighter status (branch and number of changes, not the whole file list), and only a few load at a time instead of dozens of git processes starting at once.

### Added

- **Tips on the home screen**: a card shows one useful feature at a time (a different one each day), with arrows to flip through them and a **Learn more** link. Hide it with its **×**, in **Settings > General**, or from the command palette.
- **Help inside the app**: the **?** button in the status bar opens the [user guide](https://github.com/ziggfreed/Trellis/wiki), and the command palette has **Open the user guide**, **User guide: choose a page…** and **Report a problem or suggest a feature**. Settings > Plugins links to the guide to writing plugins.

### Fixed

- Double-clicking a branch to check it out now responds straight away: a "Switching to …" message shows while git works (a big repository, or a background fetch that's still running, can make that take a few seconds) and changes to "Switched to …" once the branch list shows it. Double-clicking the branch you're already on says so instead of doing nothing.

## [0.4.0] - 2026-11-26

### Fixed

- Very long error messages (for example a failed fetch, which included every "Receiving objects" progress line) no longer grow past the top of the screen: git's progress lines are left out, long messages scroll, and toasts have a close button. Tall dialogs scroll too.

### Added

- **Staged and unstaged in separate lists**: the Changes view shows Staged above Unstaged, each with buttons to stage or unstage, stash and discard the whole list.
- **Select several files** (Ctrl/Cmd+click, Shift+click) to stage, unstage, stash or discard them together, or **drag** them between the two lists.
- **Stash only some files**, so you can commit the rest now.
- **Reuse a recent commit message**: the clock button next to the summary lists your recent messages; take the whole message, or just the summary or description.
- **Discard staged files**: put staged files back to the last commit (undo brings them back).

## [0.3.0] - 2026-11-25

### Added

- **Image diffs**: compare changed images side by side, by swiping between them, or as an onion skin.
- **Bisect assistant**: find the commit that introduced a bug by marking commits good or bad from the history; a banner guides each step and the culprit is marked in the graph.
- **Stacked branches**: see the branches stacked under a branch, rebase the whole stack onto main in one go (one undo reverses it), and push them all.
- **Submodules**: see each submodule's state in the sidebar, set them up after cloning, update them, open one in its own tab, or add a new one.
- **Git LFS**: see which files use LFS (with a warning if git-lfs isn't installed), store a file type with LFS, lock and unlock files, and see real file sizes in diffs of LFS files.
- **Edit in the diff**: change a file right where you review its changes, and save with Ctrl/Cmd+S.
- **Rendered Markdown diffs** and **JSON diffs** that list changed values by path, ignoring formatting and key order.
- **Manage remotes**: add, rename, change the URL of, fetch from and remove remotes from the sidebar.
- **Commit signatures**: commit details show whether a commit is signed (GPG or SSH) and verified; turn on signing for your commits in Settings > General.
- **Find lost commits**: a reflog browser that marks commits on no branch and rescues them onto a new branch.
- **Ignore files** from their right-click menu (the file, its extension or its folder), with an offer to stop tracking files already committed.
- **Clean up branches** in one go, with one undo to bring them back. Pick a target branch (main by default) and Trellis lists branches merged into it, including ones merged with "Squash and merge" or "Rebase and merge" (which git alone can't detect), plus unmerged branches whose remote branch was deleted or that were never pushed. Open it from the broom button on the sidebar's Branches header.
- **Delete merged remote branches** from the clean-up dialog (they start unticked, and Trellis asks first).
- **Panel sizes are remembered** between launches (sidebar, history and changes panels, file history and compare).
- **Commit and push** in one go: tick **Push** next to **Amend**.
- **Side-by-side hunks in the Changes view**, with line and hunk staging still available.
- **History columns**: a new **Changes** column (files and lines changed), plus **Committer** and **Commit date**; choose which columns show from the toolbar or by right-clicking the headers, remembered between launches.
- **Double-click to check out** a remote branch in the sidebar (as a local branch tracking it), a commit in the history (its branch if it has one), or a branch or tag label in the history.
- Branches in the sidebar are marked **local** (never pushed), **gone** (remote branch deleted) or **not tracking** (a remote has the name but the branch doesn't track it).
- **Automatic updates**: Trellis checks GitHub for new versions, downloads them in the background and offers **Restart to update**. Turn it off or check now in **Settings > General > Updates**.
- **First-run help**: if git doesn't know your name and email yet, the home screen asks for them (commits need them).
- **Keyboard and screen reader improvements**: repository tabs work with the arrow keys and Delete; better contrast throughout the light theme; the reduce-motion system setting is respected.
- An app icon, and a [user guide](docs/USER_GUIDE.md).
- **Plugins.** Plugins add commands to the command palette, items to the commit, branch and file right-click menus, status bar items and their own settings. They run in a separate process so they can't freeze Trellis. See [docs/PLUGINS.md](docs/PLUGINS.md).
- **Settings > Plugins**: turn plugins on and off, change their settings, install from npm or a folder, uninstall, and load a plugin you're developing straight from its folder.
- Built-in plugins: **Open on Remote** (open a commit, branch, file or the repository on GitHub, GitLab, Bitbucket or Gitea) and **Conventional Commits** (write a conventional commit message step by step; the status bar warns about unpushed commits that don't follow the convention).
- `npm create trellis-plugin` to start a new plugin.
- Settings is split into General, Keyboard shortcuts, AI and Plugins tabs.
- **AI features** (off by default, bring your own key): suggest a commit message from the staged changes, explain a commit, and get help with a merge conflict, including a suggested resolution. Works with Anthropic (Claude) or any OpenAI-compatible service, including local models (Ollama, LM Studio). Turn it on in **Settings > AI**; the key is stored encrypted.
- **GitHub plugin** (built in): sign in with a token or the GitHub CLI, see pull requests in the sidebar with their CI and review state, CI results on commits in the history, and this branch's pull request in the status bar.
- Plugin API: sidebar panels, commit badges in the history graph, encrypted secret storage, operation events (commit, checkout, fetch, push...) and password input boxes. These need Trellis 0.3.0.

### Changed

- Maintainers: a **New release** GitHub workflow bumps the version, updates the changelog, tags and builds a draft release in one click (see docs/RELEASING.md).
- Scrollbars match the theme (they were white in dark mode).
- Faster start-up: the diff editor now loads when it's first needed.

## [0.2.0] - 2026-11-25

### Added

- **Undo and redo** (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, or the toolbar) for commits, staging, discards, checkouts, merges, rebases, resets, branch and tag changes and pulls. Undo never moves a branch that was changed elsewhere since.
- **Interactive rebase editor**: right-click a commit, then reorder, reword, squash, fix up or drop commits.
- **Conflict editor**: resolve merge conflicts block by block (current, incoming, both, or your own edit), or keep one side of a whole file.
- **Blame** with "blame before this change", **file history** that follows renames, and **compare** a branch or commit with the current branch.
- **Drag and drop** branches onto other branches or commits to merge, rebase, move or compare.
- **Worktrees**: create, open, and remove them from the sidebar.
- **Workspaces** and a home-screen **dashboard** showing each repository's branch, commits to push/pull and changes, with Fetch all.
- **Background fetch** for open repositories (every 10 minutes by default; never asks for passwords).
- **Settings** window (Ctrl/Cmd+,) with **customisable keyboard shortcuts**, editor command, theme and diff layout.
- **Open in terminal** and **open in editor**.
- Syntax highlighting in the hunk view.
- **Compare any two branches, tags or commits**: a Compare… button in the history toolbar (and the palette and right-click menus), or Ctrl/Cmd+click a second commit.
- **History filters**: by author, file or folder, date range, and code added or removed (pickaxe search).
- The checked-out branch is always drawn in the leftmost graph lane.
- Hovering a branch label highlights that branch's commits.
- **Scan a folder** for repositories and add them to a workspace.
- **Favourite** repositories with a star; they appear at the top of the home screen.

### Fixed

- Opening a repository on Windows froze the app for about 5 seconds while the file watcher started.
- Git operations on Windows could hang after git had finished, if a helper process kept git's output open.
- Changes made while a repository was just opening are no longer missed.
- "Stage all changes" in the command palette could do nothing right after a repository opened.
- On macOS, right-clicking near the bottom of the window could instantly run the context-menu item under the pointer.
- On Windows, a mistyped editor command now shows an error instead of silently doing nothing.
- Comparing an older commit with the current branch always showed nothing; it now shows what changed since that commit.

## [0.1.0] - 2026-11-24

The first release: Trellis can now replace the git command line for everyday work.

### Added

- **Repositories in tabs:** open, clone (with progress) or create repositories; tabs are restored on restart.
- **History with a commit graph:** coloured branch lanes and merge lines, branch and tag labels, smooth with 100,000+ commits. Filter to all, local or current branch; search by message, author or hash.
- **Commit details and diffs:** unified or side-by-side diffs with syntax highlighting.
- **Staging:** stage, unstage or discard whole files, hunks, or individual lines.
- **Committing:** commit message box with summary length hint; amend the last commit.
- **Branches:** create, check out (including remote branches), rename, delete (local and on the remote), merge, rebase.
- **Remotes:** fetch, pull (merge or rebase) and push with progress; safe force push ("with lease"). Trellis asks for usernames, passwords, tokens and SSH passphrases when git needs them, and uses your saved git credentials otherwise.
- **Commits:** cherry-pick, revert, reset (soft, mixed, hard), create tags, check out any commit.
- **Stashes:** stash (optionally with untracked files), apply, pop and delete.
- **Conflicts:** a banner while a merge, rebase, cherry-pick or revert is in progress, with Continue, Skip and Abort; mark conflicted files as resolved.
- **Command palette** (Ctrl/Cmd+K) and keyboard shortcuts.
- **Git command log** (Ctrl+`): see every git command Trellis runs, and copy it.
- Live refresh when files change, light/dark/system themes.

[Unreleased]: https://github.com/ziggfreed/trellis/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/ziggfreed/trellis/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ziggfreed/trellis/releases/tag/v0.1.0
