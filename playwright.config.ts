import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

async function freePort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  await new Promise((resolve) => server.close(resolve))
  return String(port)
}

// Workers load this file again, so values chosen by the main process are kept from the environment.
const e2eDir = (process.env['NIGHTJAR_E2E_DIR'] ??= mkdtempSync(
  path.join(tmpdir(), 'nightjar-e2e-'),
))
process.env['NIGHTJAR_E2E_SERVER_PORT'] ??= await freePort()
process.env['NIGHTJAR_E2E_WEB_PORT'] ??= await freePort()
process.env['NIGHTJAR_E2E_METRICS_PORT'] ??= await freePort()
const serverPort = process.env['NIGHTJAR_E2E_SERVER_PORT']
const webPort = process.env['NIGHTJAR_E2E_WEB_PORT']
const metricsPort = process.env['NIGHTJAR_E2E_METRICS_PORT']

/** The perf suite has its own config and needs a running image. The demo specs need a demo instance (playwright.demo.config.ts). */
const separate = ['**/perf/**', /030-demo/]
const serial = /@serial/
const desktop = { ...devices['Desktop Chrome'] }
const phone = { ...devices['iPhone 15'] }
const onCi = Boolean(process.env['CI'])

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/support/global-setup.ts',
  outputDir: 'test-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  fullyParallel: true,
  workers: onCi ? 1 : '50%',
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  use: {
    baseURL: `http://localhost:${webPort}`,
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  // Tests tagged @serial change instance-wide state: they run after the parallel projects, one at a time.
  // A CI job runs one browser, so there a serial project waits only for its own browser.
  projects: [
    { name: 'chromium', use: desktop, grepInvert: serial, testIgnore: separate },
    {
      name: 'webkit-mobile',
      use: phone,
      grepInvert: serial,
      testIgnore: [/fake-mic/, ...separate],
    },
    {
      name: 'chromium-serial',
      use: desktop,
      grep: serial,
      testIgnore: separate,
      workers: 1,
      dependencies: onCi ? ['chromium'] : ['chromium', 'webkit-mobile'],
    },
    {
      name: 'webkit-mobile-serial',
      use: phone,
      grep: serial,
      testIgnore: [/fake-mic/, ...separate],
      workers: 1,
      dependencies: onCi ? ['webkit-mobile'] : ['chromium-serial'],
    },
  ],
  webServer: [
    // the app server serves the built web app, so the build has to be finished first
    {
      command: `pnpm --filter @nightjar/web build && pnpm --filter @nightjar/web exec vite preview --port ${webPort} --strictPort`,
      url: `http://localhost:${webPort}`,
      env: { NIGHTJAR_API_PORT: serverPort },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @nightjar/server exec node test/support/e2e-server.ts',
      url: `http://localhost:${serverPort}/readyz`,
      env: {
        PORT: serverPort,
        NIGHTJAR_METRICS_PORT: metricsPort,
        NIGHTJAR_DATA_DIR: path.join(e2eDir, 'data'),
        NIGHTJAR_WEB_DIR: path.join(import.meta.dirname, 'apps/web/dist'),
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
