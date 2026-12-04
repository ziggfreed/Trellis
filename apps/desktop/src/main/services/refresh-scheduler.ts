/**
 * Decides WHEN to tell the UI that a repository changed, so file changes
 * never turn into a non-stop stream of refreshes.
 *
 * Each refresh runs a dozen or so git commands, which is cheap once but
 * not many times a second: a build writing to its output folder, an editor
 * saving its cache, or anything that changes files in reaction to git
 * itself could otherwise keep git running constantly and slow the whole
 * computer down. So, per repository:
 *
 * - Debounce: changes are collected until things are quiet for DEBOUNCE_MS
 *   (a `git checkout` touches thousands of files; we report once), but
 *   never held longer than MAX_WAIT_MS, so a file that changes constantly
 *   can't stop other changes from showing.
 * - Rate limit: at most one refresh every `gap` ms, depending on whether
 *   the window is in front (ACTIVE_GAP_MS), visible behind other windows
 *   (BACKGROUND_GAP_MS), or minimised/hidden (no refreshes at all: changes
 *   are remembered and reported once when the window is shown again).
 * - Background tabs: only the tab on screen is refreshed. Changes to other
 *   open repositories are held, like while hidden, and reported in one
 *   go when their tab is opened (`setActiveRepo`). On the home screen,
 *   which lists every open repository, nothing is held.
 * - Backoff: if a repository still refreshes BURST_LIMIT times within
 *   BURST_WINDOW_MS, something keeps changing it; slow down to BURST_GAP_MS
 *   until it has been quiet for CALM_MS, and say so once in the log
 *   (`onBurst`), which helps with bug reports.
 * - Ignored files: when only working-tree files changed, ask git whether
 *   they're all gitignored (`filterIgnored`), and skip the refresh if so.
 * - Refs that didn't move: when a full refresh is only due to ref files
 *   being written (a fetch that found nothing new still rewrites
 *   FETCH_HEAD), ask whether any ref really changed (`refsChanged`), and
 *   refresh just the status if not. Reloading the history can mean a long
 *   `git log` on a big repository.
 *
 * Kept free of Electron so it can be unit tested with fake timers.
 */
import { mergeScopes, type ChangeScope } from './classify-change'

/** Wait for this long without changes before refreshing. */
export const DEBOUNCE_MS = 300
/** ...but never hold changes for longer than this. */
export const MAX_WAIT_MS = 2000
/** Least time between two refreshes of a repository while the window is in front. */
export const ACTIVE_GAP_MS = 1000
/** The same while the window is visible but another app is in front. */
export const BACKGROUND_GAP_MS = 3000
/** The same once a repository has refreshed too often lately (see BURST_LIMIT). */
export const BURST_GAP_MS = 10_000
/** More refreshes than this within BURST_WINDOW_MS counts as a burst. */
export const BURST_LIMIT = 30
export const BURST_WINDOW_MS = 60_000
/** A repository in a burst goes back to normal after this long without changes. */
export const CALM_MS = 3 * BURST_GAP_MS
/** Asking git about more changed files than this isn't worth it: just refresh. */
export const MAX_FILTERED_PATHS = 500

/**
 * How visible the app is:
 * - active: the window is focused.
 * - background: visible, but another app is in front (e.g. on a second monitor).
 * - hidden: minimised or hidden; nobody can see it, so don't refresh at all.
 */
export type Activity = 'active' | 'background' | 'hidden'

export interface RefreshSchedulerOptions {
  /** Tell the UI (and plugins) to refresh. */
  emit: (repoPath: string, scope: 'status' | 'all') => void
  /**
   * Which of `paths` (working-tree files, relative to the repository) git
   * ignores. Optional; without it, every change refreshes.
   */
  filterIgnored?: (repoPath: string, paths: string[]) => Promise<string[]>
  /**
   * Whether the repository's refs (branches, tags, HEAD) changed since this
   * was last asked. Optional; without it, ref changes always refresh everything.
   */
  refsChanged?: (repoPath: string) => Promise<boolean>
  /** Called once when a repository starts refreshing unusually often. */
  onBurst?: (repoPath: string, refreshes: number) => void
  /** The clock (tests pass a fake one). */
  now?: () => number
}

