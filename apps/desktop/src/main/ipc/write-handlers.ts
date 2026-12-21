/**
 * IPC handlers for operations that CHANGE a repository (staging, commits,
 * branches, stashes, tags, fetch/pull/push...).
 *
 * Every write runs through `runExclusive`, so two writes to the same
 * repository never overlap (see services/repo-queue.ts). Most are also
 * recorded in the operation log so they can be undone (`recorded`, see
 * packages/git/src/oplog.ts). Not recorded: stashes (they keep their own
 * history), and fetch/push (they change remotes, which undo can't reach). Long remote
 * operations report progress as 'operation:progress' events and can be
 * cancelled with 'operation:cancel'.
 *
 * Arguments come from the UI, so each handler validates them first.
 */
import { basename } from 'node:path'
import * as git from '@trellis/git'
import type { CheckoutTarget, IpcArgs, IpcChannel, IpcResult } from '@shared/ipc'
import { interactive, runExclusive } from '../services/repo-queue'
import { endOperation, startOperation } from '../services/operations'
import { respond } from '../services/auth-prompts'
import type { CommandLog } from '../services/command-log'
import {
  assertCheckoutTarget,
  assertFileInRepo,
  assertAbsolutePath,
  assertIndex,
  assertOneOf,
  assertPushRequest,
  assertRebaseBase,
  assertRebasePlan,
  assertRefArg,
  assertSha,
  assertString,
  assertStringArray,
} from './validate'

type Handlers = {
  [C in IpcChannel]?: (...args: IpcArgs<C>) => Promise<IpcResult<C>> | IpcResult<C>
}

/**
 * Run a write operation through the queue AND record it for undo.
 * `changes`:
 * - true if the operation can change tracked files (then they are
 *   snapshotted too; git leaves untracked files alone in these),
 * - 'untracked' if it can also delete untracked files (discarding, stashing
 *   them away): the snapshot is the only copy of those, so save them too,
 * - false if it only changes refs or the index,
 * - 'index' if it can only change the index (staging), recorded more cheaply.
 */
