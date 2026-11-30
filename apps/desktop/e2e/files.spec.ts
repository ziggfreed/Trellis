/**
 * The Files view: the folder tree (with changes and ignored folders),
 * opening and editing a file (save, drafts kept while switching, discard),
 * browsing a commit's files read-only, Go to file, and getting to blame.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo } from './helpers'

test.afterAll(cleanupTempDirs)

/** src/app.ts, src/lib/util.ts and README.md, with dist/ ignored and app.ts changed after a v1 tag. */
function project() {
  const repo = createRepo()
  repo.write('.gitignore', 'dist/\n')
  repo.write('src/app.ts', 'export const version = 1\n')
  repo.write('src/lib/util.ts', 'export const util = true\n')
  repo.commit('add the app')
  repo.git('tag', 'v1')
  repo.write('src/app.ts', 'export const version = 2\n')
  repo.commit('version 2')
  repo.write('dist/bundle.js', 'built\n')
  repo.write('src/new.ts', 'brand new\n')
  return repo
}

const tree = (window: Page) => window.getByRole('tree', { name: 'Files' })
const row = (window: Page, path: string) => tree(window).locator(`[data-path="${path}"]`)
const editor = (window: Page) => window.locator('[data-testid="file-editor"] .cm-content')

async function openFiles(repoPath: string) {
  const { app, window } = await launch()
  await openRepo(app, window, repoPath)
  await window.getByRole('tab', { name: /Files/ }).click()
  await expect(row(window, 'src')).toBeVisible()
  return { app, window }
}

test('shows the folder tree with changes and ignored folders, and opens files', async () => {
  const repo = project()
  const { app, window } = await openFiles(repo.path)

  await expect(row(window, 'dist')).toHaveAttribute('title', /ignored/)
  await row(window, 'src').click()
  await expect(row(window, 'src/new.ts')).toContainText('?') // the untracked badge
  await row(window, 'src/lib').click()
  await row(window, 'src/lib/util.ts').click()
  await expect(editor(window)).toContainText('export const util = true')

  // The filter finds files inside closed folders.
  await window.getByRole('textbox', { name: 'Filter files' }).fill('util')
  await expect(tree(window).getByTestId('file-row')).toHaveCount(3) // src, lib, util.ts
  await app.close()
})

test('edits a file: drafts survive switching away, Save writes it, Discard drops it', async () => {
  const repo = project()
  const { app, window } = await openFiles(repo.path)
  await row(window, 'src').click()
  await row(window, 'src/app.ts').click()
  await expect(editor(window)).toContainText('version = 2')

  await editor(window).click()
  await window.keyboard.press('ControlOrMeta+End')
  await window.keyboard.type('// edited')
  await expect(window.getByTestId('unsaved-bar')).toBeVisible()
  await expect(row(window, 'src/app.ts').getByTestId('draft-dot')).toBeVisible()

  // Switch to another file and to the History tab; the edit is still there.
  await row(window, 'src/new.ts').click()
  await window.getByRole('tab', { name: /History/ }).click()
  await window.getByRole('tab', { name: /Files/ }).click()
  await row(window, 'src/app.ts').click()
  await expect(editor(window)).toContainText('// edited')

  await window.keyboard.press('ControlOrMeta+s')
  await expect(window.getByTestId('unsaved-bar')).toBeHidden()
  await expect
    .poll(() => readFileSync(join(repo.path, 'src/app.ts'), 'utf8'))
    .toBe('export const version = 2\n// edited')

  // Discard an edit: the text goes back to what's on disk, which is untouched.
  await editor(window).click()
  await window.keyboard.type('oops ')
  await window.getByRole('button', { name: 'Discard' }).click()
  await expect(window.getByTestId('unsaved-bar')).toBeHidden()
  await expect(editor(window)).not.toContainText('oops')
  expect(readFileSync(join(repo.path, 'src/app.ts'), 'utf8')).not.toContain('oops')
  await app.close()
})

test('browses a tag’s files read-only, and opens blame at that commit', async () => {
  const repo = project()
  const { app, window } = await openFiles(repo.path)

  await window.getByRole('button', { name: 'Files of' }).click()
  await window.getByRole('option', { name: 'v1' }).click()
  await expect(window.getByRole('button', { name: 'Files of' })).toContainText('v1')
  await expect(row(window, 'src/new.ts')).toHaveCount(0) // not in that commit
  await row(window, 'src').click()
  await row(window, 'src/app.ts').click()
  await expect(editor(window)).toContainText('version = 1')
  await expect(editor(window)).toHaveAttribute('contenteditable', 'false')
  await expect(window.getByText('v1 · read-only')).toBeVisible()

  await window.getByRole('button', { name: 'Blame' }).click()
  await expect(window.getByRole('tab', { name: /app\.ts/ })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(window.getByText('add the app').first()).toBeVisible()
  await app.close()
})

test('Go to file finds a file by part of its name; Show in Files opens a changed file', async () => {
  const repo = project()
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)

  await window.keyboard.press('ControlOrMeta+p')
  await window.keyboard.type('utl')
  await window.getByRole('option', { name: /util\.ts/ }).click()
  await expect(window.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true')
  await expect(row(window, 'src/lib/util.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(editor(window)).toContainText('util = true')

  await window.getByRole('tab', { name: /Changes/ }).click()
  await window
    .getByRole('region', { name: 'Unstaged', exact: true })
    .getByRole('listitem')
    .filter({ hasText: 'new.ts' })
    .click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Show in Files' }).click()
  await expect(row(window, 'src/new.ts')).toHaveAttribute('aria-selected', 'true')
  await expect(editor(window)).toContainText('brand new')
  await app.close()
})
