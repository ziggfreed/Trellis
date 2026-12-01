// End-to-end tests: launch the real built app and click through it.
// Run with `pnpm test:e2e` (builds first). On Linux without a display, wrap
// the command in `xvfb-run` (CI does this).
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  // How long each check (expect) keeps retrying. GitHub's shared Windows
  // machines are sometimes half as fast as usual, and Playwright's default
  // of 5 seconds then cuts off steps that are merely slow (git commands,
  // starting the app). This only gives slow machines more time; what's
  // checked is unchanged.
  expect: { timeout: process.env.CI ? 10_000 : 5_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 1, // Electron apps share the single-instance lock, so run one at a time
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off' },
})