function recorded<T>(
  path: string,
  label: string,
  changes: boolean | 'untracked' | 'index',
  task: () => Promise<T>,
): Promise<T> {
  const options = {
    worktree: changes === true || changes === 'untracked',
    untracked: changes === 'untracked',
    indexOnly: changes === 'index',
  }
  return runExclusive(path, () => git.recordOperation(path, label, options, task), label)
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Check out a branch, remote branch (as a local one) or commit. */
function checkout(path: string, target: CheckoutTarget): Promise<void> {
  if (target.kind === 'branch') return git.checkoutBranch(path, target.name)
  if (target.kind === 'remote-branch')
    return git.checkoutRemoteBranch(path, target.name, target.localName)
  return git.checkoutCommit(path, target.sha)
}

/** How to name a checkout target in messages and the stash. */
const targetName = (target: CheckoutTarget) =>
  target.kind === 'commit'
    ? target.sha.slice(0, 7)
    : target.kind === 'branch'
      ? target.name
      : target.localName

/**
 * The commit a checkout would land on, for predicting a stash switch: a
 * remote branch whose local branch already exists switches to that local one.
 */
async function checkoutCommitish(path: string, target: CheckoutTarget): Promise<string> {
  if (target.kind === 'commit') return target.sha
  if (target.kind === 'branch') return `refs/heads/${target.name}`
  const local = await git.runGit(
    ['rev-parse', '--verify', '-q', `refs/heads/${target.localName}`],
    {
      cwd: path,
      okExitCodes: [0, 1],
    },
  )
  return local.exitCode === 0 ? `refs/heads/${target.localName}` : `refs/remotes/${target.name}`
}

/** Send progress for a long operation to the UI. */
export type ProgressSender = (operationId: string, phase: string, percent: number) => void

/** Run a remote operation with progress reporting and cancellation. */
export async function remoteOperation<T>(
  operationId: string,
  repoPath: string,
  sendProgress: ProgressSender,
  run: (options: git.RemoteOptions) => Promise<T>,
): Promise<T> {
  assertString(operationId, 'operationId')
  assertString(repoPath, 'path')
  const signal = startOperation(operationId)
  try {
    return await runExclusive(repoPath, () =>
      run({ signal, onProgress: (p) => sendProgress(operationId, p.phase, p.percent) }),
    )
  } finally {
    endOperation(operationId)
  }
}

export function createWriteHandlers(commandLog: CommandLog, sendProgress: ProgressSender) {
  return {
    // --- Staging and committing ---------------------------------------------
    'repo:stage': (path, files) => {
      assertString(path, 'path')
      assertStringArray(files, 'files')
      return recorded(path, `Stage ${plural(files.length, 'file')}`, 'index', () =>
        git.stageFiles(path, files),
      )
    },

    'repo:unstage': (path, files) => {
      assertString(path, 'path')
      assertStringArray(files, 'files')
      return recorded(path, `Unstage ${plural(files.length, 'file')}`, 'index', () =>
        git.unstageFiles(path, files),
      )
    },

    'repo:swapStaged': (path, files) => {
      assertString(path, 'path')
      if (!files || typeof files !== 'object')
        throw new TypeError('files must be { stage, unstage }')
      assertStringArray(files.stage, 'files.stage')
      assertStringArray(files.unstage, 'files.unstage')
      for (const file of [...files.stage, ...files.unstage]) assertFileInRepo(path, file)
      return recorded(path, 'Swap staged and unstaged', 'index', () =>
        git.swapStaged(path, { stage: files.stage, unstage: files.unstage }),
      )
    },

    'repo:discard': (path, files) => {
      assertString(path, 'path')
      if (!Array.isArray(files)) throw new TypeError('files must be an array')
      for (const file of files) assertString(file?.path, 'file.path')
      return recorded(path, `Discard changes to ${plural(files.length, 'file')}`, 'untracked', () =>
        git.discardFiles(
          path,
          files.map((f) => ({ path: f.path, untracked: f.untracked === true })),
        ),
      )
    },

    'repo:discardAll': (path, files) => {
      assertString(path, 'path')
      assertStringArray(files, 'files')
      for (const file of files) assertFileInRepo(path, file)
      return recorded(
        path,
        `Discard all changes to ${plural(files.length, 'file')}`,
        // New files are unstaged, then deleted (see discardAllChanges).
        'untracked',
        () => git.discardAllChanges(path, files),
      )
    },

    'repo:getFilePatch': (path, file, area) => {
      assertString(path, 'path')
      assertString(file, 'file')
      assertOneOf(area, ['staged', 'unstaged', 'untracked'] as const, 'area')
      return interactive(() => git.getFilePatch(path, file, area))
    },

    'repo:applyPatch': (path, patch, action) => {
      assertString(path, 'path')
      assertString(patch, 'patch')
      assertOneOf(action, ['stage', 'unstage', 'discard'] as const, 'action')
      const labels = { stage: 'Stage lines', unstage: 'Unstage lines', discard: 'Discard lines' }
      return recorded(path, labels[action], action === 'discard' ? true : 'index', () =>
        git.applyPatch(path, patch, action),
      )
    },

    'repo:commit': (path, message, options) => {
      assertString(path, 'path')
      if (typeof message !== 'string') throw new TypeError('message must be a string')
      const amend = options?.amend === true
      const summary = message.trim().split('\n')[0] ?? ''
      return recorded(path, `${amend ? 'Amend' : 'Commit'} “${summary}”`, false, () =>
        git.commit(path, message, { amend }),
      )
    },

    'repo:getHeadMessage': (path) => {
      assertString(path, 'path')
      return git.getHeadMessage(path)
    },

    'repo:getRecentMessages': (path) => {
      assertString(path, 'path')
      return git.getRecentMessages(path)
    },

    // --- Branches and history -----------------------------------------------
    'repo:createBranch': (path, name, options) => {
      assertString(path, 'path')
      assertRefArg(name, 'name')
      if (options?.startPoint !== undefined) assertRefArg(options.startPoint, 'startPoint')
      return recorded(path, `Create branch ${name}`, options?.checkout === true, () =>
        git.createBranch(path, name, {
          checkout: options?.checkout === true,
          ...(options?.startPoint ? { startPoint: options.startPoint } : {}),
        }),
      )
    },

    'repo:checkout': (path, target) => {
      assertString(path, 'path')
      assertCheckoutTarget(target)
      const label =
        target.kind === 'commit'
          ? `Check out ${target.sha.slice(0, 7)}`
          : `Check out ${target.kind === 'branch' ? target.name : target.localName}`
      return recorded(path, label, true, () => checkout(path, target))
    },

    'repo:planStashSwitch': async (path, target) => {
      assertString(path, 'path')
      assertCheckoutTarget(target)
      return git.planStashSwitch(path, await checkoutCommitish(path, target))
    },

    'repo:stashSwitch': (path, target, reapply) => {
      assertString(path, 'path')
      assertCheckoutTarget(target)
      const name = targetName(target)
      // Stashes untracked files too (--include-untracked), so save them for undo.
      return recorded(path, `Stash changes and switch to ${name}`, 'untracked', () =>
        git.stashSwitch(path, () => checkout(path, target), {
          reapply: reapply === true,
          message: `Changes put aside to switch to ${name}`,
        }),
      )
    },

    'repo:moveBranch': (path, name, target) => {
      assertString(path, 'path')
      assertRefArg(name, 'name')
      assertRefArg(target, 'target')
      return recorded(path, `Move ${name}`, false, () => git.moveBranch(path, name, target))
    },

    'repo:renameBranch': (path, from, to) => {
      assertString(path, 'path')
      assertRefArg(from, 'from')
      assertRefArg(to, 'to')
      return recorded(path, `Rename ${from} to ${to}`, false, () =>
        git.renameBranch(path, from, to),
      )
    },

    'repo:setUpstream': (path, branch, upstream) => {
      assertString(path, 'path')
      assertRefArg(branch, 'branch')
      if (upstream !== null) assertRefArg(upstream, 'upstream')
      // Only branch config changes (no commits or refs), so there's nothing
      // for undo to restore: run it without recording an operation.
      return runExclusive(path, () => git.setUpstream(path, branch, upstream))
    },

    'repo:deleteBranch': (path, name, force) => {
      assertString(path, 'path')
      assertRefArg(name, 'name')
      return recorded(path, `Delete branch ${name}`, false, () =>
        git.deleteBranch(path, name, force === true),
      )
    },

    'repo:merge': (path, ref, options) => {
      assertString(path, 'path')
      assertRefArg(ref, 'ref')
      return recorded(path, `Merge ${ref}`, true, () =>
        git.merge(path, ref, { noFastForward: options?.noFastForward === true }),
      )
    },

    'repo:rebase': (path, onto) => {
      assertString(path, 'path')
      assertRefArg(onto, 'onto')
      return recorded(path, `Rebase onto ${onto}`, true, () => git.rebase(path, onto))
    },

    'repo:cherryPick': (path, sha) => {
      assertString(path, 'path')
      assertSha(sha, 'sha')
      return recorded(path, `Cherry-pick ${sha.slice(0, 7)}`, true, () => git.cherryPick(path, sha))
    },

    'repo:revert': (path, sha) => {
      assertString(path, 'path')
      assertSha(sha, 'sha')
      return recorded(path, `Revert ${sha.slice(0, 7)}`, true, () => git.revert(path, sha))
    },

    'repo:reset': (path, sha, mode) => {
      assertString(path, 'path')
      assertSha(sha, 'sha')
      assertOneOf(mode, ['soft', 'mixed', 'hard'] as const, 'mode')
      return recorded(path, `Reset (${mode}) to ${sha.slice(0, 7)}`, mode === 'hard', () =>
        git.reset(path, sha, mode),
      )
    },

    'repo:operation': (path, action) => {
      assertString(path, 'path')
      assertOneOf(action, ['abort', 'continue', 'skip'] as const, 'action')
      return runExclusive(path, async () => {
        const operation = await git.getRepoOperation(path)
        if (!operation)
          throw new Error('There is no merge, rebase, cherry-pick or revert in progress.')
        if (action === 'abort') return git.abortOperation(path, operation)
        if (action === 'continue') return git.continueOperation(path, operation)
        if (operation !== 'rebase' && operation !== 'cherry-pick') {
          throw new Error(`A ${operation} can't skip commits.`)
        }
        return git.skipCommit(path, operation)
      })
    },

    // --- Stashes and tags ---------------------------------------------------
    'repo:stash': (path, options) => {
      assertString(path, 'path')
      const message = typeof options?.message === 'string' ? options.message : undefined
      const paths = options?.paths
      if (paths !== undefined) {
        assertStringArray(paths, 'options.paths')
        for (const file of paths) assertFileInRepo(path, file)
      }
      return runExclusive(
        path,
        () =>
          git.stashPush(path, {
            includeUntracked: options?.includeUntracked === true,
            ...(message ? { message } : {}),
            ...(paths?.length ? { paths } : {}),
          }),
        'Stash changes',
      )
    },

    'repo:stashApply': (path, index, pop) => {
      assertString(path, 'path')
      assertIndex(index, 'index')
      return runExclusive(
        path,
        () => (pop ? git.stashPop(path, index) : git.stashApply(path, index)),
        pop ? 'Pop stash' : 'Apply stash',
      )
    },

    'repo:stashDrop': (path, index) => {
      assertString(path, 'path')
      assertIndex(index, 'index')
      return runExclusive(path, () => git.stashDrop(path, index))
    },

    'repo:createTag': (path, name, sha, message) => {
      assertString(path, 'path')
      assertRefArg(name, 'name')
      assertSha(sha, 'sha')
      const text = typeof message === 'string' && message.trim() ? message : undefined
      return recorded(path, `Create tag ${name}`, false, () => git.createTag(path, name, sha, text))
    },

    'repo:deleteTag': (path, name) => {
      assertString(path, 'path')
      assertRefArg(name, 'name')
      return recorded(path, `Delete tag ${name}`, false, () => git.deleteTag(path, name))
    },

    // --- Remotes --------------------------------------------------------------
    'repo:fetch': (operationId, path, remote) => {
      assertRefArg(remote, 'remote')
      return remoteOperation(operationId, path, sendProgress, (o) => git.fetch(path, remote, o))
    },

    'repo:pull': (operationId, path, options) =>
      remoteOperation(operationId, path, sendProgress, (o) =>
        // Recorded so a pull can be undone (the queue lock is already held here).
        git.recordOperation(path, 'Pull', { worktree: true }, () =>
          git.pull(path, { ...o, rebase: options?.rebase === true }),
        ),
      ),

    'repo:push': (operationId, path, request) => {
      assertPushRequest(request)
      return remoteOperation(operationId, path, sendProgress, (o) =>
        git.push(path, {
          ...o,
          remote: request.remote,
          branch: request.branch,
          setUpstream: request.setUpstream === true,
          force: request.force === true,
          ...(request.remoteBranch ? { remoteBranch: request.remoteBranch } : {}),
        }),
      )
    },

    'repo:deleteRemoteBranch': (operationId, path, remote, branch) => {
      assertRefArg(remote, 'remote')
      assertRefArg(branch, 'branch')
      return remoteOperation(operationId, path, sendProgress, (o) =>
        git.deleteRemoteBranch(path, remote, branch, o),
      )
    },

    'repo:deleteRemoteBranches': (operationId, path, remote, branches) => {
      assertRefArg(remote, 'remote')
      assertStringArray(branches, 'branches')
      for (const branch of branches) assertRefArg(branch, 'branch')
      return remoteOperation(operationId, path, sendProgress, (o) =>
        git.deleteRemoteBranches(path, remote, branches, o),
      )
    },

    'repo:pushTag': (operationId, path, remote, tag) => {
      assertRefArg(remote, 'remote')
      assertRefArg(tag, 'tag')
      return remoteOperation(operationId, path, sendProgress, (o) =>
        git.pushTag(path, remote, tag, o),
      )
    },

    'repo:deleteRemoteTag': (operationId, path, remote, tag) => {
      assertRefArg(remote, 'remote')
      assertRefArg(tag, 'tag')
      return remoteOperation(operationId, path, sendProgress, (o) =>
        git.deleteRemoteTag(path, remote, tag, o),
      )
    },

    // --- File history, blame and compare (read-only) ---------------------------
    'repo:getFileHistory': (path, file) => {
      assertString(path, 'path')
      assertFileInRepo(path, file)
      return git.getFileHistory(path, file)
    },

    'repo:getBlame': (path, file, revision) => {
      assertString(path, 'path')
      assertString(file, 'file') // may be an old path from history, so not checked against the disk
      if (file.startsWith('-')) throw new TypeError('file must not start with "-"')
      if (revision !== undefined) assertSha(revision, 'revision')
      return git.getBlame(path, file, revision)
    },

    'repo:getComparison': (path, base, head) => {
      assertString(path, 'path')
      assertRefArg(base, 'base')
      assertRefArg(head, 'head')
      return git.getComparison(path, base, head)
    },
    'repo:isAncestor': (path, ancestor, commit) => {
      assertString(path, 'path')
      assertRefArg(ancestor, 'ancestor')
      assertRefArg(commit, 'commit')
      return git.isAncestor(path, ancestor, commit)
    },
    'repo:resolveCommit': (path, ref) => {
      assertString(path, 'path')
      assertRefArg(ref, 'ref')
      return git.resolveCommit(path, ref)
    },

    // --- Worktrees --------------------------------------------------------------
    'repo:getWorktrees': (path) => {
      assertString(path, 'path')
      return git.getWorktrees(path)
    },

    'repo:addWorktree': async (path, folder, options) => {
      assertString(path, 'path')
      assertAbsolutePath(folder, 'folder')
      if (options?.branch !== undefined) assertRefArg(options.branch, 'branch')
      if (options?.newBranch !== undefined) assertRefArg(options.newBranch, 'newBranch')
      await runExclusive(
        path,
        () =>
          git.addWorktree(path, folder, {
            ...(options?.branch ? { branch: options.branch } : {}),
            ...(options?.newBranch ? { newBranch: options.newBranch } : {}),
          }),
        'Create worktree',
      )
      const root = await git.getRepoRoot(folder)
      return root
        ? { ok: true, repo: { path: root, name: basename(root) } }
        : { ok: false, reason: 'not-a-repo', path: folder }
    },

    'repo:removeWorktree': (path, folder, force) => {
      assertString(path, 'path')
      assertAbsolutePath(folder, 'folder')
      return runExclusive(
        path,
        () => git.removeWorktree(path, folder, force === true),
        'Remove worktree',
      )
    },

    'repo:pruneWorktrees': (path) => {
      assertString(path, 'path')
      return runExclusive(path, () => git.pruneWorktrees(path))
    },

    // --- Conflicts --------------------------------------------------------------
    'repo:readWorkingFile': (path, file) => {
      assertString(path, 'path')
      assertFileInRepo(path, file)
      return git.readWorkingFile(path, file)
    },

    'repo:saveResolvedFile': (path, file, content) => {
      assertString(path, 'path')
      assertFileInRepo(path, file)
      if (typeof content !== 'string') throw new TypeError('content must be a string')
      return recorded(path, `Resolve ${file}`, true, () =>
        git.saveResolvedFile(path, file, content),
      )
    },

    'repo:resolveFileWith': (path, file, choice) => {
      assertString(path, 'path')
      assertFileInRepo(path, file)
      assertOneOf(choice, ['current', 'incoming', 'delete'] as const, 'choice')
      return recorded(path, `Resolve ${file}`, true, () => git.resolveFileWith(path, file, choice))
    },

    // --- Interactive rebase --------------------------------------------------
    'repo:getRebaseCommits': (path, base) => {
      assertString(path, 'path')
      assertRebaseBase(base)
      return git.getRebaseCommits(path, base)
    },

    'repo:interactiveRebase': (path, base, plan) => {
      assertString(path, 'path')
      assertRebaseBase(base)
      assertRebasePlan(plan)
      return recorded(path, 'Interactive rebase', true, () =>
        git.interactiveRebase(path, base, plan),
      )
    },

    // --- Undo / redo ------------------------------------------------------------
    'repo:getUndoState': (path) => {
      assertString(path, 'path')
      return git.getUndoState(path)
    },

    'repo:undo': (path) => {
      assertString(path, 'path')
      return runExclusive(path, () => git.undo(path), 'Undo')
    },

    'repo:redo': (path) => {
      assertString(path, 'path')
      return runExclusive(path, () => git.redo(path), 'Redo')
    },

    // --- Command log and credentials -------------------------------------------
    'git:getCommandLog': () => commandLog.list(),

    'auth:respond': (id, answer) => {
      assertString(id, 'id')
      respond(id, typeof answer === 'string' ? answer : null)
    },
  } satisfies Handlers
}
