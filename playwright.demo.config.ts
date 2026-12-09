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

/**
 * The demo specs need an instance with demo mode on, so they run against a server of their own
 * (its own database, data folder and ports) and never touch the one the other specs share.
 */
const e2eDir = (process.env['NIGHTJAR_E2E_DIR'] ??= mkdtempSync(
  path.join(tmpdir(), 'nightjar-e2e-demo-'),
))
process.env['NIGHTJAR_E2E_SERVER_PORT'] ??= await freePort()
process.env['NIGHTJAR_E2E_WEB_PORT'] ??= await freePort()
process.env['NIGHTJAR_E2E_METRICS_PORT'] ??= await freePort()
const serverPort = process.env['NIGHTJAR_E2E_SERVER_PORT']
const webPort = process.env['NIGHTJAR_E2E_WEB_PORT']
const metricsPort = process.env['NIGHTJAR_E2E_METRICS_PORT']

export default defineConfig({
  testDir: 'e2e',
  testMatch: /030-demo.*\.spec\.ts$/,
  globalSetup: './e2e/support/global-setup.ts',
  outputDir: 'test-results',
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  fullyParallel: true,
  workers: process.env['CI'] ? 1 : '50%',
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  use: {
    baseURL: `http://localhost:${webPort}`,
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'demo', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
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
        NIGHTJAR_E2E_DEMO: 'true',
        NIGHTJAR_DEMO_GUESTS_PER_DAY: '1000',
        NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY: '600',
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
