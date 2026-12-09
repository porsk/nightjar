import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createLogger } from '../src/logger.ts'
import { start } from '../src/start.ts'
import { captureLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')

describe('030-demo: a running demo server', () => {
  let postgres: StartedPostgreSqlContainer
  let server: Awaited<ReturnType<typeof start>>
  let db: Client
  const capture = captureLogs()

  beforeAll(async () => {
    postgres = await startPostgres()
    const config = loadConfig({
      DATABASE_URL: postgres.getConnectionUri(),
      PORT: '0',
      NIGHTJAR_METRICS_PORT: '0',
      NIGHTJAR_DATA_DIR: mkdtempSync(join(tmpdir(), 'nightjar-demo-server-')),
      NIGHTJAR_DEMO: 'true',
      NIGHTJAR_TURNSTILE_SITE_KEY: 'site-key',
      NIGHTJAR_TURNSTILE_SECRET: 'secret',
    })
    server = await start({
      config,
      logger: createLogger({ level: 'info', stream: capture.stream }),
      migrationsFolder: shippedMigrations,
      exit: () => undefined,
      turnstile: (token) => Promise.resolve(token === 'pass'),
      jobs: { pollingIntervalSeconds: 0.5 },
    })
    await server.ready
    db = new Client({ connectionString: postgres.getConnectionUri() })
    await db.connect()
  })

  afterAll(async () => {
    await db.end()
    await server.close()
    await postgres.stop()
  })

  const jobStates = async () => {
    const { rows } = await db.query<{ state: string; total: number }>(
      `select state, count(*)::int as total from pgboss.job where name = 'demo-cleanup' group by state`,
    )
    return Object.fromEntries(rows.map((row) => [row.state, row.total]))
  }

  async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean) {
    const deadline = Date.now() + 15_000
    for (;;) {
      const value = await read()
      if (done(value) || Date.now() > deadline) return value
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  it('AC-28: the demo job runs at startup and queues itself again, with one run waiting at a time', async () => {
    const states = await eventually(jobStates, (value) => (value['completed'] ?? 0) >= 1)
    expect(states['completed']).toBeGreaterThanOrEqual(1)
    expect(states['created']).toBe(1)
    const { rows } = await db.query<{ start_after: Date }>(
      `select start_after from pgboss.job where name = 'demo-cleanup' and state = 'created'`,
    )
    const wait = (rows[0]?.start_after.getTime() ?? 0) - Date.now()
    expect(wait).toBeGreaterThan(13 * 60_000)
    expect(wait).toBeLessThanOrEqual(15 * 60_000)
  })

  it('AC-5: a visitor signs in as a guest over HTTP and lands signed in', async () => {
    const base = `http://127.0.0.1:${String(server.appPort)}`
    const setup: unknown = await (await fetch(`${base}/api/v1/setup`)).json()
    expect(setup).toEqual({ needed: true, demo: { turnstileSiteKey: 'site-key' } })

    await db.query(`insert into users (name, username, is_admin) values ('Owner', 'owner', true)`)
    const created = await fetch(`${base}/api/v1/demo/guests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language: 'hu', timeZone: 'Europe/Budapest', token: 'pass' }),
    })
    expect(created.status).toBe(201)
    const cookie = created.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ')
    const me = await fetch(`${base}/api/v1/me`, { headers: { cookie } })
    expect(me.status).toBe(200)
    expect(await me.json()).toMatchObject({ name: 'Vendég', uiLanguage: 'hu' })
  })
})
