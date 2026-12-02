/**
 * Switching branches when uncommitted changes are in the way: Trellis offers
 * to stash them, switch, and bring them back, but only promises to bring them
 * back when it has checked that doing so won't conflict.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo } from './helpers'

test.afterAll(cleanupTempDirs)

/**
 * main has a five-line notes.txt and "other" changes its first line. Any
 * uncommitted edit to notes.txt then blocks a plain switch to "other".
 */
function setup() {
  const repo = createRepo()
  repo.write('notes.txt', 'one\ntwo\nthree\nfour\nfive\n')
  repo.commit('add notes')
  repo.git('switch', '-q', '-c', 'other')
  repo.write('notes.txt', 'ONE\ntwo\nthree\nfour\nfive\n')
  repo.commit('change on other')
  repo.git('switch', '-q', 'main')
  return repo
}

const switchToOther = (window: Page) =>
  window
    .getByRole('navigation', { name: 'Repository' })
    .getByRole('button', { name: /^other/ })
    .dblclick()

test('stashes, switches and reapplies changes when that is safe, and can be undone', async () => {
  const repo = setup()
  repo.write('notes.txt', 'one\ntwo\nthree\nfour\nFIVE\n') // merges cleanly with "other"

  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await switchToOther(window)
  const dialog = window.getByRole('dialog')
  await expect(dialog).toContainText('come back exactly as they are')
  await dialog.getByRole('button', { name: 'Stash, switch and reapply' }).click()

  await expect(window.getByText('Switched to other with your changes')).toBeVisible()
  expect(repo.git('branch', '--show-current').trim()).toBe('other')
  expect(readFileSync(join(repo.path, 'notes.txt'), 'utf8')).toBe('ONE\ntwo\nthree\nfour\nFIVE\n')
  expect(repo.git('stash', 'list').trim()).toBe('')

  // One undo puts everything back as it was.
  await window.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(window.getByText(/Undone: Stash changes and switch to other/)).toBeVisible()
  expect(repo.git('branch', '--show-current').trim()).toBe('main')
  expect(readFileSync(join(repo.path, 'notes.txt'), 'utf8')).toBe('one\ntwo\nthree\nfour\nFIVE\n')
  await app.close()
})

test('keeps the changes in the stash when reapplying would conflict', async () => {
  const repo = setup()
  repo.write('notes.txt', 'uno\ntwo\nthree\nfour\nfive\n') // same line "other" changed

  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await switchToOther(window)
  const dialog = window.getByRole('dialog')
  await expect(dialog).toContainText('notes.txt')
  await expect(dialog.getByRole('button', { name: 'Stash, switch and reapply' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Stash and switch' }).click()

  await expect(window.getByText('Your changes are in the stash.')).toBeVisible()
  expect(repo.git('branch', '--show-current').trim()).toBe('other')
  expect(readFileSync(join(repo.path, 'notes.txt'), 'utf8')).toBe('ONE\ntwo\nthree\nfour\nfive\n')
  expect(repo.git('stash', 'list')).toContain('Changes put aside to switch to other')
  await app.close()
})
