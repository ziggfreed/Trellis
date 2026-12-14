/**
 * The author identity git records on commits (user.name and user.email).
 *
 * Git refuses to commit without one ("Please tell me who you are"), which
 * trips up people new to git. Trellis checks for it up front and offers to
 * set it (see the onboarding card on the home screen). The commit box also
 * shows it, with where it's set, so a wrong name or email is noticed before
 * it's committed and pushed.
 */
import { homedir } from 'node:os'
import { runGit } from './run-git'
import type { GitConfigScope, GitIdentity } from './types'

/** Extra options, mainly so tests can point git at a throwaway config file. */
export interface IdentityOptions {
  env?: Record<string, string>
}

/** Most specific first: the one a user would need to change wins. */
const SCOPE_ORDER: GitConfigScope[] = ['command', 'worktree', 'local', 'global', 'system']

/**
 * Read one config value and where it's set (`git config --show-scope`, git
 * 2.26+); null when it isn't set (git exits 1).
 */
async function readConfig(args: string[], cwd: string, options: IdentityOptions) {
  const result = await runGit(['config', '--show-scope', ...args], {
    cwd,
    okExitCodes: [0, 1],
    ...(options.env ? { env: options.env } : {}),
  })
  // Output is "<scope>\t<value>"; the value itself may contain tabs.
  const line = result.stdout.trim()
  const tab = line.indexOf('\t')
  if (result.exitCode !== 0 || tab < 0) return null
  const value = line.slice(tab + 1).trim()
  const scope = line.slice(0, tab) as GitConfigScope
  return value ? { value, scope } : null
}

/**
 * The identity commits would use: in `repoPath` if given (a repository can
 * override the global one), otherwise the user's global git config.
 */
export async function getGitIdentity(
  repoPath: string | null,
  options: IdentityOptions = {},
): Promise<GitIdentity> {
  const scope = repoPath ? ['--get'] : ['--global', '--get']
  const cwd = repoPath ?? homedir()
  const [name, email] = await Promise.all([
    readConfig([...scope, 'user.name'], cwd, options),
    readConfig([...scope, 'user.email'], cwd, options),
  ])
  const scopes = [name?.scope, email?.scope]
  return {
    name: name?.value ?? null,
    email: email?.value ?? null,
    scope: SCOPE_ORDER.find((s) => scopes.includes(s)) ?? null,
  }
}

/** Save the identity in the user's global git config (used by every repository). */
export async function setGlobalGitIdentity(
  name: string,
  email: string,
  options: IdentityOptions = {},
): Promise<void> {
  const run = (key: string, value: string) =>
    runGit(['config', '--global', key, value], {
      cwd: homedir(),
      ...(options.env ? { env: options.env } : {}),
    })
  await run('user.name', name)
  await run('user.email', email)
}

/**
 * Save the identity in one repository's own config, so commits there use it
 * instead of the global one (e.g. a work email for a work repository).
 */
export async function setRepoGitIdentity(
  repoPath: string,
  name: string,
  email: string,
): Promise<void> {
  await runGit(['config', '--local', 'user.name', name], { cwd: repoPath })
  await runGit(['config', '--local', 'user.email', email], { cwd: repoPath })
}

/**
 * Remove a repository's own name and email, so it goes back to using the
 * global ones. Settings that aren't there are fine (git exits 5).
 */
export async function clearRepoGitIdentity(repoPath: string): Promise<void> {
  for (const key of ['user.name', 'user.email']) {
    await runGit(['config', '--local', '--unset-all', key], { cwd: repoPath, okExitCodes: [0, 5] })
  }
}
