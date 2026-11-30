/**
 * How dates are shown in lists: date and time by default ("Today, 14:05"),
 * or relative ("3 hours ago"), switched from the history's Columns menu or
 * Settings and remembered. Hover text always has the full date.
 */
import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo, tempDir } from './helpers'

test.afterAll(cleanupTempDirs)

test('shows date and time by default, or relative dates, remembered', async () => {
  const repo = createRepo()
  // A commit from three hours ago (both dates), so both styles are predictable.
  const date = new Date(Date.now() - 3 * 3_600_000).toISOString()
  repo.write('a.txt', 'a\n')
  repo.git('add', 'a.txt')
  execFileSync('git', ['commit', '-qm', 'three hours ago'], {
    cwd: repo.path,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  })

  const userData = tempDir()
  let { app, window } = await launch(userData)
  await openRepo(app, window, repo.path)
  const row = window.getByTestId('commit-row').filter({ hasText: 'three hours ago' })
  const dateCell = row.locator('[title*="(3 hours ago)"]')

  // Default: date and time; the hover text has the full date and how long ago.
  await expect(dateCell).toHaveText(/^(Today|Yesterday), /)

  await window.getByRole('button', { name: 'Columns' }).click()
  await window.getByRole('menuitemradio', { name: 'Relative (3 hours ago)' }).click()
  await window.keyboard.press('Escape')
  await expect(dateCell).toHaveText('3 hours ago')
  await app.close()

  // Remembered; and Settings > General offers the same choice.
  ;({ app, window } = await launch(userData))
  await expect(
    window
      .getByTestId('commit-row')
      .filter({ hasText: 'three hours ago' })
      .locator('[title*="(3 hours ago)"]'),
  ).toHaveText('3 hours ago')
  await window.keyboard.press('ControlOrMeta+,')
  await window.getByRole('combobox', { name: 'Dates', exact: true }).selectOption('absolute')
  await window.keyboard.press('Escape')
  await expect(
    window
      .getByTestId('commit-row')
      .filter({ hasText: 'three hours ago' })
      .locator('[title*="(3 hours ago)"]'),
  ).toHaveText(/^(Today|Yesterday), /)
  await app.close()
})
