import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createDatabase, type Database } from '../src/database.ts'
import {
  accounts,
  cloudCopies,
  entries,
  journals,
  recordings,
  sessions,
  transcripts,
  users,
} from '../src/db/schema.ts'
import { transcribeQueue } from '../src/jobs.ts'
import { usersLockKey } from '../src/modules/users/routes.ts'
import { createLogger } from '../src/logger.ts'
import { start } from '../src/start.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'

const usersPath = '/api/v1/admin/users'
const startingPassword = 'correct horse battery'
const marker = 'ZQX-USER-9034'

describe('012-users-roles: user management API against a real Postgres', () => {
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

  const { launch, enableTranscription } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  type App = Awaited<ReturnType<typeof launch>>

  const create = (
    app: App,
    caller: { cookie: string },
    body: Partial<{
      name: string
      username: string
      isAdmin: boolean
      password: string
      uiLanguage: unknown
    }> = {},
  ) =>
    app.call(caller, 'POST', usersPath, {
      name: 'Carol',
      username: 'carol',
      isAdmin: false,
      password: 'carols password',
      ...body,
    })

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

  const rowOf = async (id: string) =>
    (await database.db.select().from(users).where(eq(users.id, id)))[0]

  const adminCount = async () =>
    (await database.db.select().from(users).where(eq(users.isAdmin, true))).length

  /** A second admin who is signed in, made straight in the database. */
  const secondAdmin = async (app: App) => {
    const response = await create(app, app.alice, { username: 'second.admin', isAdmin: true })
    expect(response.statusCode).toBe(201)
    const id = response.json<{ id: string }>().id
    const session = await signIn(app, 'second.admin', 'carols password')
    return { id, cookie: session.cookie }
  }

  describe('access', () => {
    it('AC-1: a basic user gets 403 forbidden on every route and nothing changes, no session gets 401', async () => {
      const app = await launch()
      const before = await database.db.select().from(users)
      const routes: ['GET' | 'POST' | 'PATCH' | 'DELETE', string, object?][] = [
        ['GET', usersPath],
        ['POST', usersPath, { name: 'X', username: 'xx1', isAdmin: true, password: 'password123' }],
        ['PATCH', `${usersPath}/${app.bob.id}`, { isAdmin: true }],
        ['DELETE', `${usersPath}/${app.alice.id}`, { confirmUsername: 'alice' }],
      ]
      for (const [method, path, payload] of routes) {
        const denied = await app.call(app.bob, method, path, payload)
        expect(denied.statusCode, `${method} ${path}`).toBe(403)
        expect(denied.json()).toMatchObject({ error: { code: 'forbidden' } })
        expect((await app.call(null, method, path, payload)).statusCode).toBe(401)
      }
      expect(await database.db.select().from(users)).toHaveLength(before.length)
      expect((await rowOf(app.bob.id))?.isAdmin).toBe(false)
    })

    it('AC-2: an admin whose role was just removed gets 403 with the session they already had', async () => {
      const app = await launch()
      const other = await secondAdmin(app)
      expect((await app.call(other, 'GET', usersPath)).statusCode).toBe(200)
      const demoted = await app.call(app.alice, 'PATCH', `${usersPath}/${other.id}`, {
        isAdmin: false,
      })
      expect(demoted.statusCode).toBe(200)
      expect((await app.call(other, 'GET', usersPath)).statusCode).toBe(403)
    })
  })

  describe('list', () => {
    it('AC-4: each item has exactly id, name, username, isAdmin, createdAt and lastSignInAt, oldest first', async () => {
      const app = await launch()
      await create(app, app.alice)
      const response = await app.call(app.alice, 'GET', usersPath)
      expect(response.statusCode).toBe(200)
      const list = response.json<{ users: Record<string, unknown>[] }>().users
      expect(list.map((user) => user['username'])).toEqual(['alice', 'bob', 'carol'])
      for (const user of list) {
        expect(Object.keys(user).sort()).toEqual([
          'createdAt',
          'id',
          'isAdmin',
          'lastSignInAt',
          'name',
          'username',
        ])
      }
    })
  })

  describe('create', () => {
    it('AC-5: creates the user with the admin time zone and defaults, who can sign in with the password', async () => {
      const app = await launch()
      const response = await create(app, app.alice, {
        name: 'Bence',
        username: ' Bence.K ',
        password: 'starting pass',
      })
      expect(response.statusCode).toBe(201)
      const created = response.json<{ id: string; username: string; isAdmin: boolean }>()
      expect(created).toMatchObject({ username: 'bence.k', isAdmin: false })
      const row = await rowOf(created.id)
      expect(row).toMatchObject({
        username: 'bence.k',
        isAdmin: false,
        uiLanguage: 'en',
        entryLanguage: 'en',
        timeZone: 'Europe/Budapest',
        theme: 'system',
      })
      const [account] = await database.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, created.id), eq(accounts.providerId, 'credential')))
      expect(account?.password?.startsWith('$argon2id$')).toBe(true)
      const session = await signIn(app, 'bence.k', 'starting pass')
      expect(session.status).toBe(200)
      expect((await app.call(session, 'GET', '/api/v1/me')).json()).toMatchObject({
        username: 'bence.k',
        isAdmin: false,
      })
    })

    it('AC-26: the picked language is the new user language and names the default journal', async () => {
      const app = await launch()
      const journalNames = async (userId: string) =>
        (await database.db.select().from(journals).where(eq(journals.userId, userId))).map(
          (journal) => journal.name,
        )
      const hu = await create(app, app.alice, { username: 'hu.user', uiLanguage: 'hu' })
      expect(hu.statusCode).toBe(201)
      const huId = hu.json<{ id: string }>().id
      expect((await rowOf(huId))?.uiLanguage).toBe('hu')
      expect(await journalNames(huId)).toEqual(['Napló'])
      const en = await create(app, app.alice, { username: 'en.user', uiLanguage: 'en' })
      const enId = en.json<{ id: string }>().id
      expect((await rowOf(enId))?.uiLanguage).toBe('en')
      expect(await journalNames(enId)).toEqual(['Journal'])
    })

    it('AC-26: a missing language falls back to the language of the admin who creates the user', async () => {
      const app = await launch()
      await database.db.update(users).set({ uiLanguage: 'hu' }).where(eq(users.id, app.alice.id))
      const response = await create(app, app.alice)
      const id = response.json<{ id: string }>().id
      expect((await rowOf(id))?.uiLanguage).toBe('hu')
      const names = await database.db.select().from(journals).where(eq(journals.userId, id))
      expect(names.map((journal) => journal.name)).toEqual(['Napló'])
    })

    it('AC-26: an invalid language answers 400 and creates nothing', async () => {
      const app = await launch()
      const total = (await database.db.select().from(users)).length
      for (const uiLanguage of ['de', '', null, 1]) {
        const response = await create(app, app.alice, { uiLanguage })
        expect(response.statusCode, String(uiLanguage)).toBe(400)
        expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
      }
      expect(await database.db.select().from(users)).toHaveLength(total)
    })

    it('AC-6: the admin role makes an admin', async () => {
      const app = await launch()
      const response = await create(app, app.alice, { isAdmin: true })
      expect(response.statusCode).toBe(201)
      const session = await signIn(app, 'carol', 'carols password')
      expect((await app.call(session, 'GET', '/api/v1/me')).json()).toMatchObject({
        isAdmin: true,
      })
      expect((await app.call(session, 'GET', usersPath)).statusCode).toBe(200)
    })

    it('AC-7: a taken username in any case answers 409 and bad bodies answer 400', async () => {
      const app = await launch()
      expect((await create(app, app.alice)).statusCode).toBe(201)
      const taken = await create(app, app.alice, { username: 'CAROL' })
      expect(taken.statusCode).toBe(409)
      expect(taken.json()).toMatchObject({ error: { code: 'username_taken' } })
      const total = (await database.db.select().from(users)).length
      const bad = [
        { username: 'a b' },
        { username: 'ab' },
        { username: 'x'.repeat(33) },
        { name: '' },
        { name: 'n'.repeat(61) },
        { password: 'short' },
        { password: 'p'.repeat(129) },
      ]
      for (const body of bad) {
        const response = await create(app, app.alice, {
          ...body,
          username: body.username ?? 'dave',
        })
        expect(response.statusCode, JSON.stringify(body)).toBe(400)
      }
      expect((await app.call(app.alice, 'POST', usersPath, { name: 'X' })).statusCode).toBe(400)
      expect(await database.db.select().from(users)).toHaveLength(total)
    })
  })

  describe('edit', () => {
    it('AC-8: saves the name, and a username in the body answers 400', async () => {
      const app = await launch()
      const renamed = await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {
        name: 'Robert',
      })
      expect(renamed.statusCode).toBe(200)
      expect(renamed.json()).toMatchObject({ name: 'Robert', username: 'bob' })
      expect((await app.call(app.bob, 'GET', '/api/v1/me')).json()).toMatchObject({
        name: 'Robert',
      })
      const username = await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {
        username: 'robert',
      })
      expect(username.statusCode).toBe(400)
      expect((await rowOf(app.bob.id))?.username).toBe('bob')
      expect(
        (await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {})).statusCode,
      ).toBe(400)
      expect(
        (await app.call(app.alice, 'PATCH', `${usersPath}/${randomUUID()}`, { name: 'X' }))
          .statusCode,
      ).toBe(404)
    })

    it('AC-9: the role changes both ways and the target open stream closes', async () => {
      const app = await launch()
      const stream = await app.openStream(app.bob)
      const promoted = await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {
        isAdmin: true,
      })
      expect(promoted.statusCode).toBe(200)
      expect((await rowOf(app.bob.id))?.isAdmin).toBe(true)
      await waitFor(() => stream.state.ended, 'the stream to close')
      expect((await app.call(app.bob, 'GET', usersPath)).statusCode).toBe(200)

      const demoted = await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {
        isAdmin: false,
      })
      expect(demoted.statusCode).toBe(200)
      expect((await rowOf(app.bob.id))?.isAdmin).toBe(false)
      expect((await app.call(app.bob, 'GET', usersPath)).statusCode).toBe(403)
    })

    it('AC-10: a new password works alone and ends every session of that user, not the admin one', async () => {
      const app = await launch()
      const second = await signIn(app, 'bob', startingPassword)
      const response = await app.call(app.alice, 'PATCH', `${usersPath}/${app.bob.id}`, {
        password: 'a reset password',
      })
      expect(response.statusCode).toBe(200)
      expect((await app.call(app.bob, 'GET', '/api/v1/me')).statusCode).toBe(401)
      expect((await app.call(second, 'GET', '/api/v1/me')).statusCode).toBe(401)
      expect((await signIn(app, 'bob', startingPassword)).status).toBe(401)
      expect((await signIn(app, 'bob', 'a reset password')).status).toBe(200)
      expect((await app.call(app.alice, 'GET', '/api/v1/me')).statusCode).toBe(200)
    })

    it('AC-11: a password for your own id answers 400 use_account_password and changes nothing', async () => {
      const app = await launch()
      await secondAdmin(app)
      const response = await app.call(app.alice, 'PATCH', `${usersPath}/${app.alice.id}`, {
        password: 'a reset password',
      })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toMatchObject({ error: { code: 'use_account_password' } })
      expect((await signIn(app, 'alice', startingPassword)).status).toBe(200)
    })
  })

  describe('last admin and self', () => {
    it('AC-12: the only admin cannot remove their own role', async () => {
      const app = await launch()
      const response = await app.call(app.alice, 'PATCH', `${usersPath}/${app.alice.id}`, {
        isAdmin: false,
      })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ error: { code: 'last_admin' } })
      expect((await rowOf(app.alice.id))?.isAdmin).toBe(true)
    })

    it('AC-13: with another admin, removing your own role works and the other one is the only admin', async () => {
      const app = await launch()
      const other = await secondAdmin(app)
      const response = await app.call(app.alice, 'PATCH', `${usersPath}/${app.alice.id}`, {
        isAdmin: false,
      })
      expect(response.statusCode).toBe(200)
      expect(await adminCount()).toBe(1)
      expect((await rowOf(other.id))?.isAdmin).toBe(true)
      expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({
        isAdmin: false,
      })
    })

    it('AC-14: two admins demoting each other at once leave exactly one admin, twenty times', async () => {
      const app = await launch()
      const other = await secondAdmin(app)
      // each request comes from its own address, so the write limit of one address does not apply
      const demote = (caller: { cookie: string }, id: string, remoteAddress: string) =>
        app.app.inject({
          method: 'PATCH',
          url: `${usersPath}/${id}`,
          remoteAddress,
          headers: { cookie: caller.cookie },
          payload: { isAdmin: false },
        })
      for (let round = 0; round < 20; round++) {
        await database.db
          .update(users)
          .set({ isAdmin: sql`${users.id} in (${app.alice.id}, ${other.id})` })
        // both requests pass the admin check, then queue on the lock and run one after the other
        const release = Promise.withResolvers<undefined>()
        const held = Promise.withResolvers<undefined>()
        const holder = database.db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(${usersLockKey})`)
          held.resolve(undefined)
          await release.promise
        })
        await held.promise
        const both = Promise.all([
          demote(app.alice, other.id, `10.2.${String(round)}.1`),
          demote(other, app.alice.id, `10.2.${String(round)}.2`),
        ])
        await waitFor(async () => {
          const waiting = await database.db.execute(
            sql`select count(*)::int as total from pg_locks where locktype = 'advisory' and not granted`,
          )
          return (waiting.rows[0] as { total: number }).total === 2
        }, 'both requests to wait for the lock')
        release.resolve(undefined)
        await holder
        const [first, second] = await both
        const label = `round ${String(round)}`
        expect([first.statusCode, second.statusCode].sort(), label).toEqual([200, 409])
        expect(await adminCount(), label).toBe(1)
      }
    })

    it('AC-14: an admin demoted while their request waits for the lock gets 403 and changes nothing', async () => {
      const app = await launch()
      const other = await secondAdmin(app)
      const release = Promise.withResolvers<undefined>()
      const held = Promise.withResolvers<undefined>()
      const holder = database.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${usersLockKey})`)
        held.resolve(undefined)
        await release.promise
      })
      await held.promise
      const request = app.call(other, 'PATCH', `${usersPath}/${app.bob.id}`, { isAdmin: true })
      await waitFor(async () => {
        const waiting = await database.db.execute(
          sql`select count(*)::int as total from pg_locks where locktype = 'advisory' and not granted`,
        )
        return (waiting.rows[0] as { total: number }).total === 1
      }, 'the request to wait for the lock')
      await database.db.update(users).set({ isAdmin: false }).where(eq(users.id, other.id))
      release.resolve(undefined)
      await holder
      const response = await request
      expect(response.statusCode).toBe(403)
      expect((await rowOf(app.bob.id))?.isAdmin).toBe(false)
    })

    it('AC-15: deleting your own id answers 409 cannot_delete_self', async () => {
      const app = await launch()
      const response = await app.call(app.alice, 'DELETE', `${usersPath}/${app.alice.id}`, {
        confirmUsername: 'alice',
      })
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ error: { code: 'cannot_delete_self' } })
      expect(await rowOf(app.alice.id)).toBeDefined()
    })
  })

  describe('delete', () => {
    it('AC-16: a different confirmUsername answers 400 and deletes nothing, spaces and capitals are ignored', async () => {
      const app = await launch()
      const wrong = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bo',
      })
      expect(wrong.statusCode).toBe(400)
      expect(wrong.json()).toMatchObject({ error: { code: 'confirmation_mismatch' } })
      expect(await rowOf(app.bob.id)).toBeDefined()
      expect(
        (await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {})).statusCode,
      ).toBe(400)
      const right = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: '  BOB ',
      })
      expect(right.statusCode).toBe(204)
      expect(await rowOf(app.bob.id)).toBeUndefined()
      expect(
        (
          await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
            confirmUsername: 'bob',
          })
        ).statusCode,
      ).toBe(404)
    })

    it('AC-17: removes the user, everything they own and their files, ends their session and frees the username', async () => {
      const app = await launch()
      const text = await app.call(app.bob, 'POST', '/api/v1/entries', { bodyMd: 'a typed entry' })
      expect(text.statusCode).toBe(201)
      const first = await app.uploadVoice(app.bob)
      const second = await app.uploadVoice(app.bob, { language: 'hu', entryDate: '2026-11-25' })
      await database.db.insert(transcripts).values({
        userId: app.bob.id,
        recordingId: first.id,
        model: 'fake',
        language: 'en',
        text: 'a transcript',
      })
      const folder = join(app.dataDir, 'media', app.bob.id)
      expect(existsSync(folder)).toBe(true)
      const stream = await app.openStream(app.bob)

      const response = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(response.statusCode).toBe(204)

      const left = async (table: typeof entries | typeof recordings | typeof transcripts) =>
        (await database.db.select().from(table).where(eq(table.userId, app.bob.id))).length
      expect(await rowOf(app.bob.id)).toBeUndefined()
      expect(
        (await database.db.select().from(accounts).where(eq(accounts.userId, app.bob.id))).length,
      ).toBe(0)
      expect(
        (await database.db.select().from(sessions).where(eq(sessions.userId, app.bob.id))).length,
      ).toBe(0)
      expect(await left(entries)).toBe(0)
      expect(await left(recordings)).toBe(0)
      expect(await left(transcripts)).toBe(0)
      expect(existsSync(folder)).toBe(false)
      expect(second.id).not.toBe(first.id)
      expect((await app.call(app.bob, 'GET', '/api/v1/me')).statusCode).toBe(401)
      await waitFor(() => stream.state.ended, 'the stream to close')
      expect((await create(app, app.alice, { username: 'bob' })).statusCode).toBe(201)
    })

    it('AC-18: a copy at the vendor is deleted by the cleanup, and a queued job ends without a retry, error or transcript', async () => {
      const app = await launch()
      expect(
        (
          await app.call(app.alice, 'PUT', '/api/v1/admin/transcription/providers/soniox/secrets', {
            apiKey: 'sk-saved-key-4412',
          })
        ).statusCode,
      ).toBe(200)
      const saved = await app.uploadVoice(app.bob)
      app.cloudServer.files.set('sf-bob', {
        data: Buffer.from('x'),
        name: 'audio.webm',
        deleted: false,
      })
      await database.db.insert(cloudCopies).values({
        providerId: 'soniox',
        recordingId: saved.id,
        userId: app.bob.id,
        vendorRef: { fileId: 'sf-bob' },
      })
      await app.jobs.enqueueTranscription({ userId: app.bob.id, recordingId: saved.id }, 1000)
      const deleted = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(deleted.statusCode).toBe(204)

      await waitFor(() => app.cloudServer.files.get('sf-bob')?.deleted, 'the vendor copy to go')
      await waitFor(
        async () => (await database.db.select().from(cloudCopies)).length === 0,
        'the copy row to go',
      )
      await waitFor(
        async () =>
          (await app.jobs.boss.findJobs(transcribeQueue, { queued: true, limit: 10 })).length === 0,
        'the queued job to finish',
      )
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(await database.db.select().from(transcripts)).toHaveLength(0)
      expect(app.capture.lines().filter((line) => line['level'] === 50)).toHaveLength(0)
      expect(
        app.capture.lines().filter((line) => line['msg'] === 'transcription failed'),
      ).toHaveLength(0)
    })

    it('AC-18: a job whose recording is deleted while it runs saves nothing, retries nothing and logs no error', async () => {
      const app = await launch()
      await enableTranscription(app)
      const release = app.fake.holdJobs()
      await app.uploadVoice(app.bob)
      await waitFor(() => app.fake.state.parallel === 1, 'the job to start')
      const deleted = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(deleted.statusCode).toBe(204)
      release()
      await waitFor(async () => {
        const jobs = await database.db.execute(
          sql`select state from pgboss.job where name = 'transcribe'`,
        )
        return jobs.rows.length > 0 && jobs.rows.every((row) => row['state'] === 'completed')
      }, 'the job to finish')
      const jobs = await database.db.execute(
        sql`select retry_count from pgboss.job where name = 'transcribe'`,
      )
      expect(jobs.rows.every((row) => row['retry_count'] === 0)).toBe(true)
      expect(await database.db.select().from(transcripts)).toHaveLength(0)
      expect(app.capture.lines().filter((line) => line['level'] === 50)).toHaveLength(0)
      expect(
        app.capture.lines().filter((line) => line['msg'] === 'transcription failed'),
      ).toHaveLength(0)
    })

    it('AC-18: a queued job of a user deleted before the worker takes it ends without a transcript, retry or error', async () => {
      const app = await launch()
      await enableTranscription(app)
      const release = app.fake.holdJobs()
      await app.uploadVoice(app.alice)
      await waitFor(() => app.fake.state.parallel === 1, 'the first job to start')
      await app.uploadVoice(app.bob)
      const deleted = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(deleted.statusCode).toBe(204)
      release()
      await waitFor(async () => {
        const jobs = await database.db.execute(
          sql`select state from pgboss.job where name = 'transcribe'`,
        )
        return jobs.rows.length === 2 && jobs.rows.every((row) => row['state'] === 'completed')
      }, 'both jobs to finish')
      const jobs = await database.db.execute(
        sql`select retry_count from pgboss.job where name = 'transcribe'`,
      )
      expect(jobs.rows.every((row) => row['retry_count'] === 0)).toBe(true)
      const saved = await database.db.select().from(transcripts)
      expect(saved.every((row) => row.userId === app.alice.id)).toBe(true)
      expect(app.fake.state.calls).toHaveLength(1)
      expect(app.capture.lines().filter((line) => line['level'] === 50)).toHaveLength(0)
    })

    it('AC-18: a copy uploaded while the user is deleted is deleted at the vendor right away', async () => {
      const app = await launch()
      await enableTranscription(app)
      const key = await app.call(
        app.alice,
        'PUT',
        '/api/v1/admin/transcription/providers/soniox/secrets',
        { apiKey: 'sk-saved-key-4412' },
      )
      expect(key.statusCode).toBe(200)
      const use = await app.call(
        app.alice,
        'POST',
        '/api/v1/admin/transcription/providers/soniox/use',
      )
      expect(use.statusCode).toBe(200)
      app.cloudServer.behaviour.delayMs = 1500
      await app.uploadVoice(app.bob)
      await waitFor(
        () => app.cloudServer.callsTo('soniox', 'POST', '/files').length > 0,
        'the upload to reach the vendor',
      )
      const deleted = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(deleted.statusCode).toBe(204)
      await waitFor(
        () =>
          app.cloudServer.callsTo('soniox', 'DELETE', '/files').length > 0 &&
          app.cloudServer.undeleted() === 0,
        'the vendor copy to be deleted',
      )
      expect(await database.db.select().from(cloudCopies)).toHaveLength(0)
    })

    it('AC-19: a server start removes media folders of users that do not exist and keeps the others', async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'nightjar-orphans-'))
      const [kept] = await database.db
        .insert(users)
        .values({ name: 'kept', username: 'kept' })
        .returning()
      const orphan = randomUUID()
      for (const name of [kept?.id ?? '', orphan, 'not-an-id']) {
        mkdirSync(join(dataDir, 'media', name, 'recordings'), { recursive: true })
        writeFileSync(join(dataDir, 'media', name, 'recordings', 'x.webm'), 'x')
      }
      const config = loadConfig({
        DATABASE_URL: postgres.getConnectionUri(),
        PORT: '0',
        NIGHTJAR_METRICS_PORT: '0',
        NIGHTJAR_DATA_DIR: dataDir,
      })
      const server = await start({
        config,
        logger: createLogger({ level: 'silent' }),
        migrationsFolder: join(import.meta.dirname, '../migrations'),
        exit: () => undefined,
      })
      try {
        await server.ready
        expect(existsSync(join(dataDir, 'media', orphan))).toBe(false)
        expect(existsSync(join(dataDir, 'media', kept?.id ?? ''))).toBe(true)
        expect(existsSync(join(dataDir, 'media', 'not-an-id'))).toBe(true)
      } finally {
        await server.close()
      }
    })

    it('AC-20: deleting one user leaves the other user data, files and sessions alone', async () => {
      const app = await launch()
      const third = await create(app, app.alice)
      const thirdId = third.json<{ id: string }>().id
      const kept = await app.uploadVoice(app.alice)
      await app.uploadVoice(app.bob)
      const deleted = await app.call(app.alice, 'DELETE', `${usersPath}/${thirdId}`, {
        confirmUsername: 'carol',
      })
      expect(deleted.statusCode).toBe(204)
      expect(existsSync(join(app.dataDir, 'media', app.alice.id))).toBe(true)
      expect(existsSync(join(app.dataDir, 'media', app.bob.id))).toBe(true)
      expect((await app.call(app.alice, 'GET', `/api/v1/entries/${kept.entryId}`)).statusCode).toBe(
        200,
      )
      expect(
        (await app.call(app.alice, 'GET', `/api/v1/recordings/${kept.id}/audio`)).statusCode,
      ).toBe(200)
      expect((await app.call(app.bob, 'GET', '/api/v1/me')).statusCode).toBe(200)
    })
  })

  describe('privacy', () => {
    it('AC-21: an admin gets 404 for every route that takes another user content, and there is no impersonation', async () => {
      const app = await launch()
      const saved = await app.uploadVoice(app.bob)
      const entry = await app.call(app.bob, 'POST', '/api/v1/entries', {
        bodyMd: `${marker} a private note`,
      })
      const entryId = entry.json<{ id: string }>().id
      const missing = randomUUID()
      const routes: [
        'GET' | 'POST' | 'PATCH' | 'DELETE',
        (id: string, entry: string) => string,
        object?,
      ][] = [
        ['GET', (_id, e) => `/api/v1/entries/${e}`],
        ['PATCH', (_id, e) => `/api/v1/entries/${e}`, { bodyMd: 'changed' }],
        ['DELETE', (_id, e) => `/api/v1/entries/${e}`],
        ['GET', (_id, e) => `/api/v1/entries/${e}/recordings`],
        ['GET', (id) => `/api/v1/recordings/${id}/audio`],
        ['GET', (id) => `/api/v1/recordings/${id}/audio?download=1`],
        ['PATCH', (id) => `/api/v1/recordings/${id}/transcript`, { text: 'x' }],
        ['POST', (id) => `/api/v1/recordings/${id}/retry`],
        ['POST', (id) => `/api/v1/recordings/${id}/retranscribe`, {}],
      ]
      for (const [method, path, payload] of routes) {
        const real = await app.call(app.alice, method, path(saved.id, entryId), payload)
        const fake = await app.call(app.alice, method, path(missing, missing), payload)
        expect(real.statusCode, `${method} ${path(saved.id, entryId)}`).toBe(404)
        expect(real.json(), `${method} ${path(saved.id, entryId)}`).toEqual(fake.json())
      }
      const everything = [
        await app.call(app.alice, 'GET', '/api/v1/entries'),
        await app.call(app.alice, 'POST', '/api/v1/search', { q: marker }),
      ]
      for (const response of everything) {
        expect(response.body).not.toContain(entryId)
        expect(response.body).not.toContain(saved.id)
        expect(response.body).not.toContain(marker)
      }
      await enableTranscription(app)
      const aliceStream = await app.openStream(app.alice)
      const bobStream = await app.openStream(app.bob)
      await app.uploadVoice(app.bob)
      await waitFor(
        () => bobStream.seen.some((event) => event.type === 'recording.updated'),
        'a live event for Bob',
      )
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(aliceStream.seen).toEqual([])
      for (const path of [
        '/api/v1/auth/admin/impersonate-user',
        '/api/v1/auth/impersonate-user',
        '/api/v1/admin/impersonate',
      ]) {
        expect((await app.call(app.alice, 'POST', path, { userId: app.bob.id })).statusCode).toBe(
          404,
        )
      }
      expect((await app.call(app.bob, 'GET', `/api/v1/entries/${entryId}`)).statusCode).toBe(200)
    })
  })

  describe('limits and logs', () => {
    it('AC-22: the 31st write in a minute answers 429', async () => {
      const app = await launch()
      for (let attempt = 0; attempt < 10; attempt++) {
        for (const [method, path] of [
          ['POST', usersPath],
          ['PATCH', `${usersPath}/${randomUUID()}`],
          ['DELETE', `${usersPath}/${randomUUID()}`],
        ] as const) {
          const response = await app.call(app.alice, method, path, {})
          expect(response.statusCode, `${method} ${String(attempt)}`).toBe(400)
        }
      }
      const limited = await app.call(app.alice, 'DELETE', `${usersPath}/${randomUUID()}`, {})
      expect(limited.statusCode).toBe(429)
    })

    it('AC-23: names, usernames and passwords never reach the logs, which name users by id', async () => {
      const app = await launch()
      const created = await create(app, app.alice, {
        name: `${marker}-name`,
        username: 'zqx.user.9034',
        password: `${marker}-pass1`,
      })
      const id = created.json<{ id: string }>().id
      await create(app, app.alice, { username: 'zqx.user.9034', password: `${marker}-pass2` })
      await app.call(app.alice, 'PATCH', `${usersPath}/${id}`, { name: `${marker}-renamed` })
      await app.call(app.alice, 'PATCH', `${usersPath}/${id}`, { password: `${marker}-reset` })
      await app.call(app.alice, 'DELETE', `${usersPath}/${id}`, {
        confirmUsername: `${marker}-wrong`,
      })
      await app.call(app.alice, 'DELETE', `${usersPath}/${id}`, {
        confirmUsername: 'zqx.user.9034',
      })
      expectNoMarkersInLogs(app.capture, [marker, 'zqx.user.9034'])
    })
  })
})
