import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { appVersion } from '@nightjar/shared/version'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createDatabase, type Database } from '../src/database.ts'
import { users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { issueSetupCode } from '../src/modules/auth/setup-code.ts'
import { start } from '../src/start.ts'
import { captureLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createUserWithSession } from './support/users.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const host = 'localhost'
const runningVersion = '0.8.0'

describe('029-whats-new: the seen version against a real Postgres', () => {
  let postgres: StartedPostgreSqlContainer
  let database: Database
  let ipCounter = 0

  beforeAll(async () => {
    postgres = await startPostgres()
    database = createDatabase(postgres.getConnectionUri(), createLogger({ level: 'silent' }))
    await database.migrate(shippedMigrations)
  })

  afterAll(async () => {
    await database.close()
    await postgres.stop()
  })

  beforeEach(async () => {
    await database.db.execute(sql`truncate users cascade`)
  })

  async function launch(version?: string) {
    const auth = await createAuth(database)
    const test = await buildTestApp({
      database,
      auth,
      ...(version === undefined ? {} : { appVersion: version }),
    })
    test.readiness.markMigrated()
    await test.app.ready()
    const ip = `10.2.0.${String(++ipCounter)}`
    const request = (
      method: 'GET' | 'POST',
      url: string,
      init: { payload?: object | string; cookie?: string } = {},
    ) =>
      test.app.inject({
        method,
        url,
        remoteAddress: ip,
        headers: {
          host,
          origin: `http://${host}`,
          ...(init.cookie ? { cookie: init.cookie } : {}),
        },
        ...(init.payload === undefined ? {} : { payload: init.payload }),
      })
    return { ...test, auth, request }
  }

  const versionOf = async (id: string) =>
    (await database.db.select().from(users).where(eq(users.id, id)))[0]?.lastSeenVersion

  const setVersion = (id: string, version: string) =>
    database.db.update(users).set({ lastSeenVersion: version }).where(eq(users.id, id))

  const seen = (
    app: Awaited<ReturnType<typeof launch>>,
    cookie: string,
    payload: object | string | undefined,
  ) =>
    app.request('POST', '/api/v1/me/whats-new/seen', {
      cookie,
      ...(payload === undefined ? {} : { payload }),
    })

  it('AC-1: the migration gives every existing user 0.7.0', async () => {
    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-whats-new-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0023')
    writeFileSync(journalPath, JSON.stringify(journal))
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('drop database if exists upgraded_whats_new')
    await admin.query('create database upgraded_whats_new')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_whats_new'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      for (const name of ['one', 'two']) {
        await upgraded.db.execute(
          sql`insert into users (id, name, username) values (gen_random_uuid(), ${name}, ${name})`,
        )
      }
      await upgraded.migrate(shippedMigrations)
      const rows = await upgraded.db.select().from(users)
      expect(rows).toHaveLength(2)
      expect(rows.map((row) => row.lastSeenVersion)).toEqual(['0.7.0', '0.7.0'])
    } finally {
      await upgraded.close()
    }
  })

  it('AC-1: the setup wizard and an admin creating users set the running version, and /me returns it', async () => {
    const app = await launch(runningVersion)
    await issueSetupCode(database, app.logger)
    const code = String(
      app.capture.lines().find((line) => typeof line['setupCode'] === 'string')?.['setupCode'],
    )
    const setup = await app.request('POST', '/api/v1/setup', {
      payload: {
        setupCode: code,
        username: 'first',
        name: 'First',
        password: 'correct horse battery',
        uiLanguage: 'en',
        timeZone: 'Europe/Budapest',
        transcriptionEnabled: false,
      },
    })
    expect(setup.statusCode).toBe(201)
    expect(setup.json()).toMatchObject({ lastSeenVersion: runningVersion })
    const [first] = await database.db.select().from(users).where(eq(users.username, 'first'))
    expect(first?.lastSeenVersion).toBe(runningVersion)

    const owner = await createUserWithSession(database, app.auth, {
      username: 'owner',
      isAdmin: true,
    })
    for (const isAdmin of [false, true]) {
      const username = isAdmin ? 'madeadmin' : 'madebasic'
      const response = await app.request('POST', '/api/v1/admin/users', {
        cookie: owner.cookie,
        payload: { name: username, username, isAdmin, password: 'correct horse battery' },
      })
      expect(response.statusCode).toBe(201)
      const [row] = await database.db.select().from(users).where(eq(users.username, username))
      expect(row?.lastSeenVersion).toBe(runningVersion)
    }

    const me = await app.request('GET', '/api/v1/me', { cookie: owner.cookie })
    expect(me.json()).toMatchObject({ lastSeenVersion: '0.7.0' })
    expect(await versionOf(owner.id)).toBe('0.7.0')
  })

  it('AC-2: it stores the version, never lowers it and caps it at the running version', async () => {
    const app = await launch(runningVersion)
    const alice = await createUserWithSession(database, app.auth, { username: 'alice' })
    const bob = await createUserWithSession(database, app.auth, { username: 'bob' })
    await setVersion(alice.id, '0.7.0')
    await setVersion(bob.id, '0.7.0')

    expect((await seen(app, alice.cookie, { version: '0.8.0' })).statusCode).toBe(204)
    expect(await versionOf(alice.id)).toBe('0.8.0')
    expect(await versionOf(bob.id)).toBe('0.7.0')

    expect((await seen(app, alice.cookie, { version: '0.6.0' })).statusCode).toBe(204)
    expect(await versionOf(alice.id)).toBe('0.8.0')

    await setVersion(alice.id, '0.7.0')
    expect((await seen(app, alice.cookie, { version: '0.9.0' })).statusCode).toBe(204)
    expect(await versionOf(alice.id)).toBe('0.8.0')

    await setVersion(alice.id, '0.10.0')
    expect((await seen(app, alice.cookie, { version: '0.8.0' })).statusCode).toBe(204)
    expect(await versionOf(alice.id)).toBe('0.10.0')
  })

  it('AC-2: a malformed version, an extra key or no body answer 400 invalid_request', async () => {
    const app = await launch(runningVersion)
    const alice = await createUserWithSession(database, app.auth, { username: 'alice' })
    await setVersion(alice.id, '0.7.0')
    const bad: (object | undefined)[] = [
      { version: '0.8' },
      { version: 'v0.8.0' },
      { version: '0.7.99999999999' },
      { version: '0.08.0' },
      { version: '0.8.0', extra: true },
      { version: 8 },
      {},
      undefined,
    ]
    for (const payload of bad) {
      const response = await seen(app, alice.cookie, payload)
      expect(response.statusCode).toBe(400)
      expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
    }
    expect(await versionOf(alice.id)).toBe('0.7.0')
  })

  it('AC-19: a request body with an unknown field is still refused with 400', async () => {
    const app = await launch(runningVersion)
    const alice = await createUserWithSession(database, app.auth, { username: 'alice' })
    const response = await seen(app, alice.cookie, { version: '0.8.0', extra: true })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
  })

  it('AC-2: without a session it answers 401', async () => {
    const app = await launch(runningVersion)
    const response = await app.request('POST', '/api/v1/me/whats-new/seen', {
      payload: { version: '0.8.0' },
    })
    expect(response.statusCode).toBe(401)
  })

  it('AC-18: the start log line carries the running version once', async () => {
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('create database start_version')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/start_version'
    const capture = captureLogs()
    const server = await start({
      config: loadConfig({
        DATABASE_URL: url.toString(),
        PORT: '0',
        NIGHTJAR_METRICS_PORT: '0',
        NIGHTJAR_DATA_DIR: mkdtempSync(join(tmpdir(), 'nightjar-whats-new-')),
      }),
      logger: createLogger({ level: 'info', stream: capture.stream }),
      migrationsFolder: shippedMigrations,
      exit: () => undefined,
    })
    try {
      await server.ready
      const listening = capture.lines().filter((line) => line['msg'] === 'listening')
      expect(listening).toHaveLength(1)
      expect(listening[0]?.['version']).toBe(appVersion)
      expect(capture.lines().filter((line) => 'version' in line)).toHaveLength(1)
    } finally {
      await server.close()
    }
  })
})