interface Pending {
  scope: ChangeScope
  /** Changed working-tree files, if every change so far was one (see `filterable`). */
  paths: Set<string>
  /**
   * True while everything collected is a working-tree file we know the
   * path of, so asking git whether they're ignored can rule the refresh
   * out. Anything else (a .git change, a forced refresh, too many files)
   * makes this false: refresh regardless.
   */
  filterable: boolean
  /**
   * True while every "all" change collected was only about refs (see
   * `add`), so a check that no ref moved can turn it into a status refresh.
   */
  refsOnly: boolean
  /** When the first of these changes arrived (for MAX_WAIT_MS). */
  firstAt: number
}

interface RepoState {
  pending: Pending | null
  timer: NodeJS.Timeout | null
  /** A refresh is being decided (git is checking ignored files). */
  busy: boolean
  /** When refreshes were last emitted (within BURST_WINDOW_MS), oldest first. */
  history: number[]
  /** In a burst: onBurst was called and the repository hasn't been quiet for CALM_MS since. */
  inBurst: boolean
}

export class RefreshScheduler {
  private readonly repos = new Map<string, RepoState>()
  private activity: Activity = 'active'
  /** The repository in the tab on screen, or null on the home screen (see setActiveRepo). */
  private activeRepo: string | null = null
  private readonly now: () => number

  constructor(private readonly options: RefreshSchedulerOptions) {
    this.now = options.now ?? Date.now
  }

  /**
   * Note a change. `paths` are the working-tree files that changed, or null
   * if the change isn't (only) about such files, e.g. a ref changed or a
   * refresh is wanted whatever happened. `refsOnly` marks an "all" change
   * that can only mean refs moved (see Pending.refsOnly).
   */
  add(
    repoPath: string,
    scope: 'status' | 'all',
    paths: readonly string[] | null,
    refsOnly = false,
  ): void {
    const repo = this.repo(repoPath)
    const last = repo.history.at(-1)
    if (repo.inBurst && !repo.pending && last !== undefined && this.now() - last >= CALM_MS) {
      // Quiet for a while: whatever kept changing it has stopped.
      repo.inBurst = false
      repo.history = []
    }
    const pending = repo.pending ?? {
      scope: null,
      paths: new Set<string>(),
      filterable: true,
      refsOnly: true,
      firstAt: this.now(),
    }
    pending.scope = mergeScopes(pending.scope, scope)
    if (scope === 'all' && !refsOnly) pending.refsOnly = false
    if (paths === null || scope === 'all') pending.filterable = false
    else if (pending.filterable) {
      for (const path of paths) pending.paths.add(path)
      if (pending.paths.size > MAX_FILTERED_PATHS) pending.filterable = false
    }
    // Once unfilterable, the paths aren't needed: don't let them pile up.
    if (!pending.filterable) pending.paths.clear()
    repo.pending = pending
    this.schedule(repoPath, repo)
  }

  /** The app became more or less visible. Showing it again reports what was held back. */
  setActivity(activity: Activity): void {
    if (activity === this.activity) return
    this.activity = activity
    for (const [path, repo] of this.repos) {
      if (this.held(path)) this.clearTimer(repo)
      else this.schedule(path, repo)
    }
  }

  /**
   * The tab on screen changed (null: the home screen). Other repositories'
   * changes are held until their tab is opened; the newly opened one's
   * held changes are reported straight away.
   */
  setActiveRepo(repoPath: string | null): void {
    if (repoPath === this.activeRepo) return
    this.activeRepo = repoPath
    for (const [path, repo] of this.repos) {
      if (this.held(path)) this.clearTimer(repo)
      else this.schedule(path, repo)
    }
  }

