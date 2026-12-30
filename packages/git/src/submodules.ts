/**
 * Submodules: other repositories nested inside this one at a pinned commit
 * (declared in .gitmodules).
 *
 * After cloning, a submodule's folder is empty until it's initialised and
 * updated (`git submodule update --init`). The superproject records one
 * commit per submodule; when the submodule's checkout moves away from it,
 * the submodule shows up as changed.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runGit } from './run-git'
import { remoteRunOptions, type RemoteOptions } from './write-ops'
import { parseStatus } from './status'
import type { Submodule } from './types'

/**
 * Parse `git submodule status`. Each line is "<flag><sha> <path>[ (<describe>)]":
 *   "-" not initialised · "+" checked out at a different commit than recorded
 *   "U" merge conflict  · " " checked out at the recorded commit
 */
export function parseSubmoduleStatus(
  output: string,
): { path: string; sha: string; state: Submodule['state'] }[] {
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const flag = line[0]
      const match = /^.([0-9a-f]+) (.+?)(?: \(.*\))?$/.exec(line)
      const state: Submodule['state'] =
        flag === '-' ? 'uninitialized' : flag === '+' ? 'changed' : flag === 'U' ? 'conflict' : 'ok'
      return { sha: match?.[1] ?? '', path: match?.[2] ?? line.slice(1), state }
    })
}

/** Parse `git config -f .gitmodules --get-regexp ^submodule\.` into name → {path, url}. */
export function parseGitmodules(output: string): Map<string, { path?: string; url?: string }> {
  const modules = new Map<string, { path?: string; url?: string }>()
  for (const line of output.split('\n')) {
    const match = /^submodule\.(.+)\.(path|url) (.*)$/.exec(line)
    if (!match) continue
    const [, name, key, value] = match as unknown as [string, string, 'path' | 'url', string]
    modules.set(name, { ...modules.get(name), [key]: value })
  }
  return modules
}

/** What .gitmodules declares: name → {path, url}. Empty if there's no such file. */
async function readGitmodules(
  repoPath: string,
): Promise<Map<string, { path?: string; url?: string }>> {
  // Most repositories have no .gitmodules: say so without starting git.
  // This runs on every refresh, and a process start costs real time on
  // Windows (antivirus often scans each one).
  if (!existsSync(join(repoPath, '.gitmodules'))) return new Map()
  const config = await runGit(
    ['config', '-f', '.gitmodules', '--get-regexp', '^submodule\\.'],
    { cwd: repoPath, okExitCodes: [0, 1] }, // 1: no .gitmodules / no entries
  )
  return parseGitmodules(config.stdout)
}

/** Folders of the submodules declared in .gitmodules (quicker than getSubmodules). */
export async function submodulePaths(repoPath: string): Promise<string[]> {
  return [...(await readGitmodules(repoPath)).values()].flatMap(({ path }) => (path ? [path] : []))
}

/** The repository's submodules (top level; nested ones show when opened as a tab). */
export async function getSubmodules(repoPath: string): Promise<Submodule[]> {
  const declared = await readGitmodules(repoPath)
  if (declared.size === 0) return []
  const status = await runGit(['submodule', 'status'], { cwd: repoPath, okExitCodes: [0, 1] })
  const states = new Map(parseSubmoduleStatus(status.stdout).map((s) => [s.path, s]))
  return [...declared]
    .filter(([, module]) => module.path)
    .map(([name, module]) => {
      const state = states.get(module.path!)
      return {
        name,
        path: module.path!,
        url: module.url ?? '',
        sha: state?.sha ?? '',
        state: state?.state ?? 'uninitialized',
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * Initialise and check out submodules at their recorded commits (all of
 * them, or just `paths`), including nested ones. Clones over the network
 * the first time.
 */
export async function updateSubmodules(
  repoPath: string,
  paths: string[] = [],
  options: RemoteOptions = {},
): Promise<void> {
  await runGit(
    ['submodule', 'update', '--init', '--recursive', '--progress', '--', ...paths],
    remoteRunOptions(repoPath, options),
  )
}

/**
 * Put submodules back at the commit recorded in the index, for discarding a
 * moved submodule: `git restore` silently ignores submodules, so it can't.
 * Paths that aren't submodules are ignored.
 *
 * Deliberately without --force: that would also wipe uncommitted edits
 * inside the submodule, which undo has no copy of. Git keeps those edits,
 * or refuses if they're in the way of the checkout.
 *
 * Returns the submodules that still show as changed afterwards, usually
 * because they have uncommitted changes of their own.
 */
export async function discardSubmoduleChanges(
  repoPath: string,
  submodules: string[],
): Promise<string[]> {
  if (submodules.length === 0) return []
  const env = { GIT_LITERAL_PATHSPECS: '1' }
  // `submodule update` fails outright for a nested repository that isn't
  // listed in .gitmodules, so leave those out; they're reported below.
  const declared = new Set((await getSubmodules(repoPath)).map((s) => s.path))
  const known = submodules.filter((path) => declared.has(path))
  if (known.length) {
    // --checkout overrides a configured update mode of merge, rebase or none.
    await runGit(['submodule', 'update', '--checkout', '--recursive', '--', ...known], {
      cwd: repoPath,
    })
  }
  const { stdout } = await runGit(['status', '--porcelain=v2', '-z', '--', ...submodules], {
    cwd: repoPath,
    env,
  })
  return parseStatus(stdout)
    .files.filter((file) => file.unstaged !== null)
    .map((file) => file.path)
}

/** Copy submodule URLs from .gitmodules into the local config (after a URL change upstream). */
export async function syncSubmodules(repoPath: string): Promise<void> {
  await runGit(['submodule', 'sync', '--recursive'], { cwd: repoPath })
}

/** Add a repository as a submodule at `path` (clones it, then stages .gitmodules and the folder). */
export async function addSubmodule(
  repoPath: string,
  url: string,
  path: string,
  options: RemoteOptions = {},
): Promise<void> {
  await runGit(
    ['submodule', 'add', '--progress', '--', url, path],
    remoteRunOptions(repoPath, options),
  )
}
