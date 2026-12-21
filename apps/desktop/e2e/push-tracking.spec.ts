/**
 * Where "Push" sends a branch, and changing what a branch tracks:
 * - a branch created from a remote branch (origin/main) doesn't track it,
 *   so its first push makes its own remote branch instead of landing on main;
 * - a branch that tracks a differently named branch is flagged in the
 *   sidebar ("→ main") and asks where to push;
 * - "Track remote branch" and "Stop tracking" in the branch menu.
 */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo, tempDir } from './helpers'

test.afterAll(cleanupTempDirs)

/** A repo with a bare "origin" that main is pushed to. */
function repoWithOrigin() {
  const remote = join(tempDir(), 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const repo = createRepo()
  repo.git('remote', 'add', 'origin', remote)
  repo.git('push', '-q', '-u', 'origin', 'main')
  const remoteSha = (branch: string) =>
    execFileSync('git', ['rev-parse', branch], { cwd: remote, encoding: 'utf8' }).trim()
  const upstreamOf = (branch: string) =>
    repo.git('for-each-ref', '--format=%(upstream:short)', `refs/heads/${branch}`).trim()
  return { repo, remoteSha, upstreamOf }
}

const sidebar = (window: Page) => window.getByRole('navigation', { name: 'Repository' })

test('a branch made from a remote branch pushes to a new branch of its own', async () => {
  const { repo, remoteSha, upstreamOf } = repoWithOrigin()
  const mainBefore = remoteSha('main')
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)

  await sidebar(window)
    .getByTitle(/^origin\/main\. Double-click/)
    .click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Create branch from here…' }).click()
  await window.getByLabel('Branch name').fill('ZFM-1990')
  await window.getByRole('dialog').getByRole('button', { name: 'Create branch' }).click()
  await expect.poll(() => repo.git('branch', '--show-current').trim()).toBe('ZFM-1990')
  expect(upstreamOf('ZFM-1990')).toBe('')

  repo.write('ticket.txt', 'fix\n')
  repo.commit('Fix the ticket')
  await window.getByRole('button', { name: 'Push', exact: true }).click()
  await expect(window.getByText('Pushed to origin/ZFM-1990')).toBeVisible()
  expect(upstreamOf('ZFM-1990')).toBe('origin/ZFM-1990')
  expect(remoteSha('main')).toBe(mainBefore) // main is untouched
  await app.close()
})

test('asks where to push when the upstream has a different name', async () => {
  const { repo, remoteSha, upstreamOf } = repoWithOrigin()
  const mainBefore = remoteSha('main')
  // How older Trellis (and plain `git switch -c`) set such a branch up.
  repo.git('switch', '-q', '--track', '-c', 'ZFM-1990', 'origin/main')
  repo.write('ticket.txt', 'fix\n')
  repo.commit('Fix the ticket')

  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  // The sidebar flags the mismatch before anyone pushes.
  const marker = sidebar(window).getByTestId('upstream-other-name')
  await expect(marker).toHaveText('→ main')
  // By now the button also shows the commit count to push ("Push 1").
  await window.getByRole('button', { name: /^Push( \d+)?$/ }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('ZFM-1990 tracks origin/main')).toBeVisible()
  // The safe choice, a branch of its own, is selected to start with.
  await expect(dialog.getByRole('radio', { name: /To origin\/ZFM-1990/ })).toBeChecked()
  await dialog.getByRole('button', { name: 'Push' }).click()
  await expect(window.getByText('Pushed to origin/ZFM-1990')).toBeVisible()
  expect(upstreamOf('ZFM-1990')).toBe('origin/ZFM-1990')
  expect(remoteSha('main')).toBe(mainBefore)
  await expect(marker).toBeHidden() // now tracks its own branch
  await app.close()
})

test('changes and clears the branch a local branch tracks', async () => {
  const { repo, upstreamOf } = repoWithOrigin()
  repo.git('push', '-q', 'origin', 'main:other')
  repo.git('fetch', '-q', 'origin')
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)

  // The local "main" (its hover text says what it tracks), not origin's "main".
  await sidebar(window)
    .getByTitle(/^Tracking origin\/main\./)
    .click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Track remote branch' }).click()
  await window.getByRole('menuitem', { name: 'origin/other' }).click()
  await expect.poll(() => upstreamOf('main')).toBe('origin/other')

  await sidebar(window)
    .getByTitle(/^Tracking origin\/other\b/)
    .click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Stop tracking origin/other' }).click()
  await expect.poll(() => upstreamOf('main')).toBe('')
  await app.close()
})
