import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { appVersion } from '@nightjar/shared/version'
import { splitWords } from '@nightjar/shared/words'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { accounts, demoDays, entries, sessions, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { createDemoCleanupHandler } from '../src/modules/demo/cleanup.ts'
import type { DemoOptions } from '../src/modules/demo/routes.ts'
import { createStorage } from '../src/storage.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createUserWithSession } from './support/users.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const host = 'localhost'

describe('030-demo: guests against a real Postgres', () => {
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
    await database.db.execute(sql`truncate users, demo_days cascade`)
  })

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
  })

  const nextIp = () => `10.30.0.${String(++ipCounter)}`

  async function launch(options: { demo?: Partial<DemoOptions> | false } = {}) {
    const dataDir = mkdtempSync(join(tmpdir(), 'nightjar-demo-'))
    const storage = createStorage(dataDir)
    const auth = await createAuth(database)
    const checked: { token: string; ip: string }[] = []
    const demo: DemoOptions | undefined =
      options.demo === false
        ? undefined
        : {
            turnstileSiteKey: 'site-key-123',
            guestsPerDay: 100,
            transcribeMsPerDay: 60 * 60_000,
            verifyTurnstile: (token, ip) => {
              checked.push({ token, ip })
              return Promise.resolve(token === 'pass')
            },
            ...options.demo,
          }
    const test = await buildTestApp({
      database,
      auth,
      storage,
      appVersion,
      ...(demo ? { demo } : {}),
    })
    test.readiness.markMigrated()
    await test.app.ready()
    cleanups.push(() => test.app.close())

    const request = (
      method: 'GET' | 'POST',
      url: string,
      init: { payload?: object; cookie?: string; ip?: string } = {},
    ) =>
      test.app.inject({
        method,
        url,
        remoteAddress: init.ip ?? nextIp(),
        headers: {
          host,
          origin: `http://${host}`,
          ...(init.cookie ? { cookie: init.cookie } : {}),
        },
        ...(init.payload ? { payload: init.payload } : {}),
      })

    const ensureAdmin = async () => {
      if ((await count('users', sql`is_admin and guest_expires_at is null`)) > 0) return
      await database.db
        .insert(users)
        .values({ name: 'Owner', username: 'owner', isAdmin: true, timeZone: 'UTC' })
    }

    const newGuest = async (
      body: { language?: 'hu' | 'en'; timeZone?: string; token?: string } = {},
      ip = nextIp(),
    ) => {
      await ensureAdmin()
      const response = await request('POST', '/api/v1/demo/guests', {
        ip,
        payload: { language: 'en', timeZone: 'Europe/Budapest', token: 'pass', ...body },
      })
      const cookie = response.cookies.map((entry) => `${entry.name}=${entry.value}`).join('; ')
      return { response, cookie, ip, me: response.json<{ id: string }>() }
    }
    return { ...test, auth, storage, dataDir, request, newGuest, ensureAdmin, checked }
  }

  const count = async (table: string, where = sql`true`) => {
    const { rows } = await database.db.execute<{ total: number }>(
      sql`select count(*)::int as total from ${sql.identifier(table)} where ${where}`,
    )
    return rows[0]?.total ?? 0
  }

  const guestRows = sql`guest_expires_at is not null`

  const dayRow = async () => {
    const [row] = await database.db.select().from(demoDays)
    return row
  }

  it('AC-1: without demo mode /setup has no demo, the demo routes answer 404 and the CSP has no Cloudflare host', async () => {
    const { request, newGuest, auth } = await launch({ demo: false })
    const setup = await request('GET', '/api/v1/setup')
    expect(setup.json()).toEqual({ needed: true, demo: null })
    expect((await newGuest()).response.statusCode).toBe(404)
    expect(setup.headers['content-security-policy']).not.toContain('cloudflare')

    const user = await createUserWithSession(database, auth, { username: 'sam' })
    expect((await request('GET', '/api/v1/demo/status', { cookie: user.cookie })).statusCode).toBe(
      404,
    )
    expect(
      (await request('POST', '/api/v1/demo/restart', { cookie: user.cookie })).statusCode,
    ).toBe(404)

    expect((await request('GET', '/api/v1/demo/status')).statusCode).toBe(404)
    expect((await request('POST', '/api/v1/demo/restart')).statusCode).toBe(404)
    expect((await request('POST', '/api/v1/demo/guests')).statusCode).toBe(404)
  })

  it('AC-1: with demo mode but no admin account yet, no guest is made and setup is still needed', async () => {
    const { request } = await launch()
    const response = await request('POST', '/api/v1/demo/guests', {
      payload: { language: 'en', timeZone: 'Europe/Budapest', token: 'pass' },
    })
    expect(response.statusCode).toBe(404)
    expect(await count('users')).toBe(0)
  })

  it('AC-1: guests do not end first-run setup', async () => {
    const { newGuest, request, ensureAdmin } = await launch()
    await ensureAdmin()
    expect((await newGuest()).response.statusCode).toBe(201)
    await database.db.delete(users).where(sql`not ${guestRows}`)
    expect((await request('GET', '/api/v1/setup')).json()).toMatchObject({ needed: true })
  })

  it('AC-4: with demo mode /setup carries the site key and the CSP allows Cloudflare for scripts and frames', async () => {
    const { request } = await launch()
    const setup = await request('GET', '/api/v1/setup')
    expect(setup.json()).toEqual({ needed: true, demo: { turnstileSiteKey: 'site-key-123' } })
    const csp = String(setup.headers['content-security-policy'])
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com")
    expect(csp).toContain('frame-src https://challenges.cloudflare.com')
  })

  it.each([
    {
      language: 'en' as const,
      name: 'Guest',
      zone: 'Pacific/Auckland',
      journals: ['Journal', 'Work', 'Kitchen'],
    },
    {
      language: 'hu' as const,
      name: 'Vendég',
      zone: 'Europe/Budapest',
      journals: ['Napló', 'Munka', 'Konyha'],
    },
  ])(
    'AC-5 AC-6: a $language guest gets its language, time zone and the sample journal',
    async ({ language, name, zone, journals }) => {
      const { newGuest, request, dataDir } = await launch()
      const { response, cookie, me } = await newGuest({ language, timeZone: zone })

      expect(response.statusCode).toBe(201)
      const body = response.json<Record<string, unknown>>()
      expect(body).toMatchObject({
        name,
        uiLanguage: language,
        entryLanguage: language,
        timeZone: zone,
        isAdmin: false,
        introSeen: true,
        lookbacks: true,
        dailyPrompt: true,
        lastSeenVersion: appVersion,
      })
      expect(typeof body['guestExpiresAt']).toBe('string')
      expect(String(body['username'])).toMatch(/^guest-[0-9a-f]{8}$/)

      const [row] = await database.db.select().from(users).where(eq(users.id, me.id))
      expect(row?.guestLanguage).toBe(language)
      const hoursLeft = ((row?.guestExpiresAt?.getTime() ?? 0) - Date.now()) / 3_600_000
      expect(hoursLeft).toBeGreaterThan(23.9)
      expect(hoursLeft).toBeLessThanOrEqual(24)

      expect(await count('journals', sql`user_id = ${me.id}`)).toBe(3)
      const journalList = await request('GET', '/api/v1/journals', { cookie })
      expect(
        journalList
          .json<{ journals: { name: string }[] }>()
          .journals.map((journal) => journal.name)
          .sort(),
      ).toEqual([...journals].sort())
      expect(await count('entries', sql`user_id = ${me.id}`)).toBe(17)
      expect(await count('entries', sql`user_id = ${me.id} and is_favourite`)).toBeGreaterThan(2)
      expect(await count('entries', sql`user_id = ${me.id} and mood is not null`)).toBeGreaterThan(
        10,
      )
      expect(await count('entries', sql`user_id = ${me.id} and prompt_text is not null`)).toBe(1)
      expect(await count('photos', sql`user_id = ${me.id}`)).toBe(4)
      expect(await count('recordings', sql`user_id = ${me.id}`)).toBe(1)
      expect(await count('transcripts', sql`user_id = ${me.id}`)).toBe(1)
      expect(existsSync(join(dataDir, 'media', me.id))).toBe(true)
    },
  )

  it('AC-5: the session cookie signs the guest in, and the session ends at the guest expiry without being stretched', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me } = await newGuest()

    const first = await request('GET', '/api/v1/me', { cookie })
    expect(first.statusCode).toBe(200)
    expect(first.json<{ guestExpiresAt: string }>().guestExpiresAt).toBeTruthy()
    await request('GET', '/api/v1/me', { cookie })

    const [row] = await database.db.select().from(users).where(eq(users.id, me.id))
    const [session] = await database.db.select().from(sessions).where(eq(sessions.userId, me.id))
    expect(session?.expiresAt.getTime()).toBe(row?.guestExpiresAt?.getTime())
  })

  it('AC-27: a guest whose time is up gets 401', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me } = await newGuest()
    await database.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, me.id))
    expect((await request('GET', '/api/v1/me', { cookie })).statusCode).toBe(401)
  })

  it('AC-27: a guest whose time is up gets 401 even when the client drops the do-not-remember cookie', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me } = await newGuest()
    const sessionOnly = cookie
      .split('; ')
      .filter((part) => !part.includes('dont_remember'))
      .join('; ')
    expect(sessionOnly).not.toBe(cookie)
    expect((await request('GET', '/api/v1/me', { cookie: sessionOnly })).statusCode).toBe(200)
    await database.db
      .update(users)
      .set({ guestExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(users.id, me.id))
    expect((await request('GET', '/api/v1/me', { cookie: sessionOnly })).statusCode).toBe(401)
  })

  it('AC-7: a failed bot check creates no guest and counts as blocked', async () => {
    const { newGuest, metrics } = await launch()
    const { response } = await newGuest({ token: 'wrong' })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'demo_bot_check_failed' } })
    expect(await count('users', guestRows)).toBe(0)
    expect((await dayRow())?.blocked).toBe(1)
    expect(await metrics.registry.metrics()).toContain(
      'nightjar_demo_blocked_total{reason="bot"} 1',
    )
  })

  it('AC-7: a check that cannot be answered counts as failed', async () => {
    const { newGuest } = await launch({ demo: { verifyTurnstile: () => Promise.resolve(false) } })
    expect((await newGuest()).response.statusCode).toBe(400)
  })

  it('AC-7: a request without the right fields is refused before any check', async () => {
    const { request, checked } = await launch()
    const response = await request('POST', '/api/v1/demo/guests', {
      payload: { language: 'fr', timeZone: 'Nowhere/Land', token: 'pass' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
    expect(checked).toHaveLength(0)
  })

  it('AC-8: the fourth guest from one address in an hour is turned away and counted', async () => {
    const { newGuest, metrics } = await launch()
    const ip = '10.99.0.1'
    for (let n = 0; n < 3; n++) expect((await newGuest({}, ip)).response.statusCode).toBe(201)
    const fourth = await newGuest({}, ip)
    expect(fourth.response.statusCode).toBe(429)
    expect(fourth.response.json()).toMatchObject({ error: { code: 'too_many_attempts' } })
    expect(await count('users', guestRows)).toBe(3)
    expect((await dayRow())?.blocked).toBe(1)
    expect(await metrics.registry.metrics()).toContain(
      'nightjar_demo_blocked_total{reason="ip_limit"} 1',
    )
    expect((await newGuest({}, '10.99.0.2')).response.statusCode).toBe(201)
  })

  it('AC-8: failed bot checks do not use up the address, only guests do', async () => {
    const { newGuest } = await launch()
    const ip = '10.99.0.3'
    for (let n = 0; n < 3; n++) {
      expect((await newGuest({ token: 'wrong' }, ip)).response.statusCode).toBe(400)
    }
    expect((await newGuest({}, ip)).response.statusCode).toBe(201)
    expect((await dayRow())?.blocked).toBe(3)
  })

  it('AC-9: once today has as many guests as the cap, the next is turned away with demo_full', async () => {
    const { newGuest, metrics } = await launch({ demo: { guestsPerDay: 2 } })
    expect((await newGuest()).response.statusCode).toBe(201)
    expect((await newGuest()).response.statusCode).toBe(201)
    const third = await newGuest()
    expect(third.response.statusCode).toBe(429)
    expect(third.response.json()).toMatchObject({ error: { code: 'demo_full' } })
    expect(await count('users', guestRows)).toBe(2)
    const day = await dayRow()
    expect(day).toMatchObject({ guests: 2, blocked: 1 })
    expect(await metrics.registry.metrics()).toContain(
      'nightjar_demo_blocked_total{reason="full"} 1',
    )
  })

  it('AC-32: the day counts guests with their language, and the metrics count them', async () => {
    const { newGuest, metrics } = await launch()
    await newGuest({ language: 'hu' })
    await newGuest({ language: 'en' })
    await newGuest({ language: 'en' })
    expect(await dayRow()).toMatchObject({ guests: 3, guestsHu: 1, guestsEn: 2, blocked: 0 })
    const text = await metrics.registry.metrics()
    expect(text).toContain('nightjar_demo_guests_created_total 3')
    expect(text).toContain('nightjar_demo_transcribed_seconds_total')
    expect(text).toContain('# TYPE nightjar_demo_blocked_total counter')
  })

  it('AC-10: a guest has no account row, cannot sign in with a password and cannot change it', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me, response } = await newGuest()
    expect(await count('accounts', sql`user_id = ${me.id}`)).toBe(0)
    expect(await database.db.select().from(accounts).where(eq(accounts.userId, me.id))).toEqual([])

    const username = response.json<{ username: string }>().username
    const signIn = await request('POST', '/api/v1/auth/sign-in/username', {
      payload: { username, password: 'correct horse battery' },
    })
    expect(signIn.statusCode).toBe(401)

    const change = await request('POST', '/api/v1/me/password', {
      cookie,
      payload: { currentPassword: 'old password', newPassword: 'a brand new password' },
    })
    expect(change.statusCode).toBe(403)
    expect(change.json()).toMatchObject({ error: { code: 'demo_guest' } })
  })

  it('AC-11: the photos load, the recording plays, the voice entry has its transcript and search finds a word', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me } = await newGuest({ language: 'en' })

    const photoRows = await database.db.execute<{ id: string }>(
      sql`select id from photos where user_id = ${me.id}`,
    )
    expect(photoRows.rows).toHaveLength(4)
    for (const { id } of photoRows.rows) {
      const full = await request('GET', `/api/v1/photos/${id}`, { cookie })
      expect(full.statusCode).toBe(200)
      expect(full.headers['content-type']).toBe('image/jpeg')
      expect(full.rawPayload.length).toBeGreaterThan(10_000)
      const thumb = await request('GET', `/api/v1/photos/${id}/thumb`, { cookie })
      expect(thumb.headers['content-type']).toBe('image/webp')
    }

    const recording = await database.db.execute<{ id: string; entry_id: string }>(
      sql`select id, entry_id from recordings where user_id = ${me.id}`,
    )
    const audio = await request('GET', `/api/v1/recordings/${recording.rows[0]?.id ?? ''}/audio`, {
      cookie,
    })
    expect(audio.statusCode).toBe(200)
    expect(audio.headers['content-type']).toBe('audio/wav')
    const list = await request(
      'GET',
      `/api/v1/entries/${recording.rows[0]?.entry_id ?? ''}/recordings`,
      {
        cookie,
      },
    )
    const [item] =
      list.json<{ status: string; transcript: { text: string; wordTimes: number[] } }[]>()
    expect(item?.status).toBe('done')
    expect(item?.transcript.text).toContain('Swirl the two dry powders')
    expect(item?.transcript.wordTimes).toHaveLength(
      splitWords(item?.transcript.text ?? '').length * 2,
    )

    const found = await request('POST', '/api/v1/search', { cookie, payload: { q: 'sourdough' } })
    expect(found.statusCode).toBe(200)
    expect(found.json<{ total: number }>().total).toBeGreaterThan(0)
    const inTranscript = await request('POST', '/api/v1/search', {
      cookie,
      payload: { q: 'powders' },
    })
    expect(inTranscript.json<{ total: number }>().total).toBe(1)
  })

  it('AC-11: a Hungarian guest finds Hungarian words', async () => {
    const { newGuest, request } = await launch()
    const { cookie } = await newGuest({ language: 'hu' })
    const found = await request('POST', '/api/v1/search', { cookie, payload: { q: 'kovászos' } })
    expect(found.json<{ total: number }>().total).toBeGreaterThan(0)
  })

  it('AC-12: Ma has a look-back from a month ago and from a year ago, and no entry is after now', async () => {
    const { newGuest, request } = await launch()
    const { cookie, me } = await newGuest({ language: 'en', timeZone: 'Pacific/Auckland' })
    const me2 = await request('GET', '/api/v1/me', { cookie })
    expect(me2.statusCode).toBe(200)
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Pacific/Auckland' }).format(
      new Date(),
    )

    const lookbacks = await request('GET', `/api/v1/lookbacks?date=${today}`, { cookie })
    expect(lookbacks.statusCode).toBe(200)
    const found = lookbacks.json<{ lookbacks: { unit: string; count: number }[] }>().lookbacks
    expect(found.map((item) => `${item.unit}:${String(item.count)}`)).toEqual(
      expect.arrayContaining(['month:1', 'year:1']),
    )

    const month = await request('GET', `/api/v1/calendar?month=${today.slice(0, 7)}`, { cookie })
    const calendar = month.json<{ days: { mood: number | null }[] }>()
    expect(calendar.days.some((day) => day.mood !== null)).toBe(true)

    const [latest] = await database.db
      .select({
        at: sql<Date>`max(${entries.createdAt})`,
        day: sql<string>`max(${entries.entryDate})`,
      })
      .from(entries)
      .where(eq(entries.userId, me.id))
    expect(new Date(latest?.at ?? 0).getTime()).toBeLessThan(Date.now())
    expect((latest?.day ?? '') <= today).toBe(true)
  })

  it('AC-13: the guest has seen the intro and the current release notes', async () => {
    const { newGuest, request } = await launch()
    const { cookie } = await newGuest()
    const me = (await request('GET', '/api/v1/me', { cookie })).json<{
      introSeen: boolean
      lastSeenVersion: string
    }>()
    expect(me).toMatchObject({ introSeen: true, lastSeenVersion: appVersion })
  })

  it('AC-23: starting over deletes the guest and its files and makes a new one in the same language and time zone', async () => {
    const { newGuest, request, dataDir } = await launch()
    const first = await newGuest({ language: 'hu', timeZone: 'Asia/Tokyo' })

    const restarted = await request('POST', '/api/v1/demo/restart', { cookie: first.cookie })
    expect(restarted.statusCode).toBe(201)
    const next = restarted.json<{ id: string; uiLanguage: string; timeZone: string }>()
    expect(next.id).not.toBe(first.me.id)
    expect(next).toMatchObject({ uiLanguage: 'hu', timeZone: 'Asia/Tokyo' })

    expect(await count('users', sql`id = ${first.me.id}`)).toBe(0)
    expect(await count('entries', sql`user_id = ${first.me.id}`)).toBe(0)
    expect(existsSync(join(dataDir, 'media', first.me.id))).toBe(false)
    expect(existsSync(join(dataDir, 'media', next.id))).toBe(true)
    expect(await count('entries', sql`user_id = ${next.id}`)).toBe(17)
    expect(await dayRow()).toMatchObject({ guests: 2, guestsHu: 2 })

    const newCookie = restarted.cookies.map((entry) => `${entry.name}=${entry.value}`).join('; ')
    expect((await request('GET', '/api/v1/me', { cookie: newCookie })).statusCode).toBe(200)
    expect((await request('GET', '/api/v1/me', { cookie: first.cookie })).statusCode).toBe(401)
  })

  it('AC-23: starting over counts for the address limit and is only for guests', async () => {
    const { newGuest, request, auth } = await launch()
    const ip = '10.98.0.1'
    const first = await newGuest({}, ip)
    const second = await request('POST', '/api/v1/demo/restart', { cookie: first.cookie, ip })
    const third = await request('POST', '/api/v1/demo/restart', {
      cookie: second.cookies.map((entry) => `${entry.name}=${entry.value}`).join('; '),
      ip,
    })
    expect(second.statusCode).toBe(201)
    expect(third.statusCode).toBe(201)
    const fourth = await request('POST', '/api/v1/demo/restart', {
      cookie: third.cookies.map((entry) => `${entry.name}=${entry.value}`).join('; '),
      ip,
    })
    expect(fourth.statusCode).toBe(429)

    const user = await createUserWithSession(database, auth, { username: 'sam' })
    expect(
      (await request('POST', '/api/v1/demo/restart', { cookie: user.cookie })).statusCode,
    ).toBe(403)
    expect((await request('POST', '/api/v1/demo/restart')).statusCode).toBe(401)
  })

  it('AC-17: the status counts only what the guest made on top of the sample journal', async () => {
    const { newGuest, request, auth } = await launch()
    const { cookie, me } = await newGuest({ language: 'en' })
    const status = async () =>
      (await request('GET', '/api/v1/demo/status', { cookie })).json<{
        expiresAt: string
        transcriptionPaused: boolean
        limits: Record<string, { used: number; max: number } | number>
      }>()

    const fresh = await status()
    expect(fresh.limits).toMatchObject({
      maxRecordingMs: 60_000,
      maxUploadBytes: 10 * 1024 * 1024,
      entries: { used: 0, max: 5 },
      recordings: { used: 0, max: 5 },
      photos: { used: 0, max: 5 },
    })
    expect(fresh.transcriptionPaused).toBe(false)
    expect(new Date(fresh.expiresAt).getTime()).toBeGreaterThan(Date.now())

    for (let n = 0; n < 2; n++) {
      await request('POST', '/api/v1/entries', { cookie, payload: { bodyMd: `own ${String(n)}` } })
    }
    expect((await status()).limits['entries']).toEqual({ used: 2, max: 5 })

    const user = await createUserWithSession(database, auth, { username: 'sam' })
    expect((await request('GET', '/api/v1/demo/status', { cookie: user.cookie })).statusCode).toBe(
      403,
    )
    expect(me.id).toBeTruthy()
  })

  it('AC-26: the cleanup deletes guests past their expiry with everything they own and keeps the rest', async () => {
    const { newGuest, auth, storage, dataDir } = await launch()
    const stale = await newGuest()
    const live = await newGuest()
    const real = await createUserWithSession(database, auth, { username: 'sam' })
    const before = await dayRow()
    await database.db
      .update(users)
      .set({ guestExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(users.id, stale.me.id))

    const scheduled: Date[] = []
    const logs = buildLogger()
    await createDemoCleanupHandler({
      database,
      storage,
      events: { publishToUser: () => Promise.resolve() },
      logger: logs.logger,
      now: () => new Date(),
      scheduleNext: (at) => {
        scheduled.push(at)
        return Promise.resolve()
      },
    })()

    expect(await count('users', sql`id = ${stale.me.id}`)).toBe(0)
    for (const table of [
      'entries',
      'recordings',
      'transcripts',
      'photos',
      'sessions',
      'journals',
    ]) {
      expect(await count(table, sql`user_id = ${stale.me.id}`)).toBe(0)
    }
    expect(existsSync(join(dataDir, 'media', stale.me.id))).toBe(false)
    expect(await count('users', sql`id = ${live.me.id}`)).toBe(1)
    expect(existsSync(join(dataDir, 'media', live.me.id))).toBe(true)
    expect(await count('users', sql`id = ${real.id}`)).toBe(1)
    expect(await dayRow()).toEqual(before)
    expect(scheduled).toHaveLength(1)
    expect((scheduled[0]?.getTime() ?? 0) - Date.now()).toBeGreaterThan(14 * 60_000)
    expect((scheduled[0]?.getTime() ?? 0) - Date.now()).toBeLessThanOrEqual(15 * 60_000)
  })

  it('AC-26: the cleanup queues the next run even when it fails, and runs the release hook after deleting', async () => {
    const { storage } = await launch()
    const scheduled: Date[] = []
    let released = 0
    const run = (fails: boolean) =>
      createDemoCleanupHandler({
        database,
        storage,
        events: { publishToUser: () => Promise.resolve() },
        logger: buildLogger().logger,
        now: () => new Date(),
        scheduleNext: (at) => {
          scheduled.push(at)
          return Promise.resolve()
        },
        releaseHeldTranscriptions: () => {
          released++
          return fails ? Promise.reject(new Error('boom')) : Promise.resolve()
        },
      })()
    await run(false)
    await expect(run(true)).rejects.toThrow('boom')
    expect(released).toBe(2)
    expect(scheduled).toHaveLength(2)
  })

  it('AC-26: a run whose next-run queueing failed does it again when retried, so the loop goes on', async () => {
    const { storage } = await launch()
    const scheduled: Date[] = []
    let failures = 1
    const run = createDemoCleanupHandler({
      database,
      storage,
      events: { publishToUser: () => Promise.resolve() },
      logger: buildLogger().logger,
      now: () => new Date(),
      scheduleNext: (at) => {
        if (failures-- > 0) return Promise.reject(new Error('queue down'))
        scheduled.push(at)
        return Promise.resolve()
      },
    })
    await expect(run()).rejects.toThrow('queue down')
    await run()
    expect(scheduled).toHaveLength(1)
  })

  it('AC-31: no log line holds the token, the secret, the address, entry text or file names', async () => {
    const { newGuest, request, capture } = await launch({
      demo: { verifyTurnstile: (token) => Promise.resolve(token === 'pass') },
    })
    const ip = '198.51.100.77'
    const { cookie, me } = await newGuest({ token: 'pass' }, ip)
    await newGuest({ token: 'a-bad-token-value' }, ip)
    await request('GET', '/api/v1/me', { cookie, ip })
    await request('POST', '/api/v1/demo/restart', { cookie, ip })

    const output = capture.text()
    expect(output.length).toBeGreaterThan(0)
    for (const marker of [
      'a-bad-token-value',
      ip,
      'Coffee on the balcony',
      'Swirl the two dry powders',
      'sourdough',
      '.wav',
      '.jpg',
      '.thumb.webp',
      me.id,
    ]) {
      expect(output, marker).not.toContain(marker)
    }
  })
})

function buildLogger() {
  return { logger: createLogger({ level: 'silent' }) }
}
