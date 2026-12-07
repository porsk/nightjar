import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { countWords } from '@nightjar/shared/words'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import {
  entries,
  instanceSettings,
  journals,
  photos,
  recordings,
  transcripts,
  users,
} from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { issueSetupCode } from '../src/modules/auth/setup-code.ts'
import { createWordCountBackfillHandler } from '../src/modules/stats/backfill.ts'
import { captureLogs, expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const password = 'correct horse battery'
const meStats = '/api/v1/me/stats'
const adminStats = (id: string) => `/api/v1/admin/users/${id}/stats`
const signInPath = '/api/v1/auth/sign-in/username'
const fixedNow = new Date('2026-12-06T08:12:00Z')

const ownKeys = [
  'entries',
  'favourites',
  'journals',
  'lastSignInAt',
  'memberSince',
  'photos',
  'recordingMs',
  'recordings',
  'voiceEntries',
  'wordsSpoken',
  'wordsWritten',
  'writtenEntries',
]
const adminKeys = ownKeys.filter((key) => key !== 'photos' && key !== 'favourites')

const words = (count: number) => Array.from({ length: count }, (_, i) => `w${String(i)}`).join(' ')

describe('025-user-stats: stored word counts, last sign-in and stats routes against a real Postgres', () => {
  let postgres: StartedPostgreSqlContainer
  let database: Database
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
    await resetInstanceSettings(database)
    await database.db.update(instanceSettings).set({ setupCodeHash: null })
    await database.db.execute(sql`drop schema if exists pgboss cascade`)
  })

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  const { launch, enableTranscription, doneStatus } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  const entryRow = async (id: string) =>
    (await database.db.select().from(entries).where(eq(entries.id, id)))[0]
  const transcriptRow = async (recordingId: string) =>
    (
      await database.db.select().from(transcripts).where(eq(transcripts.recordingId, recordingId))
    )[0]
  const userRow = async (id: string) =>
    (await database.db.select().from(users).where(eq(users.id, id)))[0]

  const defaultJournal = async (userId: string) => {
    const [row] = await database.db.select().from(journals).where(eq(journals.userId, userId))
    if (!row) throw new Error('no journal')
    return row.id
  }

  async function addEntry(userId: string, journalId: string, bodyMd: string, favourite = false) {
    const [row] = await database.db
      .insert(entries)
      .values({
        userId,
        journalId,
        entryDate: '2026-11-20',
        bodyMd,
        wordCount: countWords(bodyMd),
        isFavourite: favourite,
      })
      .returning({ id: entries.id })
    if (!row) throw new Error('no entry')
    return row.id
  }

  async function addRecording(
    userId: string,
    entryId: string,
    seconds: number,
    transcriptWords: number | undefined,
  ) {
    const [row] = await database.db
      .insert(recordings)
      .values({
        userId,
        entryId,
        filePath: `media/${userId}/recordings/x.wav`,
        mimeType: 'audio/wav',
        sizeBytes: 5,
        durationMs: seconds * 1000,
        language: 'en',
        status: 'done',
      })
      .returning({ id: recordings.id })
    if (!row) throw new Error('no recording')
    if (transcriptWords !== undefined) {
      const text = words(transcriptWords)
      await database.db.insert(transcripts).values({
        userId,
        recordingId: row.id,
        model: 'm',
        language: 'en',
        text,
        wordCount: countWords(text),
      })
    }
    return row.id
  }

  /** User U of the spec: 2 journals, 5 entries, 4 recordings, 3 photos, 2 favourites. */
  async function seedU(userId: string) {
    const first = await defaultJournal(userId)
    const [second] = await database.db
      .insert(journals)
      .values({ userId, name: 'Second' })
      .returning({ id: journals.id })
    const secondId = second?.id ?? ''
    const a = await addEntry(userId, first, words(10), true)
    const b = await addEntry(userId, first, words(25))
    const c = await addEntry(userId, secondId, '', true)
    await addEntry(userId, secondId, '')
    const e = await addEntry(userId, secondId, words(7))
    await addRecording(userId, a, 60, 100)
    await addRecording(userId, a, 90, 50)
    await addRecording(userId, b, 30, 0)
    await addRecording(userId, c, 1200, undefined)
    for (let n = 0; n < 3; n++) {
      await database.db.insert(photos).values({
        userId,
        entryId: e,
        width: 1,
        height: 1,
        sizeBytes: 1,
      })
    }
  }

  describe('data', () => {
    it('AC-2: the migration backfills last sign-in and adds the indexes, the backfill job counts every row once', async () => {
      const before = mkdtempSync(join(tmpdir(), 'nightjar-before-stats-'))
      cpSync(shippedMigrations, before, { recursive: true })
      const journalPath = join(before, 'meta', '_journal.json')
      const parsed = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
      parsed.entries = parsed.entries.filter((entry) => entry.tag < '0021')
      writeFileSync(journalPath, JSON.stringify(parsed))
      const admin = new Client({ connectionString: postgres.getConnectionUri() })
      await admin.connect()
      await admin.query('create database upgraded_stats')
      await admin.end()
      const url = new URL(postgres.getConnectionUri())
      url.pathname = '/upgraded_stats'
      const capture = captureLogs()
      const logger = createLogger({ level: 'info', stream: capture.stream })
      const upgraded = createDatabase(url.toString(), logger)
      const marker = 'ZQX-STATS-5521'
      try {
        await upgraded.migrate(before)
        const { db } = upgraded
        await db.execute(sql`
          insert into users (id, name, username) values
            ('00000000-0000-4000-8000-000000000001', 'One', 'one'),
            ('00000000-0000-4000-8000-000000000002', 'Two', 'two')`)
        await db.execute(sql`
          insert into journals (user_id, name, is_default)
          select id, ${marker}, true from users`)
        await db.execute(sql`
          insert into sessions (user_id, token, expires_at, created_at) values
            ('00000000-0000-4000-8000-000000000001', 't1', now() + interval '1 day', '2026-11-01T10:00:00Z'),
            ('00000000-0000-4000-8000-000000000001', 't2', now() + interval '1 day', '2026-11-20T10:00:00Z')`)
        await db.execute(sql`
          insert into entries (user_id, journal_id, entry_date, body_md)
          select users.id, journals.id, '2026-11-01', ${`${marker} Ma reggel korán keltem.`}
          from users join journals on journals.user_id = users.id`)
        await db.execute(sql`
          insert into recordings (id, user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status)
          select gen_random_uuid(), user_id, id, 'f', 'audio/wav', 1, 1000, 'en', 'done' from entries`)
        await db.execute(sql`
          insert into transcripts (user_id, recording_id, model, language, text)
          select user_id, id, 'm', 'en', ${`${marker} one two three`} from recordings`)
        const [sessionBefore] = (
          await db.execute<{ updated_at: Date }>(
            sql`select updated_at from entries order by id limit 1`,
          )
        ).rows

        await upgraded.migrate(shippedMigrations)

        const rows = (
          await db.execute<{ id: string; last_sign_in_at: Date | null }>(
            sql`select id, last_sign_in_at from users order by id`,
          )
        ).rows
        expect(new Date(String(rows[0]?.last_sign_in_at)).toISOString()).toBe(
          '2026-11-20T10:00:00.000Z',
        )
        expect(rows[1]?.last_sign_in_at).toBeNull()
        const indexes = (
          await db.execute<{ indexname: string }>(
            sql`select indexname from pg_indexes where indexname in ('recordings_user_idx', 'transcripts_user_idx', 'photos_user_idx')`,
          )
        ).rows
        expect(indexes).toHaveLength(3)

        const run = createWordCountBackfillHandler({ database: upgraded, logger })
        await run()
        const counted = (
          await db.execute<{ e: number; t: number }>(
            sql`select (select min(word_count) from entries) as e, (select min(word_count) from transcripts) as t`,
          )
        ).rows[0]
        expect(counted).toEqual({ e: countWords(`${marker} Ma reggel korán keltem.`), t: 4 })
        expect(
          (await db.execute(sql`select 1 from entries where word_count is null`)).rows,
        ).toHaveLength(0)
        const [sessionAfter] = (
          await db.execute<{ updated_at: Date }>(
            sql`select updated_at from entries order by id limit 1`,
          )
        ).rows
        expect(sessionAfter?.updated_at).toEqual(sessionBefore?.updated_at)

        const logged = capture
          .lines()
          .filter((line) => line['msg'] === 'word count backfill finished')
        expect(logged).toHaveLength(1)
        await run()
        expect(
          capture.lines().filter((line) => line['msg'] === 'word count backfill finished'),
        ).toHaveLength(1)
        expectNoMarkersInLogs(capture, [marker])
      } finally {
        await upgraded.close()
      }
    })

    it('AC-3: every write path keeps word_count equal to the count of the stored text', async () => {
      const app = await launch({ fake: { text: 'fresh words only here' } })
      await enableTranscription(app)

      const created = await app.call(app.alice, 'POST', '/api/v1/entries', {
        bodyMd: 'Ma reggel korán keltem.',
      })
      const entryId = created.json<{ id: string }>().id
      expect((await entryRow(entryId))?.wordCount).toBe(4)
      await app.call(app.alice, 'PATCH', `/api/v1/entries/${entryId}`, {
        bodyMd: 'Duna-parton 2026-ban ő is ott volt',
      })
      const edited = await entryRow(entryId)
      expect(edited?.wordCount).toBe(6)
      await app.call(app.alice, 'PATCH', `/api/v1/entries/${entryId}`, { mood: 3 })
      expect((await entryRow(entryId))?.wordCount).toBe(6)

      const saved = await app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26' })
      expect((await entryRow(saved.entryId))?.wordCount).toBe(0)
      await doneStatus(app, saved.id)
      const done = await transcriptRow(saved.id)
      expect(done?.wordCount).toBe(countWords(done?.text ?? ''))
      expect(done?.wordCount).toBe(4)

      const patched = await app.call(
        app.alice,
        'PATCH',
        `/api/v1/recordings/${saved.id}/transcript`,
        { text: 'one two three five eight' },
      )
      expect(patched.statusCode).toBe(200)
      const handEdited = await transcriptRow(saved.id)
      expect(handEdited).toMatchObject({ text: 'one two three five eight', wordCount: 5 })

      const again = await app.call(
        app.alice,
        'POST',
        `/api/v1/recordings/${saved.id}/retranscribe`,
        { replaceEdited: true },
      )
      expect(again.statusCode).toBe(200)
      await waitFor(
        async () => (await transcriptRow(saved.id))?.text === 'fresh words only here',
        'the new transcript',
      )
      const redone = await transcriptRow(saved.id)
      expect(redone?.wordCount).toBe(countWords(redone?.text ?? ''))
    })

    it('AC-4: a sign-in sets last_sign_in_at, nothing else does, the setup wizard sets it, the list shows it', async () => {
      const app = await launch({ now: fixedNow })
      const aliceBefore = await userRow(app.alice.id)
      expect(aliceBefore?.lastSignInAt).toBeNull()

      const wrong = await app.call(null, 'POST', signInPath, {
        username: 'alice',
        password: 'not the password',
      })
      expect(wrong.statusCode).toBeGreaterThanOrEqual(400)
      expect((await userRow(app.alice.id))?.lastSignInAt).toBeNull()

      await app.call(app.alice, 'GET', '/api/v1/auth/get-session')
      await app.call(app.alice, 'GET', '/api/v1/me')
      expect((await userRow(app.alice.id))?.lastSignInAt).toBeNull()

      const ok = await app.call(null, 'POST', signInPath, { username: 'alice', password })
      expect(ok.statusCode).toBe(200)
      expect((await userRow(app.alice.id))?.lastSignInAt).toEqual(fixedNow)
      expect((await userRow(app.bob.id))?.lastSignInAt).toBeNull()

      const listed = await app.call(app.alice, 'GET', '/api/v1/admin/users')
      const list = listed.json<{ users: Record<string, unknown>[] }>().users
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
      expect(list.map((user) => user['lastSignInAt'])).toEqual([fixedNow.toISOString(), null])

      await database.db.update(users).set({ lastSignInAt: null }).where(eq(users.id, app.alice.id))
      const changed = await app.call(app.alice, 'POST', '/api/v1/me/password', {
        currentPassword: password,
        newPassword: 'another long password',
      })
      expect(changed.statusCode).toBe(204)
      expect((await userRow(app.alice.id))?.lastSignInAt).toBeNull()
    })

    it('AC-4: the setup wizard signs the first admin in and records it', async () => {
      await database.db.execute(sql`truncate users cascade`)
      const auth = await createAuth(database)
      const test = await buildTestApp({ database, auth, now: () => fixedNow })
      test.readiness.markMigrated()
      await issueSetupCode(database, test.logger)
      await test.app.ready()
      const code = String(
        test.capture.lines().find((line) => typeof line['setupCode'] === 'string')?.['setupCode'],
      )
      const response = await test.app.inject({
        method: 'POST',
        url: '/api/v1/setup',
        remoteAddress: '10.9.0.1',
        headers: { host: 'nightjar.test', origin: 'http://nightjar.test' },
        payload: {
          setupCode: code,
          username: 'owner',
          name: 'Owner',
          password,
          uiLanguage: 'en',
          timeZone: 'UTC',
          transcriptionEnabled: false,
        },
      })
      await test.app.close()
      expect(response.statusCode).toBe(201)
      const [row] = await database.db.select().from(users)
      expect(row?.lastSignInAt).toEqual(fixedNow)
    })
  })

  describe('routes', () => {
    it('AC-5: me/stats has exactly the own keys and the caller numbers, 401 without a session', async () => {
      const app = await launch()
      await seedU(app.alice.id)
      const bobJournal = await defaultJournal(app.bob.id)
      const bobEntry = await addEntry(app.bob.id, bobJournal, words(500), true)
      await addRecording(app.bob.id, bobEntry, 999, 777)
      const signedAt = new Date('2026-12-05T20:40:00Z')
      await database.db
        .update(users)
        .set({ lastSignInAt: signedAt })
        .where(eq(users.id, app.alice.id))

      const response = await app.call(app.alice, 'GET', meStats)
      expect(response.statusCode).toBe(200)
      const body = response.json<Record<string, unknown>>()
      expect(Object.keys(body).sort()).toEqual(ownKeys)
      const alice = await userRow(app.alice.id)
      expect(body).toEqual({
        memberSince: alice?.createdAt.toISOString(),
        lastSignInAt: signedAt.toISOString(),
        journals: 2,
        entries: 5,
        voiceEntries: 3,
        writtenEntries: 2,
        recordings: 4,
        recordingMs: 1_380_000,
        wordsWritten: 42,
        wordsSpoken: 150,
        photos: 3,
        favourites: 2,
      })
      expect((await app.call(null, 'GET', meStats)).statusCode).toBe(401)

      const empty = await app.call(app.bob, 'GET', meStats)
      expect(empty.json()).toMatchObject({ entries: 1, wordsWritten: 500, wordsSpoken: 777 })
    })

    it('AC-6: the admin route shows the totals only, and a basic user can never read it', async () => {
      const app = await launch()
      await seedU(app.bob.id)

      const response = await app.call(app.alice, 'GET', adminStats(app.bob.id))
      expect(response.statusCode).toBe(200)
      const body = response.json<Record<string, unknown>>()
      expect(Object.keys(body).sort()).toEqual(adminKeys)
      expect(body).toMatchObject({
        journals: 2,
        entries: 5,
        voiceEntries: 3,
        writtenEntries: 2,
        recordings: 4,
        recordingMs: 1_380_000,
        wordsWritten: 42,
        wordsSpoken: 150,
      })

      const own = await app.call(app.alice, 'GET', adminStats(app.alice.id))
      expect(own.statusCode).toBe(200)
      expect(own.json()).toMatchObject({ journals: 1, entries: 0, recordingMs: 0 })

      for (const id of [randomId(), 'not-an-id', '123']) {
        const missing = await app.call(app.alice, 'GET', adminStats(id))
        expect(missing.statusCode, id).toBe(404)
        expect(missing.json()).toMatchObject({ error: { code: 'user_not_found' } })
      }

      for (const id of [app.alice.id, app.bob.id]) {
        const denied = await app.call(app.bob, 'GET', adminStats(id))
        expect(denied.statusCode).toBe(403)
        expect(denied.json()).toMatchObject({ error: { code: 'forbidden' } })
      }
      expect((await app.call(null, 'GET', adminStats(app.bob.id))).statusCode).toBe(401)

      await database.db.update(users).set({ isAdmin: false }).where(eq(users.id, app.alice.id))
      expect((await app.call(app.alice, 'GET', adminStats(app.bob.id))).statusCode).toBe(403)
    })

    it('AC-7: no marker text reaches the logs and the stats lines hold no numbers', async () => {
      const marker = 'ZQX-STATS-7703'
      const app = await launch({ fake: { text: `${marker} spoken` } })
      await enableTranscription(app)
      await database.db
        .update(users)
        .set({ name: `${marker} name` })
        .where(eq(users.id, app.bob.id))
      await database.db.insert(journals).values({ userId: app.bob.id, name: `${marker} journal` })
      const created = await app.call(app.bob, 'POST', '/api/v1/entries', {
        bodyMd: `${marker} written`,
      })
      expect(created.statusCode).toBe(201)
      const saved = await app.uploadVoice(app.bob, { language: 'en', entryDate: '2026-11-26' })
      await doneStatus(app, saved.id)
      await database.db.execute(sql`update entries set word_count = null`)
      await database.db.execute(sql`update transcripts set word_count = null`)
      await createWordCountBackfillHandler({ database, logger: app.logger })()
      expect((await app.call(app.bob, 'GET', meStats)).statusCode).toBe(200)
      expect((await app.call(app.alice, 'GET', adminStats(app.bob.id))).statusCode).toBe(200)

      expectNoMarkersInLogs(app.capture, [marker])
      const statsLines = app.capture
        .lines()
        .filter((line) => typeof line['route'] === 'string' && line['route'].includes('stats'))
      expect(statsLines).toHaveLength(2)
      for (const line of statsLines) {
        expect(
          Object.keys(line).filter((key) => /words|entries|recording|journal|photo/i.test(key)),
        ).toEqual([])
      }
    })
  })
})

const randomId = () => '00000000-0000-4000-8000-0000000000ff'
