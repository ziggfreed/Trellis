/**
 * The Changes view's two lists (Staged above Unstaged): moving files
 * between them with buttons, multi-select and drag and drop, stashing
 * just some files, and discarding staged files.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo, tempDir } from './helpers'

test.afterAll(cleanupTempDirs)

const list = (window: Page, name: 'Staged' | 'Unstaged') =>
  window.getByRole('region', { name, exact: true })
const row = (window: Page, name: 'Staged' | 'Unstaged', file: string) =>
  list(window, name).getByRole('listitem').filter({ hasText: file })

/** A repo with three changed files, opened on the Changes view. */
async function openWithChanges() {
  const repo = createRepo()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) repo.write(name, `${name}\n`)
  repo.commit('three files')
  for (const name of ['a.txt', 'b.txt', 'c.txt']) repo.write(name, `${name} changed\n`)
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()
  return { repo, app, window }
}

const staged = (repo: { git: (...a: string[]) => string }) =>
  repo.git('diff', '--cached', '--name-only').trim().split('\n').filter(Boolean)

test('shows Staged above Unstaged, both always visible', async () => {
  const { repo, app, window } = await openWithChanges()
  await expect(list(window, 'Staged')).toContainText('Nothing staged yet')
  await expect(list(window, 'Unstaged').getByRole('listitem')).toHaveCount(3)
  const stagedBox = (await list(window, 'Staged').boundingBox())!
  const unstagedBox = (await list(window, 'Unstaged').boundingBox())!
  expect(stagedBox.y).toBeLessThan(unstagedBox.y)

  await list(window, 'Unstaged').getByRole('button', { name: 'Stage all' }).click()
  await expect(list(window, 'Staged').getByRole('listitem')).toHaveCount(3)
  // The lists update before git finishes, so wait for git itself.
  await expect.poll(() => staged(repo)).toEqual(['a.txt', 'b.txt', 'c.txt'])
  await list(window, 'Staged').getByRole('button', { name: 'Unstage all' }).click()
  await expect.poll(() => staged(repo)).toEqual([])
  await app.close()
})

test('stages several files at once with Ctrl/Cmd+click and Shift+click', async () => {
  const { repo, app, window } = await openWithChanges()
  await row(window, 'Unstaged', 'a.txt')
    .getByRole('button', { name: /a\.txt/ })
    .click()
  await row(window, 'Unstaged', 'c.txt')
    .getByRole('button', { name: /c\.txt/ })
    .click({ modifiers: ['ControlOrMeta'] })
  await expect(list(window, 'Unstaged').getByTestId('selection-count')).toHaveText('· 2 selected')
  await list(window, 'Unstaged').getByRole('button', { name: 'Stage selected' }).click()
  await expect.poll(() => staged(repo)).toEqual(['a.txt', 'c.txt'])

  // The moved files stay selected in the Staged list; Shift+click picks a range there too.
  await expect(list(window, 'Staged').getByTestId('selection-count')).toHaveText('· 2 selected')
  await list(window, 'Staged').getByRole('button', { name: 'Unstage selected' }).click()
  await expect.poll(() => staged(repo)).toEqual([])
  await row(window, 'Unstaged', 'a.txt')
    .getByRole('button', { name: /a\.txt/ })
    .click()
  await row(window, 'Unstaged', 'b.txt')
    .getByRole('button', { name: /b\.txt/ })
    .click({ modifiers: ['Shift'] })
  await list(window, 'Unstaged').getByRole('button', { name: 'Stage selected' }).click()
  await expect.poll(() => staged(repo)).toEqual(['a.txt', 'b.txt'])
  await app.close()
})

