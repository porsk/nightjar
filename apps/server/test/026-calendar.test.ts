import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, journals, recordings, transcripts } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { defaultJournalId } from '../src/modules/journals/owned.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createUserWithSession } from './support/users.ts'

const fixedNow = new Date('2026-11-26T20:14:00Z')
const marker = 'ZQX-CALENDAR-4417'

const monthKeys = [
  'activeDays',
  'days',
  'entries',
  'hasEntries',
  'longestRun',
  'month',
  'moods',
  'words',
]

interface Month {
  month: string
  days: { date: string; entries: number; mood: number | null }[]
  entries: number
  activeDays: number
  words: number
  moods: number[]
  longestRun: { days: number; start: string } | null
  hasEntries: boolean
}

interface ErrorBody {
  error: { code: string }
}

const dayRange = (from: string, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(`${from}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    return date.toISOString().slice(0, 10)
  })

const words = (count: number) => Array.from({ length: count }, (_, i) => `w${String(i)}`).join(' ')

describe('026-calendar: calendar API against a real Postgres', () => {
  let postgres: StartedPostgreSqlContainer
  let database: Database
  let clock = fixedNow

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
    clock = fixedNow
    await database.db.execute(sql`truncate users cascade`)
  })

  async function addEntry(
    userId: string,
    journalId: string,
    entryDate: string,
    options: { mood?: number; words?: number; bodyMd?: string; spoken?: (number | null)[] } = {},
  ) {
    const bodyMd = options.bodyMd ?? words(options.words ?? 0)
    const [row] = await database.db
      .insert(entries)
      .values({
        userId,
        journalId,
        entryDate,
        bodyMd,
        mood: options.mood ?? null,
        wordCount: options.words ?? 0,
      })
      .returning({ id: entries.id })
    if (!row) throw new Error('no entry')
    for (const spoken of options.spoken ?? []) {
      const [recording] = await database.db
        .insert(recordings)
        .values({
          userId,
          entryId: row.id,
          filePath: `media/${userId}/recordings/${marker}.wav`,
          mimeType: 'audio/wav',
          sizeBytes: 5,
          durationMs: 1000,
          language: 'en',
          status: 'done',
        })
        .returning({ id: recordings.id })
      if (recording && spoken !== null) {
        await database.db.insert(transcripts).values({
          userId,
          recordingId: recording.id,
          model: 'm',
          language: 'en',
          text: `${marker} ${words(spoken)}`,
          wordCount: spoken,
        })
      }
    }
  }

  async function addJournal(userId: string, name: string) {
    const [row] = await database.db.insert(journals).values({ userId, name }).returning()
    if (!row) throw new Error('no journal')
    return row.id
  }

  /** Fixture F of the spec for user U (Budapest) and user V. */
  async function launch() {
    const auth = await createAuth(database)
    const test = await buildTestApp({ database, auth, now: () => clock })
    test.readiness.markMigrated()
    await test.app.ready()
    const u = await createUserWithSession(database, auth, {
      username: 'alice',
      timeZone: 'Europe/Budapest',
    })
    const v = await createUserWithSession(database, auth, {
      username: 'bob',
      timeZone: 'Europe/Budapest',
    })
    const a = await defaultJournalId(database.db, u.id)
    const b = await addJournal(u.id, `${marker} B`)
    const c = await addJournal(u.id, `${marker} C`)

    await addEntry(u.id, a, '2026-11-01', { mood: 1, words: 7 })
    await addEntry(u.id, a, '2026-11-03', { mood: 2, words: 10 })
    await addEntry(u.id, a, '2026-11-03', { mood: 3, words: 5 })
    await addEntry(u.id, a, '2026-11-04', { spoken: [40] })
    await addEntry(u.id, a, '2026-10-31', { mood: 5 })
    for (const date of dayRange('2026-09-01', 6)) await addEntry(u.id, a, date)
    for (const date of dayRange('2026-03-10', 3)) await addEntry(u.id, a, date)
    for (const date of dayRange('2025-12-29', 5)) await addEntry(u.id, a, date)
    await addEntry(u.id, b, '2026-11-03', { mood: 5, words: 20, spoken: [30, null] })
    await addEntry(u.id, b, '2026-11-26', { words: 3 })
    await addEntry(v.id, await defaultJournalId(database.db, v.id), '2026-11-03', {
      mood: 4,
      bodyMd: `${marker} text`,
    })

    const get = (user: { cookie: string } | null, url: string) =>
      test.app.inject({ method: 'GET', url, headers: user ? { cookie: user.cookie } : {} })
    const month = async (user: { cookie: string }, query: string) => {
      const response = await get(user, `/api/v1/calendar?${query}`)
      expect(response.statusCode).toBe(200)
      return response.json<Month>()
    }
    return { ...test, auth, u, v, a, b, c, get, month }
  }

  it('AC-1: the month answer has the calendarMonth keys and the numbers of fixture F, for all journals and for one', async () => {
    const t = await launch()
    const all = await t.month(t.u, 'month=2026-11')
    expect(Object.keys(all).sort()).toEqual(monthKeys)
    expect(all).toMatchObject({
      month: '2026-11',
      days: [
        { date: '2026-11-01', entries: 1, mood: 1 },
        { date: '2026-11-03', entries: 3, mood: 3 },
        { date: '2026-11-04', entries: 1, mood: null },
        { date: '2026-11-26', entries: 1, mood: null },
      ],
      entries: 6,
      activeDays: 4,
      words: 115,
      moods: [1, 1, 1, 0, 1],
      hasEntries: true,
    })

    const onlyA = await t.month(t.u, `month=2026-11&journal=${t.a}`)
    expect(onlyA).toMatchObject({
      days: [
        { date: '2026-11-01', entries: 1, mood: 1 },
        { date: '2026-11-03', entries: 2, mood: 3 },
        { date: '2026-11-04', entries: 1, mood: null },
      ],
      entries: 4,
      activeDays: 3,
      words: 62,
      moods: [1, 1, 1, 0, 0],
    })
  })

  it('AC-1: an entry with two recordings counts each transcript once, a recording without one adds nothing', async () => {
    const t = await launch()
    const onlyB = await t.month(t.u, `month=2026-11&journal=${t.b}`)
    expect(onlyB.words).toBe(53)
    expect(onlyB.entries).toBe(2)
  })

  it('AC-2: the longest run of this year per scope, the later run wins a tie, last year never counts', async () => {
    const t = await launch()
    const run = { days: 6, start: '2026-09-01' }
    expect((await t.month(t.u, 'month=2026-11')).longestRun).toEqual(run)
    expect((await t.month(t.u, `month=2026-11&journal=${t.a}`)).longestRun).toEqual(run)
    expect((await t.month(t.u, `month=2026-11&journal=${t.b}`)).longestRun).toEqual({
      days: 1,
      start: '2026-11-26',
    })
    expect((await t.month(t.u, `month=2026-11&journal=${t.c}`)).longestRun).toBeNull()
  })

  it('AC-2: the run follows the saved time zone of the clock day', async () => {
    const t = await launch()
    const utc = await createUserWithSession(database, t.auth, { username: 'utc', timeZone: 'UTC' })
    const journal = await defaultJournalId(database.db, utc.id)
    for (const date of dayRange('2026-09-01', 6)) await addEntry(utc.id, journal, date)
    clock = new Date('2026-12-31T23:30:00Z')
    expect((await t.month(t.u, 'month=2026-11')).longestRun).toBeNull()
    expect((await t.month(utc, 'month=2026-11')).longestRun).toEqual({
      days: 6,
      start: '2026-09-01',
    })
  })

  it('AC-3: the year answer counts entries per month, January first', async () => {
    const t = await launch()
    const year = async (query: string) => {
      const response = await t.get(t.u, `/api/v1/calendar/year?${query}`)
      expect(response.statusCode).toBe(200)
      return response.json<{ year: number; months: number[] }>()
    }
    expect(await year('year=2026')).toEqual({
      year: 2026,
      months: [2, 0, 3, 0, 0, 0, 0, 0, 6, 1, 6, 0],
    })
    expect((await year('year=2025')).months[11]).toBe(3)
    expect(await year(`year=2026&journal=${t.b}`)).toEqual({
      year: 2026,
      months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0],
    })
  })

  it('AC-4: no session, a bad month or year, and a foreign or unknown journal are refused', async () => {
    const t = await launch()
    const anonymous = [
      await t.get(null, '/api/v1/calendar?month=2026-11'),
      await t.get(null, '/api/v1/calendar/year?year=2026'),
    ]
    for (const response of anonymous) {
      expect(response.statusCode).toBe(401)
      expect(response.json<ErrorBody>().error.code).toBe('unauthorized')
    }

    const invalid = [
      '/api/v1/calendar',
      '/api/v1/calendar?month=2026-13',
      '/api/v1/calendar?month=2026-1',
      '/api/v1/calendar?month=abc',
      '/api/v1/calendar?month=0000-01',
      '/api/v1/calendar/year',
      '/api/v1/calendar/year?year=26',
      '/api/v1/calendar/year?year=abcd',
    ]
    for (const url of invalid) {
      const response = await t.get(t.u, url)
      expect(response.statusCode, url).toBe(400)
      expect(response.json<ErrorBody>().error.code).toBe('invalid_request')
    }

    const vJournal = await defaultJournalId(database.db, t.v.id)
    for (const journal of [vJournal, 'nope', '00000000-0000-4000-8000-000000000000']) {
      for (const path of ['calendar?month=2026-11', 'calendar/year?year=2026']) {
        const response = await t.get(t.u, `/api/v1/${path}&journal=${journal}`)
        expect(response.statusCode, `${path} ${journal}`).toBe(404)
        expect(response.json<ErrorBody>().error.code).toBe('journal_not_found')
      }
    }
  })

  it('AC-4: a future month answers with zeros and an empty journal has no entries at all', async () => {
    const t = await launch()
    expect(await t.month(t.u, 'month=2027-05')).toEqual({
      month: '2027-05',
      days: [],
      entries: 0,
      activeDays: 0,
      words: 0,
      moods: [0, 0, 0, 0, 0],
      longestRun: { days: 6, start: '2026-09-01' },
      hasEntries: true,
    })
    const empty = await t.month(t.u, `month=2026-11&journal=${t.c}`)
    expect(empty.hasEntries).toBe(false)
    expect(empty.days).toEqual([])
    const year = await t.get(t.u, '/api/v1/calendar/year?year=2031')
    expect(year.json<{ months: number[] }>().months).toEqual(Array.from({ length: 12 }, () => 0))
  })

  it('AC-5: no marker text and no counts reach the logs', async () => {
    const t = await launch()
    await t.month(t.u, 'month=2026-11')
    await t.month(t.u, `month=2026-11&journal=${t.b}`)
    await t.get(t.u, '/api/v1/calendar/year?year=2026')
    await t.get(t.u, `/api/v1/calendar/year?year=2026&journal=${t.b}`)
    expectNoMarkersInLogs(t.capture, [marker])
    const lines = t.capture
      .lines()
      .filter(
        (line) => typeof line['route'] === 'string' && line['route'].startsWith('/api/v1/calendar'),
      )
    expect(lines.length).toBeGreaterThanOrEqual(4)
    for (const line of lines) {
      expect(Object.keys(line)).toEqual(expect.arrayContaining(['route', 'statusCode', 'method']))
      expect(JSON.stringify(line)).not.toMatch(/"(entries|words|moods|days|activeDays)"/)
    }
  })
})
