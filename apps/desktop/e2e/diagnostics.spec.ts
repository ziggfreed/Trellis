/**
 * Diagnostics for bug reports: a failed git command is written to the log
 * file and shown with git's error in the git log panel, and "Copy
 * diagnostics" puts versions plus the recent log on the clipboard.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo, tempDir } from './helpers'

test.afterAll(cleanupTempDirs)

test('a failed checkout is logged, shown in the git log, and included in diagnostics', async () => {
  // "other" changes README.md; an uncommitted change to it blocks switching.
  const repo = createRepo()
  repo.git('switch', '-q', '-c', 'other')
  repo.write('README.md', '# from other\n')
  repo.commit('change readme on other')
  repo.git('switch', '-q', 'main')
  repo.write('README.md', '# my unsaved work\n')

  const userData = tempDir()
  const { app, window } = await launch(userData)
  await openRepo(app, window, repo.path)
  await window
    .getByRole('navigation', { name: 'Repository' })
    .getByRole('button', { name: /^other/ })
    .dblclick()
  // Trellis offers to stash the changes instead of only showing the error;
  // turn that down, so the failed checkout is all that happened.
  const dialog = window.getByRole('dialog')
  await expect(dialog).toContainText('Your uncommitted changes are in the way')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // The log file has the failed command with git's explanation.
  const logFile = join(userData, 'logs', 'trellis.log')
  await expect
    .poll(() => {
      try {
        return readFileSync(logFile, 'utf8')
      } catch {
        return ''
      }
    })
    .toMatch(
      /WARN {2}git (switch|checkout) .*other.* failed \(exit \d+, in .*\):[\s\S]*would be overwritten/,
    )

  // So does the git log panel.
  await window.keyboard.press('Control+`')
  await expect(window.getByTestId('command-error').first()).toContainText('would be overwritten')
  await window.keyboard.press('Control+`')

  // Settings > General > Diagnostics copies versions and the recent log.
  await window.keyboard.press('ControlOrMeta+,')
  await window.getByRole('button', { name: 'Copy diagnostics' }).click()
  await expect(window.getByText('Copied diagnostics')).toBeVisible()
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
  expect(copied).toMatch(/^Trellis \d+\.\d+\.\d+/)
  expect(copied).toMatch(/\nGit: \d+\.\d+\.\d+/)
  expect(copied).toContain('--- Recent log ---')
  expect(copied).toContain('would be overwritten')
  await app.close()
})
