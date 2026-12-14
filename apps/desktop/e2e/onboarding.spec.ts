/** First run: asking for the git name and email commits will use. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo, tempDir } from './helpers'

test.afterAll(cleanupTempDirs)

test('asks for a git name and email when none is set, and saves them', async () => {
  // An empty global git config, so this machine's real one isn't used or changed.
  const gitConfig = join(tempDir(), 'gitconfig')
  const { app, window } = await launch(undefined, { GIT_CONFIG_GLOBAL: gitConfig })

  const card = window.getByTestId('git-setup-card')
  await expect(card).toContainText('Tell git who you are')
  await card.getByRole('button', { name: 'Set up' }).click()

  const dialog = window.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Ada Lovelace')
  await dialog.getByLabel('Email').fill('ada.example.com')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('That doesn’t look like an email address.')

  await dialog.getByLabel('Email').fill('ada@example.com')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(card).toBeHidden()
  const saved = readFileSync(gitConfig, 'utf8')
  expect(saved).toContain('name = Ada Lovelace')
  expect(saved).toContain('email = ada@example.com')
  await app.close()
})

test('shows who commits will be made as, and fixes a wrong repository-only identity', async () => {
  const gitConfig = join(tempDir(), 'gitconfig')
  // createRepo sets a repository-only identity: the "wrong" one in this story.
  const repo = createRepo()
  repo.write('a.txt', '1\n')
  const { app, window } = await launch(undefined, { GIT_CONFIG_GLOBAL: gitConfig })
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()

  const line = window.getByTestId('commit-identity')
  await expect(line).toContainText('Committing as Trellis Test <test@example.com>')
  await expect(line).toContainText('Set for this repository only')

  // Save a global identity instead, which removes the repository's own one.
  await line.getByRole('button', { name: 'Change' }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByLabel('Only this repository')).toBeChecked()
  await dialog.getByLabel('Every repository').check()
  await dialog.getByLabel('Name', { exact: true }).fill('Ada Lovelace')
  await dialog.getByLabel('Email', { exact: true }).fill('ada@example.com')
  await dialog.getByRole('button', { name: 'Save' }).click()

  await expect(line).toContainText('Committing as Ada Lovelace <ada@example.com>')
  await expect(line).not.toContainText('Set for this repository only')
  // git exits 1 when the repository has no user.* settings left.
  expect(() => repo.git('config', '--local', '--get-regexp', '^user\\.')).toThrow()
  expect(readFileSync(gitConfig, 'utf8')).toContain('name = Ada Lovelace')
  await app.close()
})
