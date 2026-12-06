import { defineConfig, devices } from '@playwright/test'

/** The perf suite runs against a running image (see e2e/perf/run.ts), in Chromium only: throttling uses the DevTools protocol. */
export default defineConfig({
  testDir: 'e2e/perf',
  outputDir: 'perf-results/traces',
  reporter: [['list']],
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
