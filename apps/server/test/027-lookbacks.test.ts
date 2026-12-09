import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { TimelineItem } from '@nightjar/shared'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, journals, photos, recordings, transcripts, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createUserWithSession } from './support/users.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const host = 'localhost'
const lookbacksPath = '/api/v1/lookbacks'

interface LookbackJson {
  unit: string
  count: number
  date: string
  entry: TimelineItem
  more: number
}

describe('027-lookbacks: the look-backs route and the switch against a real Postgres', () => {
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
    cleanups.push(() => test.app.close())
    const ip = `10.2.0.${String(++ipCounter)}`
    const request = (
      method: 'GET' | 'PATCH',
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
    const alice = await createUserWithSession(database, auth, {
      username: 'alice',
      timeZone: 'Europe/Budapest',
    })
    const lookbacks = async (query: string, cookie: string | null = alice.cookie) =>
      request('GET', `${lookbacksPath}${query}`, cookie === null ? {} : { cookie })
    return { ...test, auth, request, alice, lookbacks }
  }

  type App = Awaited<ReturnType<typeof launch>>

  const journalsOf = async (userId: string) => {
    const rows = await database.db.select().from(journals).where(eq(journals.userId, userId))
    const [personal] = rows
    if (!personal) throw new Error('no journal')
    return personal.id
  }

  const addJournal = async (userId: string, name: string) => {
    const [row] = await database.db.insert(journals).values({ userId, name }).returning()
    if (!row) throw new Error('no journal')
    return row.id
  }

  const addEntry = async (
    userId: string,
    journalId: string,
    entryDate: string,
    createdAt: string,
    bodyMd: string,
    mood: number | null = null,
  ) => {
    const [row] = await database.db
      .insert(entries)
      .values({ userId, journalId, entryDate, bodyMd, mood, createdAt: new Date(createdAt) })
      .returning()
    if (!row) throw new Error('no entry')
    return row.id
  }

  const addVoice = async (
    userId: string,
    entryId: string,
    durationMs: number,
    transcript: string,
  ) => {
    const [row] = await database.db
      .insert(recordings)
      .values({
        userId,
        entryId,
        filePath: `media/${userId}/recordings/${crypto.randomUUID()}.webm`,
        mimeType: 'audio/webm',
        sizeBytes: 5,
        durationMs,
        language: 'en',
        status: 'done',
      })
      .returning()
    if (!row) throw new Error('no recording')
    await database.db
      .insert(transcripts)
      .values({ userId, recordingId: row.id, model: 'fake', language: 'en', text: transcript })
  }

  const addPhotos = async (userId: string, entryId: string, count: number) => {
    for (let n = 0; n < count; n++) {
      await database.db
        .insert(photos)
        .values({ userId, entryId, width: 10, height: 10, sizeBytes: 100 })
    }
  }

  const seedFixture = async (app: App) => {
    const personal = await journalsOf(app.alice.id)
    const dreams = await addJournal(app.alice.id, 'Álmok')
    const month = await addEntry(
      app.alice.id,
      personal,
      '2026-10-26',
      '2026-10-26T06:30:00Z',
      'Első nap az új irodában.',
      3,
    )
    await addPhotos(app.alice.id, month, 2)
    const year1 = await addEntry(
      app.alice.id,
      personal,
      '2025-11-26',
      '2025-11-26T20:05:00Z',
      '',
      4,
    )
    await addVoice(app.alice.id, year1, 72_000, 'Megvettük a vonatjegyeket')
    const dream = await addEntry(
      app.alice.id,
      dreams,
      '2024-11-26',
      '2024-11-26T06:10:00Z',
      'Álmomban a nagyapám kertjében',
    )
    const snow = await addEntry(app.alice.id, personal, '2024-11-26', '2024-11-26T18:40:00Z', '', 5)
    await addVoice(app.alice.id, snow, 45_000, 'Leesett az első hó.')
    for (const [date, at] of [
      ['2026-10-25', '2026-10-25T10:00:00Z'],
      ['2025-11-27', '2025-11-27T10:00:00Z'],
      ['2026-11-26', '2026-11-26T20:14:00Z'],
    ] as const) {
      await addEntry(app.alice.id, personal, date, at, 'noise')
    }
    const bob = await createUserWithSession(database, app.auth, { username: 'bob' })
    await addEntry(bob.id, await journalsOf(bob.id), '2025-11-26', '2025-11-26T09:00:00Z', 'other')
    return { personal, dreams, month, year1, dream, snow, bob }
  }

  const timelineItem = async (app: App, date: string, id: string) => {
    const page = (
      await app.request('GET', `/api/v1/entries?date=${date}`, { cookie: app.alice.cookie })
    ).json<{ items: TimelineItem[] }>()
    const item = page.items.find((candidate) => candidate.id === id)
    if (!item) throw new Error('entry not in timeline')
    return item
  }

  it('AC-2: the fixture gives the month and year cards, each entry equal to its timeline item', async () => {
    const app = await launch()
    const ids = await seedFixture(app)

    const response = await app.lookbacks('?date=2026-11-26')
    expect(response.statusCode).toBe(200)
    const body = response.json<{ lookbacks: LookbackJson[] }>()
    expect(Object.keys(body)).toEqual(['lookbacks'])
    expect(
      body.lookbacks.map(({ unit, count, date, more }) => ({ unit, count, date, more })),
    ).toEqual([
      { unit: 'month', count: 1, date: '2026-10-26', more: 0 },
      { unit: 'year', count: 1, date: '2025-11-26', more: 0 },
      { unit: 'year', count: 2, date: '2024-11-26', more: 1 },
    ])
    for (const item of body.lookbacks) {
      expect(Object.keys(item).sort()).toEqual(['count', 'date', 'entry', 'more', 'unit'])
    }
    expect(body.lookbacks.map((item) => item.entry.id)).toEqual([ids.month, ids.year1, ids.dream])
    expect(body.lookbacks[0]?.entry.photoCount).toBe(2)
    expect(body.lookbacks[1]?.entry).toMatchObject({ hasRecordings: true, totalDurationMs: 72_000 })
    for (const item of body.lookbacks) {
      expect(item.entry).toEqual(await timelineItem(app, item.date, item.entry.id))
    }

    const personal = (await app.lookbacks(`?date=2026-11-26&journal=${ids.personal}`)).json<{
      lookbacks: LookbackJson[]
    }>()
    expect(personal.lookbacks.map((item) => item.entry.id)).toEqual([
      ids.month,
      ids.year1,
      ids.snow,
    ])
    expect(personal.lookbacks[2]?.more).toBe(0)
  })

  it('AC-3: no session is 401, bad dates and other parameters are 400, a foreign journal is 404', async () => {
    const app = await launch()
    const ids = await seedFixture(app)
    expect((await app.lookbacks('?date=2026-11-26', null)).statusCode).toBe(401)
    for (const query of ['', '?date=2026-02-30', '?date=26-11-2026', '?date=2026-11-26&x=1']) {
      const response = await app.lookbacks(query)
      expect(response.statusCode, query).toBe(400)
      expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
    }
    const bobJournal = await journalsOf(ids.bob.id)
    for (const journal of [bobJournal, crypto.randomUUID(), 'nope']) {
      const response = await app.lookbacks(`?date=2026-11-26&journal=${journal}`)
      expect(response.statusCode, journal).toBe(404)
      expect(response.json()).toMatchObject({ error: { code: 'journal_not_found' } })
    }
  })

  it('AC-3: a user with no entries gets an empty list and a first year of this year gets only the month', async () => {
    const app = await launch()
    expect((await app.lookbacks('?date=2026-11-26')).json()).toEqual({ lookbacks: [] })
    const personal = await journalsOf(app.alice.id)
    await addEntry(app.alice.id, personal, '2026-02-10', '2026-02-10T10:00:00Z', 'early')
    await addEntry(app.alice.id, personal, '2026-10-26', '2026-10-26T10:00:00Z', 'month')
    await addEntry(app.alice.id, personal, '2025-11-26', '2025-11-26T10:00:00Z', 'last year')
    const body = (await app.lookbacks('?date=2026-11-26')).json<{ lookbacks: LookbackJson[] }>()
    expect(body.lookbacks.map((item) => item.date)).toEqual(['2026-10-26', '2025-11-26'])

    await database.db.delete(entries).where(eq(entries.bodyMd, 'last year'))
    const recent = (await app.lookbacks('?date=2026-11-26')).json<{ lookbacks: LookbackJson[] }>()
    expect(recent.lookbacks.map((item) => item.date)).toEqual(['2026-10-26'])
  })

  it('AC-4: leap days, month ends and the year wrap', async () => {
    const app = await launch()
    const personal = await journalsOf(app.alice.id)
    for (const date of ['2024-02-29', '2027-02-28', '2028-01-29', '2026-12-10']) {
      await addEntry(app.alice.id, personal, date, `${date}T10:00:00Z`, 'day')
    }
    const datesOf = async (date: string) =>
      (await app.lookbacks(`?date=${date}`))
        .json<{ lookbacks: LookbackJson[] }>()
        .lookbacks.map((item) => `${item.unit}${String(item.count)} ${item.date}`)
    expect(await datesOf('2028-02-29')).toEqual(['month1 2028-01-29', 'year4 2024-02-29'])
    expect(await datesOf('2027-03-31')).toEqual([])
    expect(await datesOf('2027-03-29')).toEqual([])
    expect(await datesOf('2027-01-10')).toEqual(['month1 2026-12-10'])
  })

  it('AC-5: me has lookbacks true for new and migrated users, the patch stores it and rejects other values', async () => {
    const app = await launch()
    const meKeys = Object.keys(
      (await app.request('GET', '/api/v1/me', { cookie: app.alice.cookie })).json(),
    ).sort()
    expect(meKeys).toEqual(
      [
        'createdByAdmin',
        'currentJournalId',
        'dailyPrompt',
        'entryLanguage',
        'guestExpiresAt',
        'id',
        'introSeen',
        'isAdmin',
        'lastSeenVersion',
        'lookbacks',
        'name',
        'promptSource',
        'theme',
        'timeZone',
        'uiLanguage',
        'username',
      ].sort(),
    )
    expect(
      (await app.request('GET', '/api/v1/me', { cookie: app.alice.cookie })).json(),
    ).toMatchObject({ lookbacks: true })

    const off = await app.request('PATCH', '/api/v1/me/settings', {
      cookie: app.alice.cookie,
      payload: { lookbacks: false },
    })
    expect(off.statusCode).toBe(200)
    expect(off.json()).toMatchObject({ lookbacks: false })
    const [row] = await database.db.select().from(users).where(eq(users.id, app.alice.id))
    expect(row?.lookbacksEnabled).toBe(false)

    const again = await createUserWithSession(database, app.auth, { username: 'alice2' })
    expect(again.id).not.toBe(app.alice.id)
    const signedIn = await app.auth.api.signInUsername({
      body: { username: 'alice', password: 'correct horse battery' },
      asResponse: true,
    })
    const cookie = signedIn.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ')
    expect((await app.request('GET', '/api/v1/me', { cookie })).json()).toMatchObject({
      lookbacks: false,
    })

    const bad = await app.request('PATCH', '/api/v1/me/settings', {
      cookie: app.alice.cookie,
      payload: { lookbacks: 'no' },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json()).toMatchObject({ error: { code: 'invalid_request' } })
  })

  it('AC-5: a user from before the migration reads lookbacks true', async () => {
    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-lookbacks-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0022')
    writeFileSync(journalPath, JSON.stringify(journal))
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('drop database if exists upgraded_lookbacks')
    await admin.query('create database upgraded_lookbacks')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_lookbacks'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.migrate(shippedMigrations)
      const [row] = await upgraded.db.select().from(users)
      expect(row?.lookbacksEnabled).toBe(true)
    } finally {
      await upgraded.close()
    }
  })

  it('AC-6: no text, transcript or journal name reaches the logs, and the route logs only its pattern, status and ids', async () => {
    const app = await launch()
    const personal = await journalsOf(app.alice.id)
    const secret = await addJournal(app.alice.id, 'MARKER-journal-name')
    const written = await addEntry(
      app.alice.id,
      secret,
      '2026-10-26',
      '2026-10-26T10:00:00Z',
      'MARKER-body-text',
    )
    const voice = await addEntry(app.alice.id, personal, '2025-11-26', '2025-11-26T10:00:00Z', '')
    await addVoice(app.alice.id, voice, 1000, 'MARKER-transcript-text')
    const response = await app.lookbacks(`?date=2026-11-26&journal=${secret}`)
    expect(response.statusCode).toBe(200)
    expect((await app.lookbacks('?date=2026-11-26')).statusCode).toBe(200)

    expectNoMarkersInLogs(app.capture, [
      'MARKER-body-text',
      'MARKER-transcript-text',
      'MARKER-journal-name',
    ])
    const routeLines = app.capture
      .lines()
      .filter((line) => JSON.stringify(line).includes('lookbacks'))
    expect(routeLines.length).toBeGreaterThan(0)
    for (const line of routeLines) {
      expect(JSON.stringify(line)).not.toContain(written)
    }
  })
})