test('shows the changes to all the selected files, and stages a hunk from one of them', async () => {
  const { repo, app, window } = await openWithChanges()
  const file = (name: string) =>
    row(window, 'Unstaged', name).getByRole('button', {
      name: new RegExp(name.replace('.', '\\.')),
    })
  const combined = window.getByTestId('combined-patch-view')
  const section = (name: string) => combined.getByRole('region', { name, exact: true })

  // One file: just its own diff.
  await file('c.txt').click()
  await expect(window.getByTestId('patch-view')).toContainText('c.txt changed')
  await expect(combined).toHaveCount(0)

  // More files: all of them, in the list's order.
  await file('a.txt').click({ modifiers: ['ControlOrMeta'] })
  await file('b.txt').click({ modifiers: ['ControlOrMeta'] })
  await expect(window.getByText('3 files selected')).toBeVisible()
  for (const name of ['a.txt', 'b.txt', 'c.txt']) {
    await expect(section(name)).toContainText(`${name} changed`)
  }
  const names = await combined
    .getByTestId('combined-file')
    .evaluateAll((sections) => sections.map((s) => s.getAttribute('aria-label')))
  expect(names).toEqual(['a.txt', 'b.txt', 'c.txt'])

  // Hunk buttons act on their own file, which then leaves the view.
  await section('b.txt').getByRole('button', { name: 'Stage' }).click()
  await expect.poll(() => staged(repo)).toEqual(['b.txt'])
  await expect(section('b.txt')).toHaveCount(0)
  await expect(section('a.txt')).toBeVisible()

  // Ctrl+clicking a file off leaves the other one's diff, not the one removed.
  await file('c.txt').click({ modifiers: ['ControlOrMeta'] })
  await expect(combined).toHaveCount(0)
  await expect(window.getByTestId('patch-view')).toContainText('a.txt changed')
  await app.close()
})

test('loads the selected files’ diffs only as they are scrolled to', async () => {
  const repo = createRepo()
  const names = Array.from({ length: 60 }, (_, i) => `file-${i + 1}.txt`)
  for (const name of names) repo.write(name, `${name}\n`)
  repo.commit('many files')
  for (const name of names) repo.write(name, `${name} changed\n`)
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()
  await row(window, 'Unstaged', 'file-1.txt')
    .getByRole('button', { name: /file-1\.txt/ })
    .click()
  await window.keyboard.press('Shift+End')

  const combined = window.getByTestId('combined-patch-view')
  await expect(window.getByText('60 files selected')).toBeVisible()
  await expect(combined).toContainText('file-1.txt changed')
  await expect(combined).not.toContainText('file-60.txt changed')
  await combined.getByRole('region', { name: 'file-60.txt' }).scrollIntoViewIfNeeded()
  await expect(combined).toContainText('file-60.txt changed')
  await app.close()
})

test('drags selected files from Unstaged to Staged and back', async () => {
  const { repo, app, window } = await openWithChanges()
  await row(window, 'Unstaged', 'a.txt')
    .getByRole('button', { name: /a\.txt/ })
    .click()
  await row(window, 'Unstaged', 'b.txt')
    .getByRole('button', { name: /b\.txt/ })
    .click({ modifiers: ['ControlOrMeta'] })
  await row(window, 'Unstaged', 'b.txt').dragTo(list(window, 'Staged'))
  await expect.poll(() => staged(repo)).toEqual(['a.txt', 'b.txt'])

  await row(window, 'Staged', 'a.txt')
    .getByRole('button', { name: /a\.txt/ })
    .click()
  await row(window, 'Staged', 'a.txt').dragTo(list(window, 'Unstaged'))
  await expect.poll(() => staged(repo)).toEqual(['b.txt'])
  await app.close()
})

