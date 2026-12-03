/**
 * Soak test: keeps Trellis busy for a while and checks it doesn't slowly
 * use more memory or leave processes behind. Skipped unless SOAK_MINUTES is
 * set, because it's long:
 *
 *   SOAK_MINUTES=30 xvfb-run -a pnpm test:e2e e2e/soak.spec.ts
 *
 * The activity loop edits and deletes files (some gitignored), stages and
 * commits, switches branches, and hides and shows the window, all with a
 * history view and the Changes view open. Every few seconds it samples the
 * memory of every Trellis process (Electron's app.getAppMetrics) and the
 * number of git processes running on the machine. At the end it compares
 * the last part of the run with the first: a leak shows up as steady growth.
 */
import { execFileSync } from 'node:child_process'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { cleanupTempDirs, createRepo, launch, openRepo } from './helpers'

const MINUTES = Number(process.env.SOAK_MINUTES ?? 0)

test.afterAll(cleanupTempDirs)

interface Sample {
  at: number
  /** Total working set of all Trellis processes, in MB. */
  memoryMb: number
  /** Number of Trellis (Electron) processes. */
  processes: number
  /** git processes running on the machine. */
  git: number
}

async function sample(app: ElectronApplication, started: number): Promise<Sample> {
  const metrics = await app.evaluate(({ app }) =>
    app.getAppMetrics().map((m) => m.memory.workingSetSize),
  )
  return {
    at: Math.round((Date.now() - started) / 1000),
    memoryMb: Math.round(metrics.reduce((sum, kb) => sum + kb, 0) / 1024),
    processes: metrics.length,
    git: gitProcessCount(),
  }
}

/** How many git processes are running (all users; the test machine runs little else). */
function gitProcessCount(): number {
  try {
    const out =
      process.platform === 'win32'
        ? execFileSync('tasklist', ['/FI', 'IMAGENAME eq git.exe', '/NH'], { encoding: 'utf8' })
        : execFileSync('ps', ['-eo', 'comm'], { encoding: 'utf8' })
    return out.split('\n').filter((line) => /^git(\.exe)?\b/.test(line.trim())).length
  } catch {
    return 0
  }
}

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

test('stays steady under a long stretch of everyday use', async () => {
  test.skip(!MINUTES, 'Set SOAK_MINUTES to run the soak test.')
  test.setTimeout((MINUTES + 5) * 60_000)

  const repo = createRepo()
  repo.write('.gitignore', 'build/\n')
  repo.commit('ignore build output')
  repo.git('branch', 'other')
  const { app, window } = await launch()
  await openRepo(app, window, repo.path)

  const started = Date.now()
  const samples: Sample[] = []
  let round = 0
  while (Date.now() - started < MINUTES * 60_000) {
    round++
    // Edits, some to ignored files, and a commit now and then.
    for (let i = 0; i < 5; i++) repo.write(`src/file-${i}.txt`, `round ${round}\n`)
    repo.write(`build/out-${round % 10}.js`, `${round}\n`)
    if (round % 5 === 0) repo.commit(`round ${round}`)
    if (round % 7 === 0) {
      // Commit, then switch branches in the terminal, like a user would.
      repo.write('src/switch.txt', `round ${round}\n`)
      repo.commit(`before switching (round ${round})`)
      repo.git('switch', round % 14 === 0 ? 'main' : 'other')
    }
    // Look at both views, and hide the window for a while.
    await window.getByRole('tab', { name: round % 2 ? /Changes/ : /History/ }).click()
    if (round % 11 === 0) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide())
      await window.waitForTimeout(3000)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show())
    }
    await window.waitForTimeout(1500)
    if (round % 3 === 0) samples.push(await sample(app, started))
  }

  // Let the last refreshes finish, then compare the end with the start.
  await window.waitForTimeout(5000)
  samples.push(await sample(app, started))
  console.log(JSON.stringify({ rounds: round, samples }, null, 1))
  test.info().annotations.push({ type: 'soak', description: JSON.stringify(samples.at(-1)) })

  const tenth = Math.max(1, Math.floor(samples.length / 10))
  const early = samples.slice(tenth, tenth * 2) // skip warm-up
  const late = samples.slice(-tenth)
  // Some growth is normal (caches filling up); a leak grows without end.
  expect(average(late.map((s) => s.memoryMb))).toBeLessThan(
    average(early.map((s) => s.memoryMb)) * 1.5 + 50,
  )
  expect(Math.max(...late.map((s) => s.processes))).toBeLessThanOrEqual(
    Math.max(...early.map((s) => s.processes)) + 1,
  )
  // Nothing left running once things are quiet.
  expect(samples.at(-1)!.git).toBeLessThanOrEqual(2)
  await app.close()
})
