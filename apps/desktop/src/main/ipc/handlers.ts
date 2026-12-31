/**
 * Implementations of every IPC call defined in src/shared/ipc.ts.
 *
 * The `IpcHandlers` type forces this object to have exactly one function per
 * channel, with the right argument and result types. If you add a channel to
 * the contract, TypeScript will point you here.
 *
 * Arguments come from the renderer, so validate them first (see ./validate.ts).
 */
import { basename, join, relative, resolve } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { release } from 'node:os'
import { app, dialog, ipcMain, safeStorage, shell, BrowserWindow } from 'electron'
import * as git from '@trellis/git'
import {
  IPC_CHANNELS,
  type CreateRepoResult,
  type IpcArgs,
  type IpcChannel,
  type IpcEvent,
  type IpcEvents,
  type IpcResult,
} from '@shared/ipc'
import type { SettingsStore } from '../services/settings-store'
import { RepoWatcher } from '../services/repo-watcher'
import { cancelOperation, endOperation, startOperation } from '../services/operations'
import { getLogPage, keepLogReaders } from '../services/log-cache'
import { CommandLog } from '../services/command-log'
import { AppLog } from '../services/app-log'
import { buildDiagnostics } from '../services/diagnostics'
import { interactive, onBusy, onSlowWait } from '../services/repo-queue'
import { AutoFetcher } from '../services/auto-fetch'
import { RepoUpkeep } from '../services/repo-upkeep'
import type { Activity } from '../services/refresh-scheduler'
import { ActivityTracker } from '../services/activity-tracker'
import { InFlight, isReadChannel } from '../services/in-flight'
import { openEditor, openTerminal } from '../services/external-apps'
import { AskpassServer } from '../services/askpass'
import { askUser, cancelAllPrompts } from '../services/auth-prompts'
import { createWriteHandlers } from './write-handlers'
import { createToolHandlers } from './tool-handlers'
import { createContentHandlers } from './content-handlers'
import { createPluginService } from '../plugins/plugin-ipc'
import { createAiService } from '../ai/ai-ipc'
import { SecretStore, safeStorageEncryptor } from '../services/secret-store'
import { Updater } from '../services/updater'
import { APP_VERSION } from '../app-version'
import { scanForRepos } from '../services/scan-repos'
import { createLimiter } from '../services/limit'
import {
  assertDiffTarget,
  assertFileInRepo,
  assertPage,
  assertAbsolutePath,
  assertCommitFilter,
  assertScope,
  assertOrder,
  assertSha,
  assertString,
  assertStringArray,
  assertRefArg,
  assertTimelineRange,
} from './validate'

type IpcHandlers = {
  [C in IpcChannel]: (...args: IpcArgs<C>) => Promise<IpcResult<C>> | IpcResult<C>
}

/** Send an event to every open window. */
/**
 * At most 4 home-screen status summaries at once: the home screen asks for
 * every listed repository together, and dozens of git processes starting at
 * the same moment made scrolling stutter (see services/limit.ts).
 */
const limitSummaries = createLimiter(4)

export function sendToAllWindows<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(event, payload)
}

/**
 * Older timeline periods, so a refresh only re-reads the newest one (see
 * TimelineCache in @trellis/git).
 */
const timelineCache = new git.TimelineCache()