test('stashes just the selected files, keeping the rest', async () => {
  const { repo, app, window } = await openWithChanges()
  await row(window, 'Unstaged', 'a.txt').getByRole('button', { name: 'Stage' }).click()
  await expect.poll(() => staged(repo)).toEqual(['a.txt'])
  // Wait for the lists to show it too: selecting while they're still
  // refreshing can lose the selection on slow machines.
  await expect(list(window, 'Unstaged').getByRole('listitem')).toHaveCount(2)

  const stashSelected = list(window, 'Unstaged').getByRole('button', { name: 'Stash selected' })
  await expect(async () => {
    await row(window, 'Unstaged', 'b.txt')
      .getByRole('button', { name: /b\.txt/ })
      .click()
    await row(window, 'Unstaged', 'c.txt')
      .getByRole('button', { name: /c\.txt/ })
      .click({ modifiers: ['ControlOrMeta'] })
    await expect(stashSelected).toBeVisible({ timeout: 2000 })
  }).toPass()
  await stashSelected.click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox').fill('for later')
  await dialog.getByRole('button', { name: 'Stash' }).click()

  await expect(window.getByText('Stashed 2 files')).toBeVisible()
  expect(repo.git('status', '--porcelain').trim()).toBe('M  a.txt')
  expect(repo.git('stash', 'list')).toContain('for later')
  await app.close()
})

test('discards staged files back to the last commit, and undo brings them back', async () => {
  const { repo, app, window } = await openWithChanges()
  repo.write('new.txt', 'new\n')
  await expect(row(window, 'Unstaged', 'new.txt')).toBeVisible()
  await list(window, 'Unstaged').getByRole('button', { name: 'Stage all' }).click()
  await expect(list(window, 'Staged').getByRole('listitem')).toHaveCount(4)

  await list(window, 'Staged').getByRole('button', { name: 'Discard staged changes' }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await expect.poll(() => repo.git('status', '--porcelain').trim()).toBe('')
  expect(readFileSync(join(repo.path, 'a.txt'), 'utf8')).toBe('a.txt\n')
  expect(existsSync(join(repo.path, 'new.txt'))).toBe(false)

  // Undo brings the changes back, including the new file.
  await window.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => existsSync(join(repo.path, 'new.txt'))).toBe(true)
  expect(readFileSync(join(repo.path, 'a.txt'), 'utf8')).toBe('a.txt changed\n')
  await app.close()
})

test('lists tracked changes, then new files, each by folder and name', async () => {
  const repo = createRepo()
  repo.write('src/app.ts', 'app\n')
  repo.write('src/ui/button.tsx', 'button\n')
  repo.commit('source')
  repo.write('src/app.ts', 'app changed\n')
  repo.write('src/ui/button.tsx', 'button changed\n')
  repo.write('src/new.ts', 'new\n') // untracked
  repo.write('README.md', '# changed\n')
  repo.write('docs/guide.md', 'guide\n') // untracked
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()

  const rows = list(window, 'Unstaged').getByRole('listitem')
  await expect(rows).toHaveCount(5)
  const order = await rows.allTextContents()
  // Each row shows the file name, then its folder (e.g. "app.ts src/").
  const position = (file: string) => order.findIndex((text) => text.includes(file))
  const expected = ['README.md', 'app.ts', 'button.tsx', 'guide.md', 'new.ts']
  expect(expected.map(position)).toEqual([0, 1, 2, 3, 4])
  await app.close()
})

