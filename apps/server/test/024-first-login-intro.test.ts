import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { issueSetupCode } from '../src/modules/auth/setup-code.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createUserWithSession } from './support/users.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const host = 'localhost'

describe('024-first-login-intro: the intro flag against a real Postgres', () => {
  let postgres: StartedPostgreSqlContainer
  let database: Database
  let ipCounter = 0
  const cleanups: (() => Promise<void>)[] = []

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

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
  })

  async function launch() {
    const auth = await createAuth(database)
    const test = await buildTestApp({ database, auth })
    test.readiness.markMigrated()
    await test.app.ready()
    const ip = `10.1.0.${String(++ipCounter)}`
    const request = (
      method: 'GET' | 'POST',
      url: string,
      init: { payload?: object; cookie?: string } = {},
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
        ...(init.payload ? { payload: init.payload } : {}),
      })
    return { ...test, auth, request }
  }

  const rowOf = async (id: string) =>
    (await database.db.select().from(users).where(eq(users.id, id)))[0]

  it('AC-1: the migration marks every existing user as seen and not made by an admin', async () => {
    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-intro-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0020')
    writeFileSync(journalPath, JSON.stringify(journal))
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('drop database if exists upgraded_intro')
    await admin.query('create database upgraded_intro')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_intro'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.migrate(shippedMigrations)
      const [row] = await upgraded.db.select().from(users)
      expect(row?.introSeenAt).toBeInstanceOf(Date)
      expect(row?.createdByAdmin).toBe(false)
    } finally {
      await upgraded.close()
    }
  })

  it('AC-1: the setup wizard leaves the account unseen and not made by an admin, and /me says so', async () => {
    const app = await launch()
    await issueSetupCode(database, app.logger)
    const code = String(
      app.capture.lines().find((line) => typeof line['setupCode'] === 'string')?.['setupCode'],
    )
    const response = await app.request('POST', '/api/v1/setup', {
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
    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ introSeen: false, createdByAdmin: false })
    const [row] = await database.db.select().from(users)
    expect(row?.introSeenAt).toBeNull()
    expect(row?.createdByAdmin).toBe(false)
  })

  it('AC-1: users an admin makes are marked, basic and admin alike', async () => {
    const app = await launch()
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
      expect(row?.createdByAdmin).toBe(true)
      expect(row?.introSeenAt).toBeNull()
    }
    const me = await app.request('GET', '/api/v1/me', { cookie: owner.cookie })
    expect(me.json()).toMatchObject({ introSeen: false, createdByAdmin: false })
  })

  it('AC-2: marking seen answers 204, keeps the first time on a second call and leaves others alone', async () => {
    const app = await launch()
    const alice = await createUserWithSession(database, app.auth, { username: 'alice' })
    const bob = await createUserWithSession(database, app.auth, { username: 'bob' })
    expect(
      (await app.request('POST', '/api/v1/me/intro/seen', { cookie: alice.cookie })).statusCode,
    ).toBe(204)
    const first = (await rowOf(alice.id))?.introSeenAt
    expect(first).toBeInstanceOf(Date)
    expect(
      (await app.request('GET', '/api/v1/me', { cookie: alice.cookie })).json<{
        introSeen: boolean
      }>().introSeen,
    ).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(
      (await app.request('POST', '/api/v1/me/intro/seen', { cookie: alice.cookie })).statusCode,
    ).toBe(204)
    expect((await rowOf(alice.id))?.introSeenAt?.getTime()).toBe(first?.getTime())
    expect((await rowOf(bob.id))?.introSeenAt).toBeNull()
  })

  it('AC-2: without a session it answers 401', async () => {
    const app = await launch()
    expect((await app.request('POST', '/api/v1/me/intro/seen')).statusCode).toBe(401)
  })
})
