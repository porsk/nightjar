import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { accounts, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'

const startingPassword = 'correct horse battery'
const marker = 'ZQX-SECRET-4410'

describe('011-settings-tabs: theme and password API against a real Postgres', () => {
  let postgres: StartedPostgreSqlContainer
  let database: Database
  const cleanups: (() => Promise<void>)[] = []

  beforeAll(async () => {
    postgres = await startPostgres()
    database = createDatabase(postgres.getConnectionUri(), createLogger({ level: 'silent' }))
    await database.migrate(join(import.meta.dirname, '../migrations'))
  })

  afterAll(async () => {
    await database.close()
    await postgres.stop()
  })

  beforeEach(async () => {
    await database.db.execute(sql`truncate users cascade`)
    await resetInstanceSettings(database)
    await database.db.execute(sql`drop schema if exists pgboss cascade`)
  })

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  const { launch } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  type App = Awaited<ReturnType<typeof launch>>

  const signIn = async (app: App, username: string, password: string) => {
    const response = await app.call(null, 'POST', '/api/v1/auth/sign-in/username', {
      username,
      password,
    })
    return {
      status: response.statusCode,
      cookie: response.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
    }
  }

  const storedHash = async (userId: string) => {
    const [row] = await database.db
      .select({ password: accounts.password })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
    return row?.password
  }

  const changePassword = (app: App, cookie: string, body: object) =>
    app.call({ cookie }, 'POST', '/api/v1/me/password', body)

  it('AC-3: the admin API routes still answer 403 for a basic user', async () => {
    const app = await launch()
    for (const [method, path] of [
      ['GET', '/api/v1/admin/transcription'],
      ['GET', '/api/v1/admin/users'],
    ] as const) {
      const response = await app.call(app.bob, method, path)
      expect(response.statusCode, path).toBe(403)
    }
  })

  it('AC-5: theme is system by default, PATCH saves light, dark and system, other values answer 400', async () => {
    const app = await launch()
    expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({
      theme: 'system',
    })
    for (const theme of ['light', 'dark', 'system']) {
      const saved = await app.call(app.alice, 'PATCH', '/api/v1/me/settings', { theme })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({ theme })
      expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({ theme })
    }
    await app.call(app.alice, 'PATCH', '/api/v1/me/settings', { theme: 'dark' })
    const bad = await app.call(app.alice, 'PATCH', '/api/v1/me/settings', { theme: 'blue' })
    expect(bad.statusCode).toBe(400)
    expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({
      theme: 'dark',
    })
    expect((await app.call(app.bob, 'GET', '/api/v1/me')).json()).toMatchObject({
      theme: 'system',
    })
  })

  it('AC-11: a right current password and a new one change the hash, the old one stops working', async () => {
    const app = await launch()
    const before = await storedHash(app.bob.id)
    const response = await changePassword(app, app.bob.cookie, {
      currentPassword: startingPassword,
      newPassword: 'a brand new password',
    })
    expect(response.statusCode).toBe(204)
    const after = await storedHash(app.bob.id)
    expect(after).not.toBe(before)
    expect(after?.startsWith('$argon2id$')).toBe(true)
    expect((await signIn(app, 'bob', startingPassword)).status).toBe(401)
    expect((await signIn(app, 'bob', 'a brand new password')).status).toBe(200)
  })

  it('AC-12: a wrong current password answers 400 wrong_current_password and changes nothing', async () => {
    const app = await launch()
    const before = await storedHash(app.bob.id)
    const response = await changePassword(app, app.bob.cookie, {
      currentPassword: 'not the password',
      newPassword: 'a brand new password',
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'wrong_current_password' } })
    expect(await storedHash(app.bob.id)).toBe(before)
    expect((await signIn(app, 'bob', startingPassword)).status).toBe(200)
  })

  it('AC-13: missing fields, a short and a 129 character new password answer 400 invalid_request', async () => {
    const app = await launch()
    const before = await storedHash(app.bob.id)
    const bodies = [
      {},
      { currentPassword: startingPassword },
      { newPassword: 'a brand new password' },
      { currentPassword: '', newPassword: 'a brand new password' },
      { currentPassword: startingPassword, newPassword: 'short' },
      { currentPassword: startingPassword, newPassword: 'x'.repeat(129) },
      { currentPassword: startingPassword, newPassword: 'a brand new password', extra: 1 },
    ]
    for (const body of bodies) {
      const response = await changePassword(app, app.bob.cookie, body)
      expect(response.statusCode, JSON.stringify(body)).toBe(400)
      expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
    }
    expect(await storedHash(app.bob.id)).toBe(before)
    expect((await app.call(null, 'POST', '/api/v1/me/password', {})).statusCode).toBe(401)
  })

  it('AC-14: the other session answers 401 after the change, this one stays signed in, the other stream closes', async () => {
    const app = await launch()
    const here = await signIn(app, 'alice', startingPassword)
    const elsewhere = await signIn(app, 'alice', startingPassword)
    const stream = await app.openStream(elsewhere)
    expect(stream.status).toBe(200)

    const changed = await changePassword(app, here.cookie, {
      currentPassword: startingPassword,
      newPassword: 'a brand new password',
    })
    expect(changed.statusCode).toBe(204)
    const refreshed = changed.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')

    expect((await app.call({ cookie: elsewhere.cookie }, 'GET', '/api/v1/me')).statusCode).toBe(401)
    expect(
      (await app.call({ cookie: refreshed || here.cookie }, 'GET', '/api/v1/me')).statusCode,
    ).toBe(200)
    await waitFor(() => stream.state.ended, 'the other stream to close')
  })

  it('AC-15: the 11th attempt in a minute answers 429, and the auth library route is not exposed', async () => {
    const app = await launch()
    for (let attempt = 0; attempt < 10; attempt++) {
      const response = await changePassword(app, app.bob.cookie, {
        currentPassword: 'wrong',
        newPassword: 'a brand new password',
      })
      expect(response.statusCode).toBe(400)
    }
    const limited = await changePassword(app, app.bob.cookie, {
      currentPassword: 'wrong',
      newPassword: 'a brand new password',
    })
    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toMatchObject({ error: { code: 'too_many_attempts' } })

    const hidden = await app.call(app.alice, 'POST', '/api/v1/auth/change-password', {
      currentPassword: startingPassword,
      newPassword: 'a brand new password',
    })
    expect(hidden.statusCode).toBe(404)
  })

  it('AC-18: passwords and names never reach the logs and no response holds a password or hash', async () => {
    const app = await launch()
    const typedPassword = `${marker}-old`
    await database.db.update(users).set({ name: 'Before' }).where(eq(users.id, app.bob.id))
    const wrong = await changePassword(app, app.bob.cookie, {
      currentPassword: `${marker}-wrong`,
      newPassword: `${marker}-new`,
    })
    const renamed = await app.call(app.bob, 'PATCH', '/api/v1/me/settings', {
      name: `${marker}-name`,
    })
    const ok = await changePassword(app, app.bob.cookie, {
      currentPassword: startingPassword,
      newPassword: typedPassword,
    })
    const me = await app.call(app.bob, 'GET', '/api/v1/me')
    expectNoMarkersInLogs(app.capture, [marker, startingPassword])
    for (const response of [wrong, renamed, ok, me]) {
      expect(response.body).not.toContain('argon2')
      expect(response.body).not.toContain(startingPassword)
      expect(response.body).not.toContain(typedPassword)
    }
  })
})