/** Turn a successfully created repo folder into a tab, or explain what went wrong. */
async function toCreateResult(dir: string): Promise<CreateRepoResult> {
  const root = await git.getRepoRoot(dir)
  return root
    ? { ok: true, repo: { path: root, name: basename(root) } }
    : { ok: false, message: `${dir} is not a git repository.` }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createHandlers(
  settings: SettingsStore,
  watcher: RepoWatcher,
  commandLog: CommandLog,
  autoFetcher: AutoFetcher,
  plugins: ReturnType<typeof createPluginService>,
  ai: ReturnType<typeof createAiService>,
  updater: Updater,
  appLog: AppLog,
  upkeep: RepoUpkeep,
): IpcHandlers {
  return {
    ...plugins.handlers,
    ...ai.handlers,
    ...createToolHandlers(),
    ...createContentHandlers((operationId, phase, percent) =>
      sendToAllWindows('operation:progress', { operationId, phase, percent }),
    ),
    ...createWriteHandlers(commandLog, (operationId, phase, percent) =>
      sendToAllWindows('operation:progress', { operationId, phase, percent }),
    ),

    'app:getInfo': () => ({ version: APP_VERSION, platform: process.platform }),

    // --- Diagnostics (main/services/app-log.ts) ---------------------------------
    'app:logError': (message) => {
      assertString(message, 'message')
      appLog.error(`UI: ${message}`)
    },
    'app:getDiagnostics': async () => {
      const installation = await git.checkGitInstallation().catch(() => null)
      return buildDiagnostics({
        appVersion: APP_VERSION,
        versions: process.versions,
        os: { platform: process.platform, release: release(), arch: process.arch },
        git:
          installation === null
            ? 'unknown (the check failed)'
            : installation.status === 'not-installed'
              ? 'not installed'
              : `${installation.version.major}.${installation.version.minor}.${installation.version.patch}${installation.status === 'too-old' ? ' (too old)' : ''}`,
        openRepos: settings.get().openTabs.length,
        log: await appLog.tail(200),
      })
    },
    'app:openLogFolder': async () => {
      await mkdir(appLog.dir, { recursive: true })
      const problem = await shell.openPath(appLog.dir)
      if (problem) throw new Error(problem)
    },

    'git:checkInstallation': () => git.checkGitInstallation(),

    'update:getStatus': () => updater.getStatus(),
    'update:check': () => updater.check(),
    'update:install': () => updater.install(),

    'git:getIdentity': (repo) => {
      if (repo !== null) assertString(repo, 'repo')
      return git.getGitIdentity(repo)
    },

    'git:setIdentity': async (name, email, repo) => {
      assertString(name, 'name')
      assertString(email, 'email')
      if (!name.trim() || !email.trim()) throw new Error('Enter both a name and an email.')
      if (repo != null) {
        assertAbsolutePath(repo, 'repo')
        await git.setRepoGitIdentity(repo, name.trim(), email.trim())
      } else {
        await git.setGlobalGitIdentity(name.trim(), email.trim())
      }
    },

    'git:clearRepoIdentity': async (repo) => {
      assertAbsolutePath(repo, 'repo')
      await git.clearRepoGitIdentity(repo)
    },

    'settings:get': () => settings.get(),
    'settings:update': (patch) => {
      if (typeof patch !== 'object' || patch === null) {
        throw new TypeError('patch must be an object')
      }
      const before = settings.get()
      let updated = settings.update(patch)
      if ('autoFetchMinutes' in patch) autoFetcher.configure(updated.autoFetchMinutes)
      // Keep nested settings whole when a patch only sends some fields.
      if ('ai' in patch) updated = settings.update({ ai: { ...before.ai, ...patch.ai } })
      // Plugins can follow which repository is open, and only the tab on
      // screen is refreshed and fetched in the background.
      if (updated.activeTab !== before.activeTab) {
        plugins.manager.activeRepoChanged(updated.activeTab)
        watcher.setActiveRepo(updated.activeTab)
        autoFetcher.setActiveRepo(updated.activeTab)
        if (updated.activeTab) void upkeep.repoOpened(updated.activeTab)
      }
      // Plugin settings are edited in Settings > Plugins; pass on the new values.
      if ('pluginSettings' in patch) {
        for (const id of Object.keys(updated.pluginSettings)) plugins.manager.settingsChanged(id)
      }
      return updated
    },

    'dialog:pickFolder': async (options) => {
      const window = BrowserWindow.getFocusedWindow()
      const dialogOptions = {
        title: options?.title ?? 'Choose folder',
        properties: ['openDirectory' as const, 'createDirectory' as const],
      }
      const result = window
        ? await dialog.showOpenDialog(window, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },

    'repo:resolve': async (path) => {
      assertString(path, 'path')
      if (!existsSync(path)) return { ok: false, reason: 'not-found', path }
      const root = await git.getRepoRoot(path)
      if (!root) return { ok: false, reason: 'not-a-repo', path }
      return { ok: true, repo: { path: root, name: basename(root) } }
    },

    'repo:scanFolder': (folder) => {
      assertAbsolutePath(folder, 'folder')
      return scanForRepos(folder, git.getRepoRoot)
    },

    'repo:showInFolder': async (path) => {
      assertString(path, 'path')
      const error = await shell.openPath(path)
      if (error) throw new Error(error)
    },

    'repo:openFile': async (path, file) => {
      assertString(path, 'path')
      assertString(file, 'file')
      // Only open files inside the repository.
      const full = resolve(path, file)
      if (relative(path, full).startsWith('..')) throw new Error('File is outside the repository')
      const error = await shell.openPath(full)
      if (error) throw new Error(error)
    },

    'shell:openTerminal': (path) => {
      assertString(path, 'path')
      return openTerminal(path)
    },

    'shell:openEditor': (path, file) => {
      assertString(path, 'path')
      if (file !== undefined) assertFileInRepo(path, file)
      return openEditor(path, file, settings.get().editorCommand)
    },

    'repo:setWatched': (paths) => {
      assertStringArray(paths, 'paths')
      watcher.setWatched(paths)
      keepLogReaders(paths)
    },

    'repo:getStatus': (path) => {
      assertString(path, 'path')
      // Timed, so a status slowed down by touched files leads to an index
      // refresh in the background (see repo-upkeep.ts).
      return git.getStatusTimed(path).then(({ status, gitMs }) => {
        upkeep.noteStatus(path, gitMs)
        return status
      })
    },

    'repo:getSummary': (path) => {
      assertString(path, 'path')
      return limitSummaries(() => git.getStatusSummary(path))
    },

    'repo:getLog': (path, page) => {
      assertString(path, 'path')
      assertPage(page)
      assertScope(page.scope)
      assertOrder(page.order)
      return getLogPage(path, page.scope, page.skip, page.limit, page.order)
    },

    'repo:findCommits': (path, filter, scope, order) => {
      assertString(path, 'path')
      assertCommitFilter(filter)
      assertScope(scope)
      assertOrder(order)
      return git.findCommits(path, filter, { scope, ...(order ? { order } : {}) })
    },

    'repo:getRefs': (path) => {
      assertString(path, 'path')
      return git.getRefs(path)
    },

    'repo:getTimeline': (path, range) => {
      assertString(path, 'path')
      assertTimelineRange(range)
      return timelineCache.get(path, range)
    },

    'repo:getBranchActivity': (path) => {
      assertString(path, 'path')
      return git.getBranchActivity(path)
    },

    'repo:getAheadBehind': (path, base, heads) => {
      assertString(path, 'path')
      assertRefArg(base, 'base')
      assertStringArray(heads, 'heads')
      for (const head of heads) assertRefArg(head, 'head')
      return git.getAheadBehind(path, base, heads)
    },

    'repo:getRemotes': (path) => {
      assertString(path, 'path')
      return git.getRemotes(path)
    },

    'repo:getStashes': (path) => {
      assertString(path, 'path')
      return git.getStashes(path)
    },

    'repo:getCommit': (path, sha) => {
      assertString(path, 'path')
      assertSha(sha, 'sha')
      return interactive(() => git.getCommitDetails(path, sha))
    },

    'repo:getCommitStats': (path, shas) => {
      assertString(path, 'path')
      assertStringArray(shas, 'shas')
      for (const sha of shas) assertSha(sha, 'sha')
      return git.getCommitStats(path, shas)
    },

    'repo:getFileDiff': (path, target) => {
      assertString(path, 'path')
      assertDiffTarget(target)
      return interactive(() => git.getFileDiffContents(path, target))
    },

    'repo:clone': async (operationId, url, targetDir, choices) => {
      assertString(operationId, 'operationId')
      assertString(url, 'url')
      assertString(targetDir, 'targetDir')
      const branch = choices?.branch
      if (branch !== undefined) assertString(branch, 'branch')
      if (existsSync(targetDir) && readdirSync(targetDir).length > 0) {
        return { ok: false, message: `${targetDir} already exists and is not empty.` }
      }
      const signal = startOperation(operationId)
      try {
        await git.cloneRepository(url, targetDir, {
          signal,
          branch,
          recurseSubmodules: choices?.recurseSubmodules === true,
          onProgress: (progress) =>
            sendToAllWindows('operation:progress', { operationId, ...progress }),
        })
        return await toCreateResult(targetDir)
      } catch (error) {
        if (signal.aborted) return { ok: false, message: 'Clone cancelled.' }
        return { ok: false, message: errorMessage(error) }
      } finally {
        endOperation(operationId)
      }
    },

    'repo:listRemoteBranches': (url) => {
      assertString(url, 'url')
      return git.listRemoteBranches(url)
    },

    'repo:init': async (dir) => {
      assertString(dir, 'dir')
      if (existsSync(join(dir, '.git'))) {
        return { ok: false, message: `${dir} is already a git repository.` }
      }
      try {
        await git.initRepository(dir)
        return await toCreateResult(dir)
      } catch (error) {
        return { ok: false, message: errorMessage(error) }
      }
    },

    'operation:cancel': (operationId) => {
      assertString(operationId, 'operationId')
      cancelOperation(operationId)
    },
  }
}

/** Things started at launch that must be stopped when the app quits. */
export interface IpcServices {
  watcher: RepoWatcher
  /**
   * How visible the window is (see refresh-scheduler.ts). Background work
   * slows down when it's behind other apps and stops while it's hidden.
   */
  setActivity: (activity: Activity) => void
  /** Write a line to the diagnostics log (app-log.ts). */
  log: (message: string) => void
  /** The computer is going to sleep: pause background work (see activity-tracker.ts). */
  suspend: () => void
  /** The computer woke up: resume background work once it has settled. */
  resume: () => void
  dispose: () => void
}

/**
 * Connect every handler to Electron's `ipcMain` and start the services they
 * use: the file watcher, the git command log, and the askpass server that
 * lets git ask the user for passwords. Call once at start-up.
 */
export async function registerIpcHandlers(settings: SettingsStore): Promise<IpcServices> {
  const secrets = new SecretStore(app.getPath('userData'), safeStorageEncryptor(safeStorage))
  const plugins = createPluginService(settings, secrets)
  const ai = createAiService(settings, secrets)
  const updater = new Updater(
    () => settings.get().checkForUpdates,
    (status) => sendToAllWindows('update:status', status),
  )
  // The log file for bug reports: failed git commands, handler errors,
  // main-process errors and errors the UI reports (see app-log.ts).
  const appLog = new AppLog(join(app.getPath('userData'), 'logs'))
  const watcher = new RepoWatcher(
    (path, scope) => {
      sendToAllWindows('repo:changed', { path, scope })
      plugins.manager.repoChanged(path)
    },
    {
      filterIgnored: (path, files) =>
        git.withGitContext({ purpose: 'change check' }, () => git.ignoredPaths(path, files)),
      refsState: (path) =>
        git.withGitContext({ purpose: 'change check' }, () => git.refsState(path)),
      log: (message) => appLog.warn(message),
      // Something keeps changing this repository; worth knowing in a bug report.
      onBurst: (path, count) =>
        appLog.warn(
          `${path} changed ${count} times in a minute; refreshing it less often until it calms down`,
        ),
    },
  )
  appLog.info(
    `Trellis ${APP_VERSION} started (Electron ${process.versions.electron}, ${process.platform} ${release()} ${process.arch})`,
  )
  // A monitor only observes: Electron's own handling of a crash is unchanged.
  process.on('uncaughtExceptionMonitor', (error) => appLog.error('Uncaught exception', error))
  process.on('unhandledRejection', (reason) => appLog.error('Unhandled promise rejection', reason))

  const commandLog = new CommandLog((entry) => {
    sendToAllWindows('git:command', entry)
    if (entry.error === 'cancelled') {
      // Trellis stopped it (e.g. a background fetch making way for a pull): not a problem.
      appLog.info(`git ${entry.args.join(' ')} was cancelled (in ${entry.cwd})`)
    } else if (entry.error) {
      appLog.warn(
        `git ${entry.args.join(' ')} failed (exit ${entry.exitCode ?? 'none'}, in ${entry.cwd}): ${entry.error}`,
      )
    }
  })
  onBusy((notice) => sendToAllWindows('repo:busy', notice))
  onSlowWait(({ repoPath, label, waitedMs }) =>
    appLog.info(
      `${label ?? 'An operation'} in ${repoPath} waited ${(waitedMs / 1000).toFixed(1)} s for earlier operations to finish`,
    ),
  )
  git.onGitBacklog((queued) =>
    appLog.warn(`${queued} git commands are waiting to run; git can't keep up right now`),
  )

  // The helper scripts must be real files git can run, so they live in the
  // user data folder rather than inside the app package.
  const askpass = new AskpassServer(join(app.getPath('userData'), 'askpass'), (prompt) =>
    askUser(prompt, (payload) => {
      const windows = BrowserWindow.getAllWindows()
      for (const window of windows) window.webContents.send('auth:prompt', payload)
      return windows.length > 0
    }),
  )
  try {
    git.setGitEnvironment(await askpass.start())
  } catch (error) {
    // Without it, git falls back to saved credentials only; everything else works.
    console.warn('Could not start the credential prompt helper:', error)
  }

  const autoFetcher = new AutoFetcher(
    () => watcher.watchedPaths,
    // A fetch only changes remote branches and tags: if none moved, the
    // history needn't reload (see RefreshScheduler's refsChanged).
    (path) => watcher.notify(path, 'all', true),
    (message) => appLog.warn(message),
  )
  const activity = new ActivityTracker(
    (current) => {
      watcher.setActivity(current)
      autoFetcher.setPaused(current === 'hidden')
      if (current === 'active') watcher.windowFocused()
      plugins.manager.visibilityChanged(current !== 'hidden')
    },
    () => {
      // File watching may have quietly stopped while asleep: start it afresh.
      watcher.restart()
      appLog.info(
        `Resumed after sleep: ${git.runningGitProcesses()} git processes running, ` +
          `${watcher.watchedPaths.length} repositories open, file watcher ${watcher.state}`,
      )
    },
  )
  autoFetcher.configure(settings.get().autoFetchMinutes)
  // The tab that was open last time (settings:update keeps these up to date).
  watcher.setActiveRepo(settings.get().activeTab)
  autoFetcher.setActiveRepo(settings.get().activeTab)
  const upkeep = new RepoUpkeep(git, (message) => appLog.info(message))
  // After any successful fetch or pull (the user's, a background one or a
  // plugin's), add the new commits to the commit-graph (see repo-upkeep.ts).
  git.onGitCommand((event) => {
    const command = event.args[0]
    if (event.exitCode === 0 && (command === 'fetch' || command === 'pull')) {
      void upkeep.fetched(event.cwd)
    }
  })
  const lastTab = settings.get().activeTab
  if (lastTab) void upkeep.repoOpened(lastTab)

  const handlers = createHandlers(
    settings,
    watcher,
    commandLog,
    autoFetcher,
    plugins,
    ai,
    updater,
    appLog,
    upkeep,
  )
  // Identical read requests made while one is running share its answer
  // (see in-flight.ts), so repeated refreshes don't pile up git processes.
  const inFlight = new InFlight()
  for (const channel of IPC_CHANNELS) {
    const handler = handlers[channel] as (...args: unknown[]) => unknown
    const shared = isReadChannel(channel)
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => {
      try {
        return await (shared
          ? inFlight.run(channel, args, async () => handler(...args))
          : handler(...args))
      } catch (error) {
        // Logged here once for every channel, then passed on to the UI as before.
        appLog.error(`${channel} failed`, error)
        throw error
      }
    })
  }

  // Load plugins in the background; the UI asks for their state when it's ready.
  void plugins.manager.start().catch((error) => console.error('Could not start plugins:', error))
  void updater.start().catch((error) => console.error('Could not start the updater:', error))

  return {
    watcher,
    setActivity: (current) => activity.setWindow(current),
    log: (message) => appLog.warn(message),
    suspend: () => {
      appLog.info(
        `Going to sleep: ${git.runningGitProcesses()} git processes running, file watcher ${watcher.state}`,
      )
      activity.suspend()
    },
    resume: () => activity.resume(),
    dispose: () => {
      activity.dispose()
      void plugins.manager.dispose()
      plugins.dispose()
      ai.dispose()
      updater.dispose()
      watcher.dispose()
      autoFetcher.dispose()
      commandLog.dispose()
      askpass.close()
      cancelAllPrompts()
    },
  }
}