test('arrow keys move through the files, across both lists; Shift extends the selection', async () => {
  const { app, window } = await openWithChanges()
  await row(window, 'Unstaged', 'a.txt').getByRole('button', { name: 'Stage' }).click()
  await expect(row(window, 'Staged', 'a.txt')).toBeVisible()
  const diff = window.getByTestId('patch-view')
  const fileButton = (name: 'Staged' | 'Unstaged', file: string) =>
    row(window, name, file).getByRole('button', { name: new RegExp(file.replace('.', '\\.')) })

  // Start on the staged file; ↓ goes on into the Unstaged list. Checked by
  // what you see (the selected row and its diff), not keyboard focus, which
  // depends on the window having focus on the CI machine. If focus didn't
  // follow, the next key press wouldn't move the selection.
  const selected = (name: 'Staged' | 'Unstaged', file: string) =>
    expect(row(window, name, file)).toHaveAttribute('data-selected', 'true')
  await fileButton('Staged', 'a.txt').click()
  await expect(diff).toContainText('a.txt changed')
  await window.keyboard.press('ArrowDown')
  await selected('Unstaged', 'b.txt')
  await expect(diff).toContainText('b.txt changed')
  await window.keyboard.press('ArrowDown')
  await selected('Unstaged', 'c.txt')
  await expect(diff).toContainText('c.txt changed')

  // ↑ twice comes back up into Staged.
  await window.keyboard.press('ArrowUp')
  await selected('Unstaged', 'b.txt')
  await window.keyboard.press('ArrowUp')
  await selected('Staged', 'a.txt')
  await expect(diff).toContainText('a.txt changed')

  // Shift+↓ selects a range within one list.
  await fileButton('Unstaged', 'b.txt').click()
  await window.keyboard.press('Shift+ArrowDown')
  await expect(row(window, 'Unstaged', 'b.txt')).toHaveAttribute('data-selected', 'true')
  await expect(row(window, 'Unstaged', 'c.txt')).toHaveAttribute('data-selected', 'true')
  await expect(
    list(window, 'Unstaged').getByRole('button', { name: 'Stash selected' }),
  ).toBeVisible()
  await app.close()
})

test('swaps the staged and unstaged files in one step, which undo reverses', async () => {
  const { repo, app, window } = await openWithChanges()
  repo.write('new.txt', 'new\n')
  repo.git('add', 'a.txt', 'b.txt')
  // c.txt partly staged: one change staged, another not.
  repo.git('add', 'c.txt')
  repo.write('c.txt', 'c.txt changed again\n')
  await expect(list(window, 'Staged').getByRole('listitem')).toHaveCount(3)
  await expect(row(window, 'Unstaged', 'new.txt')).toBeVisible()

  await list(window, 'Staged').getByRole('button', { name: 'Swap staged and unstaged' }).click()
  // a and b go to Unstaged, new.txt to Staged; c.txt stays in both.
  await expect.poll(() => staged(repo)).toEqual(['c.txt', 'new.txt'])
  await expect(row(window, 'Unstaged', 'a.txt')).toBeVisible()
  await expect(row(window, 'Staged', 'new.txt')).toBeVisible()
  await expect(window.getByText('1 partly staged file was left as it is')).toBeVisible()

  // One undo puts everything back.
  await window.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => staged(repo)).toEqual(['a.txt', 'b.txt', 'c.txt'])
  await app.close()
})

// A status refresh that lands while `git add` is still running used to
// bring back the old lists for a moment (and lose keyboard focus), which
// happened on its own on slow Windows machines. A `git` stand-in that makes
// `add` take 3 seconds widens that window enough to test.
test('a staged file stays staged while git is still working', async () => {
  test.skip(process.platform === 'win32', 'the slow git stand-in needs a POSIX shell')
  const bin = tempDir()
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\nfor a in "$@"; do if [ "$a" = add ]; then sleep 3; break; fi; done\nexec "${realGit}" "$@"\n`,
  )
  chmodSync(join(bin, 'git'), 0o755)

  const repo = createRepo()
  for (const name of ['a.txt', 'b.txt']) repo.write(name, `${name}\n`)
  repo.commit('two files')
  for (const name of ['a.txt', 'b.txt']) repo.write(name, `${name} changed\n`)
  const { app, window } = await launch(undefined, { PATH: `${bin}:${process.env.PATH}` })
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()
  await expect(list(window, 'Unstaged').getByRole('listitem')).toHaveCount(2)

  await row(window, 'Unstaged', 'a.txt').getByRole('button', { name: 'Stage', exact: true }).click()
  await expect(row(window, 'Staged', 'a.txt')).toBeVisible()
  repo.write('other.txt', 'x') // makes the watcher refresh the status mid-stage
  // For the rest of the slow `git add`, a.txt must never jump back.
  for (let i = 0; i < 25; i++) {
    expect(await list(window, 'Staged').getByRole('listitem').count()).toBe(1)
    await window.waitForTimeout(100)
  }
  await app.close()
})
