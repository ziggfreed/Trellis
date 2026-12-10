/**
 * Keeping Trellis light on the computer: no refreshing while the window is
 * hidden (catching up once it's shown again), no refreshing when only
 * gitignored files change, and a Changes list with thousands of files
 * showing only the first few hundred until asked. Also: the window closes
 * even when its UI is stuck.
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo } from './helpers'

test.afterAll(cleanupTempDirs)

const unstaged = (window: Page) => window.getByRole('region', { name: 'Unstaged', exact: true })

type CommandLog = { id: number; args: string[] }[]
const commandLog = (window: Page) =>
  window.evaluate(() =>
    (
      globalThis as unknown as { trellis: { invoke: (c: string) => Promise<CommandLog> } }
    ).trellis.invoke('git:getCommandLog'),
  )
/** The id of the newest git command in the command log. */
const lastCommandId = async (window: Page) => (await commandLog(window)).at(-1)?.id ?? 0
/** The arguments of each git command run after the one with id `since`. */
const commandsSince = async (window: Page, since: number) =>
  (await commandLog(window)).filter((entry) => entry.id > since).map((entry) => entry.args)

/** Hide or show the window the way minimising or restoring it would. */
async function setWindowVisible(app: ElectronApplication, visible: boolean) {
  await app.evaluate(({ BrowserWindow }, show) => {
    const [win] = BrowserWindow.getAllWindows()
    if (show) win?.show()
    else win?.hide()
  }, visible)
}

test('holds refreshes while the window is hidden and catches up when shown', async () => {
  const repo = createRepo()
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()
  await expect(unstaged(window)).toContainText('No changes')

  await setWindowVisible(app, false)
  repo.write('while-hidden.txt', 'x\n')
  // Long enough for a visible window to have refreshed several times over.
  await window.waitForTimeout(3000)
  await expect(unstaged(window)).not.toContainText('while-hidden.txt')

  await setWindowVisible(app, true)
  await expect(unstaged(window)).toContainText('while-hidden.txt')
  await app.close()
})

test('ignores changes to gitignored files', async () => {
  const repo = createRepo()
  repo.write('.gitignore', 'build/\n')
  repo.commit('ignore build output')
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()
  await expect(unstaged(window)).toContainText('No changes')

  await window.waitForTimeout(1500) // let opening the repository settle
  const since = await lastCommandId(window)
  for (let i = 0; i < 5; i++) {
    repo.write(`build/out-${i}.js`, `${i}\n`)
    await window.waitForTimeout(200)
  }
  await window.waitForTimeout(2500)
  // Git was asked whether the files are ignored, and nothing refreshed.
  const ran = await commandsSince(window, since)
  expect(ran.some((args) => args.includes('check-ignore'))).toBe(true)
  expect(ran.filter((args) => args.includes('status'))).toEqual([])

  // A real change still shows up.
  repo.write('src/app.ts', 'x\n')
  await expect(unstaged(window)).toContainText('app.ts')
  await app.close()
})

test('lists thousands of changed files, rendering only those on screen', async () => {
  const repo = createRepo()
  for (let i = 0; i < 2000; i++) repo.write(`gen/file-${String(i).padStart(4, '0')}.txt`, `${i}\n`)
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)
  await window.getByRole('tab', { name: /Changes/ }).click()

  // The header counts (and acts on) every file...
  await expect(unstaged(window)).toContainText('Unstaged (2000)')
  const rows = unstaged(window).locator('[data-change-row]')
  await expect(rows.first()).toBeVisible()
  // ...but only the rows on screen (and a few either side) exist.
  expect(await rows.count()).toBeLessThan(200)

  // End jumps to the last file, scrolling it into view and showing its diff.
  await rows.first().click()
  await window.keyboard.press('End')
  const last = unstaged(window).locator('[data-path="gen/file-1999.txt"]')
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport()
  await app.close()
})

test('closes even when the UI is stuck', async () => {
  const { app, window } = await launch()
  await expect(window.getByRole('button', { name: 'Open repository' }).first()).toBeVisible()
  // Wait for the window itself to go: on macOS the app stays running (in
  // the dock) after its last window closes, so the process doesn't exit.
  const closed = window.waitForEvent('close', { timeout: 20_000 })
  // Freeze the UI with an endless loop, then click the window's close button.
  await app.evaluate(({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows()
    void win?.webContents.executeJavaScript('for (;;) {}')
    setTimeout(() => win?.close(), 500)
  })
  const started = Date.now()
  await closed
  // Forced after FORCE_CLOSE_MS (5 s) at the latest, rather than never.
  expect(Date.now() - started).toBeLessThan(15_000)
  await app.close()
})