  /** Whether a repository's changes are being held (window hidden, or its tab isn't on screen). */
  private held(repoPath: string): boolean {
    if (this.activity === 'hidden') return true
    return this.activeRepo !== null && repoPath !== this.activeRepo
  }

  /** Forget a repository (it was closed). */
  forget(repoPath: string): void {
    const repo = this.repos.get(repoPath)
    if (repo) this.clearTimer(repo)
    this.repos.delete(repoPath)
  }

  dispose(): void {
    for (const path of [...this.repos.keys()]) this.forget(path)
  }

  private repo(repoPath: string): RepoState {
    let repo = this.repos.get(repoPath)
    if (!repo) {
      repo = { pending: null, timer: null, busy: false, history: [], inBurst: false }
      this.repos.set(repoPath, repo)
    }
    return repo
  }

  /** Least time between refreshes right now, for this repository. */
  private gap(repo: RepoState): number {
    const now = this.now()
    repo.history = repo.history.filter((time) => now - time < BURST_WINDOW_MS)
    if (repo.inBurst || repo.history.length >= BURST_LIMIT) return BURST_GAP_MS
    return this.activity === 'active' ? ACTIVE_GAP_MS : BACKGROUND_GAP_MS
  }

  /** (Re)start the timer for a repository's pending changes. */
  private schedule(repoPath: string, repo: RepoState): void {
    this.clearTimer(repo)
    // Held (hidden, or a background tab): keep the changes for later. Busy: the
    // refresh being decided schedules again when it's done.
    if (!repo.pending || repo.busy || this.held(repoPath)) return
    const now = this.now()
    const quiet = Math.min(now + DEBOUNCE_MS, repo.pending.firstAt + MAX_WAIT_MS)
    const last = repo.history.at(-1)
    const allowed = last === undefined ? now : last + this.gap(repo)
    const delay = Math.max(quiet, allowed) - now
    repo.timer = setTimeout(() => void this.fire(repoPath, repo), Math.max(0, delay))
  }

  private async fire(repoPath: string, repo: RepoState): Promise<void> {
    repo.timer = null
    const pending = repo.pending
    if (!pending?.scope) return
    repo.pending = null
    repo.busy = true
    try {
      if (await this.onlyIgnored(repoPath, pending)) return
      const scope = (await this.refsStill(repoPath, pending)) ? 'status' : pending.scope
      // The repository may have been closed while git was checking.
      if (this.repos.get(repoPath) !== repo) return
      this.record(repoPath, repo)
      this.options.emit(repoPath, scope)
    } finally {
      repo.busy = false
      if (this.repos.get(repoPath) === repo) this.schedule(repoPath, repo)
    }
  }

  /** True if every pending change is to a file git ignores. */
  private async onlyIgnored(repoPath: string, pending: Pending): Promise<boolean> {
    const filter = this.options.filterIgnored
    if (!filter || !pending.filterable || pending.paths.size === 0) return false
    try {
      const paths = [...pending.paths]
      const ignored = new Set(await filter(repoPath, paths))
      return paths.every((path) => ignored.has(path))
    } catch {
      return false // couldn't ask git: refresh to be safe
    }
  }

  /** True if a full refresh is only due to refs, and none of them actually moved. */
  private async refsStill(repoPath: string, pending: Pending): Promise<boolean> {
    const check = this.options.refsChanged
    if (!check || pending.scope !== 'all' || !pending.refsOnly) return false
    try {
      return !(await check(repoPath))
    } catch {
      return false // couldn't tell: refresh everything to be safe
    }
  }

  /** Remember that a refresh happened, and report the start of a burst once. */
  private record(repoPath: string, repo: RepoState): void {
    repo.history.push(this.now())
    const count = repo.history.filter((time) => this.now() - time < BURST_WINDOW_MS).length
    if (count >= BURST_LIMIT && !repo.inBurst) {
      repo.inBurst = true
      this.options.onBurst?.(repoPath, count)
    }
  }

  private clearTimer(repo: RepoState): void {
    if (repo.timer) clearTimeout(repo.timer)
    repo.timer = null
  }
}
