import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { cloudCopies, entries, journals, recordings, transcripts, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAuth } from '../src/modules/auth/auth.ts'
import { issueSetupCode } from '../src/modules/auth/setup-code.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { insertEntry, seedRecordingFile } from './support/photos.ts'
import { startPostgres } from './support/postgres.ts'
import { buildTestApp } from './support/test-app.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const journalsPath = '/api/v1/journals'
const marker = 'ZQX-JOURNAL-5521'

interface JournalJson {
  id: string
  name: string
  emoji: string | null
  isDefault: boolean
  entryCount: number
  recordingCount: number
  createdAt: string
}

describe('015-journals: journals API against a real Postgres', () => {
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
  type Caller = { cookie: string }

  const list = async (app: App, user: Caller = app.alice) =>
    (await app.call(user, 'GET', journalsPath)).json<{ journals: JournalJson[]; total: number }>()

  const make = async (app: App, user: Caller, name: string, emoji?: string) => {
    const response = await app.call(user, 'POST', journalsPath, {
      name,
      ...(emoji ? { emoji } : {}),
    })
    expect(response.statusCode).toBe(201)
    return response.json<JournalJson>()
  }

  const defaultOf = async (app: App, user: Caller = app.alice) =>
    (await list(app, user)).journals.find((journal) => journal.isDefault) as JournalJson

  const newEntry = async (app: App, user: Caller, payload: object = { bodyMd: 'typed entry' }) => {
    const response = await app.call(user, 'POST', '/api/v1/entries', payload)
    expect(response.statusCode).toBe(201)
    return response.json<{ id: string; journalId: string }>()
  }

  const rowOf = async (id: string) =>
    (await database.db.select().from(entries).where(eq(entries.id, id)))[0]

  const exists = async (name: string) => {
    const { rows } = await database.db.execute<{ found: boolean }>(
      sql`select exists (select 1 from journals where lower(name) = lower(${name})) as found`,
    )
    return rows[0]?.found === true
  }

  describe('data and migration', () => {
    it('AC-1: the migration gives every user a default journal named by language and keeps every entry as it was', async () => {
      const before = mkdtempSync(join(tmpdir(), 'nightjar-before-journals-'))
      cpSync(shippedMigrations, before, { recursive: true })
      const journalPath = join(before, 'meta', '_journal.json')
      const parsed = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
      parsed.entries = parsed.entries.filter((entry) => entry.tag < '0014')
      writeFileSync(journalPath, JSON.stringify(parsed))

      const admin = new Client({ connectionString: postgres.getConnectionUri() })
      await admin.connect()
      await admin.query('create database upgraded_journals')
      await admin.end()
      const url = new URL(postgres.getConnectionUri())
      url.pathname = '/upgraded_journals'
      const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
      try {
        await upgraded.migrate(before)
        await upgraded.db.execute(sql`
          insert into users (id, name, username, ui_language) values
            (gen_random_uuid(), 'Anna', 'anna', 'hu'),
            (gen_random_uuid(), 'Ben', 'ben', 'en')`)
        await upgraded.db.execute(sql`
          insert into entries (user_id, entry_date, body_md, mood)
          select id, d::date, 'entry ' || d, (extract(day from d::date)::int % 5) + 1
          from users, unnest(array['2026-11-01', '2026-11-02', '2026-11-03']) as d`)
        const snapshot = () =>
          upgraded.db.execute(sql`
            select id, user_id, entry_date::text, body_md, search_text, mood, updated_at::text
            from entries order by id`)
        const beforeRows = (await snapshot()).rows
        expect(beforeRows).toHaveLength(6)

        await upgraded.migrate(shippedMigrations)

        expect((await snapshot()).rows).toEqual(beforeRows)
        const { rows } = await upgraded.db.execute<{
          username: string
          name: string
          is_default: boolean
          entries: number
          unmatched: number
        }>(sql`
          select users.username, journals.name, journals.is_default,
                 (select count(*)::int from entries where entries.journal_id = journals.id) as entries,
                 (select count(*)::int from entries where entries.user_id = users.id
                    and entries.journal_id <> journals.id) as unmatched
          from users join journals on journals.user_id = users.id order by users.username`)
        expect(rows).toEqual([
          { username: 'anna', name: 'Napló', is_default: true, entries: 3, unmatched: 0 },
          { username: 'ben', name: 'Journal', is_default: true, entries: 3, unmatched: 0 },
        ])
      } finally {
        await upgraded.close()
      }
    })

    it('AC-2: setup and an admin who creates a user each make one default journal in the user language', async () => {
      const auth = await createAuth(database)
      const test = await buildTestApp({ database, auth })
      test.readiness.markMigrated()
      await issueSetupCode(database, test.logger)
      await test.app.ready()
      const issued = test.capture.lines().find((line) => typeof line['setupCode'] === 'string')
      const setup = await test.app.inject({
        method: 'POST',
        url: '/api/v1/setup',
        remoteAddress: '10.9.0.1',
        headers: { host: 'nightjar.test', origin: 'http://nightjar.test' },
        payload: {
          setupCode: String(issued?.['setupCode']),
          username: 'owner',
          name: 'Örs',
          password: 'correct horse battery',
          uiLanguage: 'hu',
          timeZone: 'Europe/Budapest',
          transcriptionEnabled: false,
        },
      })
      expect(setup.statusCode).toBe(201)
      const owner = (await database.db.select().from(journals))[0]
      expect(await database.db.select().from(journals)).toHaveLength(1)
      expect(owner).toMatchObject({ name: 'Napló', isDefault: true, emoji: null })
      expect(setup.json<{ currentJournalId: string | null }>().currentJournalId).toBeNull()
      await test.app.close()

      const app = await launch()
      const created = await app.call(app.alice, 'POST', '/api/v1/admin/users', {
        name: 'Carol',
        username: 'carol',
        isAdmin: false,
        password: 'carols password',
      })
      expect(created.statusCode).toBe(201)
      const carol = await database.db
        .select()
        .from(journals)
        .where(eq(journals.userId, created.json<{ id: string }>().id))
      expect(carol).toHaveLength(1)
      expect(carol[0]).toMatchObject({ name: 'Journal', isDefault: true })
    })

    it('AC-3: the database rejects a foreign journal, and deleting a user removes all their journals, entries and recordings', async () => {
      const app = await launch()
      const bobsJournal = await defaultOf(app, app.bob)
      const alicesJournal = await defaultOf(app)
      await expect(
        database.db.insert(entries).values({
          userId: app.alice.id,
          journalId: bobsJournal.id,
          entryDate: '2026-11-26',
        }),
      ).rejects.toThrow()
      const own = await newEntry(app, app.alice)
      await expect(
        database.db
          .update(entries)
          .set({ journalId: bobsJournal.id })
          .where(eq(entries.id, own.id)),
      ).rejects.toThrow()
      await expect(
        database.db
          .update(users)
          .set({ currentJournalId: bobsJournal.id })
          .where(eq(users.id, app.alice.id)),
      ).rejects.toThrow()
      await database.db
        .update(users)
        .set({ currentJournalId: alicesJournal.id })
        .where(eq(users.id, app.alice.id))

      const extra = await make(app, app.bob, 'Extra')
      await newEntry(app, app.bob, { bodyMd: 'bob entry', journalId: extra.id })
      await app.uploadVoice(app.bob)
      await database.db
        .update(users)
        .set({ currentJournalId: extra.id })
        .where(eq(users.id, app.bob.id))
      const deleted = await app.call(app.alice, 'DELETE', `/api/v1/admin/users/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(deleted.statusCode).toBe(204)
      for (const table of [journals, entries, recordings, transcripts]) {
        const rows = await database.db.select().from(table)
        expect(rows.every((row) => (row as { userId: string }).userId === app.alice.id)).toBe(true)
      }
      expect(await database.db.select().from(journals)).toHaveLength(1)
    })
  })

  describe('journal routes', () => {
    it('AC-4: lists default first, then oldest first, with counts and the total, and nothing of another user', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const c = await make(app, app.alice, 'C')
      await make(app, app.bob, 'Bobs')
      const a = await defaultOf(app)
      await newEntry(app, app.alice)
      await newEntry(app, app.alice, { bodyMd: 'x', journalId: b.id })
      await newEntry(app, app.alice, { bodyMd: 'y', journalId: b.id })
      await app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26', journalId: c.id })
      const result = await list(app)
      expect(result.journals.map((journal) => journal.id)).toEqual([a.id, b.id, c.id])
      expect(
        result.journals.map((journal) => [journal.entryCount, journal.recordingCount]),
      ).toEqual([
        [1, 0],
        [2, 0],
        [1, 1],
      ])
      expect(result.total).toBe(4)
      expect(Object.keys(result.journals[0] ?? {}).sort()).toEqual(
        [
          'createdAt',
          'emoji',
          'entryCount',
          'id',
          'isDefault',
          'name',
          'photoCount',
          'recordingCount',
        ].sort(),
      )
      expect((await app.call(null, 'GET', journalsPath)).statusCode).toBe(401)
    })

    it('AC-5: create trims the name, a taken name in any case is 409, empty and too long are 400', async () => {
      const app = await launch()
      const created = await make(app, app.alice, ' Álmok ', '🌙')
      expect(created).toMatchObject({ name: 'Álmok', emoji: '🌙', isDefault: false, entryCount: 0 })
      const again = await app.call(app.alice, 'POST', journalsPath, { name: 'álmok' })
      expect(again.statusCode).toBe(409)
      expect(again.json()).toMatchObject({ error: { code: 'journal_name_taken' } })
      expect(
        (await app.call(app.alice, 'POST', journalsPath, { name: 'JOURNAL' })).statusCode,
      ).toBe(409)
      for (const name of ['', '   ', 'x'.repeat(41), 7]) {
        expect((await app.call(app.alice, 'POST', journalsPath, { name })).statusCode).toBe(400)
      }
      expect(
        (await app.call(app.alice, 'POST', journalsPath, { name: 'ok', extra: 1 })).statusCode,
      ).toBe(400)
      expect((await app.call(app.bob, 'POST', journalsPath, { name: 'Álmok' })).statusCode).toBe(
        201,
      )
      const renamed = await app.call(app.alice, 'PATCH', `${journalsPath}/${created.id}`, {
        name: 'JOURNAL',
      })
      expect(renamed.statusCode).toBe(409)
      expect(
        (await app.call(app.alice, 'PATCH', `${journalsPath}/${created.id}`, {})).statusCode,
      ).toBe(400)
    })

    it('AC-6: one emoji is accepted, anything else is 400 and changes nothing, null clears it', async () => {
      const app = await launch()
      const good = ['🦉', '❤️', '❤', '👩‍👩‍👧', '🇭🇺', '1️⃣']
      for (const [index, emoji] of good.entries()) {
        const response = await app.call(app.alice, 'POST', journalsPath, {
          name: `good ${String(index)}`,
          emoji,
        })
        expect(response.statusCode, emoji).toBe(201)
        expect(response.json<JournalJson>().emoji).toBe(emoji)
      }
      const target = await make(app, app.alice, 'Target', '🦉')
      for (const emoji of ['ab', '1', '🦉🦉', '🦉a', ' ', '', 'x'.repeat(33), '🦉'.repeat(17), 5]) {
        const response = await app.call(app.alice, 'PATCH', `${journalsPath}/${target.id}`, {
          emoji,
        })
        expect(response.statusCode, JSON.stringify(emoji)).toBe(400)
      }
      expect((await list(app)).journals.find((j) => j.id === target.id)?.emoji).toBe('🦉')
      const cleared = await app.call(app.alice, 'PATCH', `${journalsPath}/${target.id}`, {
        emoji: null,
      })
      expect(cleared.json<JournalJson>().emoji).toBeNull()
    })

    it('AC-7: another user, a made-up id, as admin too: 404 journal_not_found on every route and field, nothing changes', async () => {
      const app = await launch()
      const bobs = await make(app, app.bob, 'Bobs')
      const alices = await make(app, app.alice, 'Alices')
      const own = await newEntry(app, app.alice)
      const fake = '0b6c7e2a-1111-4222-8333-444455556666'
      const attempts = (foreign: string) => [
        () => app.call(app.alice, 'GET', `/api/v1/entries?journal=${foreign}`),
        () => app.call(app.alice, 'GET', `/api/v1/entries?journal=${foreign}&date=2026-11-26`),
        () => app.call(app.alice, 'POST', '/api/v1/search', { q: 'typed', journalId: foreign }),
        () => app.call(app.alice, 'PATCH', `${journalsPath}/${foreign}`, { name: 'Hijack' }),
        () =>
          app.call(app.alice, 'DELETE', `${journalsPath}/${foreign}`, {
            mode: 'delete',
            confirmName: 'x',
          }),
        () => app.call(app.alice, 'PATCH', '/api/v1/me/settings', { currentJournalId: foreign }),
        () => app.call(app.alice, 'POST', '/api/v1/entries', { bodyMd: 'x', journalId: foreign }),
        () => app.call(app.alice, 'PATCH', `/api/v1/entries/${own.id}`, { journalId: foreign }),
        () =>
          app.upload(app.alice, { language: 'en', entryDate: '2026-11-26', journalId: foreign }),
        () =>
          app.call(app.alice, 'DELETE', `${journalsPath}/${alices.id}`, {
            mode: 'move',
            targetJournalId: foreign,
          }),
      ]
      for (const foreign of [bobs.id, fake]) {
        for (const attempt of attempts(foreign)) {
          const response = await attempt()
          expect(response.statusCode).toBe(404)
          expect(response.json()).toMatchObject({ error: { code: 'journal_not_found' } })
        }
      }
      expect((await list(app, app.bob)).journals.map((j) => j.name)).toEqual(['Journal', 'Bobs'])
      expect((await rowOf(own.id))?.journalId).toBe((await defaultOf(app)).id)
      expect((await list(app)).journals.map((j) => j.name)).toEqual(['Journal', 'Alices'])
      expect(await database.db.select().from(recordings)).toHaveLength(0)
      expect(
        (await database.db.select().from(users).where(eq(users.id, app.alice.id)))[0]
          ?.currentJournalId,
      ).toBeNull()
    })

    it('AC-26: an admin sees nothing of another user and the routes answer 404', async () => {
      const app = await launch()
      const bobs = await make(app, app.bob, `Bobs ${marker}`)
      const asAdmin = await list(app)
      expect(JSON.stringify(asAdmin)).not.toContain(marker)
      expect(asAdmin.journals).toHaveLength(1)
      const userList = await app.call(app.alice, 'GET', '/api/v1/admin/users')
      expect(userList.body).not.toContain(marker)
      expect(userList.body).not.toContain('journal')
      expect(
        (await app.call(app.alice, 'PATCH', `${journalsPath}/${bobs.id}`, { name: 'x' }))
          .statusCode,
      ).toBe(404)
      expect(
        (
          await app.call(app.alice, 'DELETE', `${journalsPath}/${bobs.id}`, {
            mode: 'move',
            targetJournalId: bobs.id,
          })
        ).statusCode,
      ).toBe(404)
    })
  })

  describe('entries and recordings', () => {
    it('AC-8: a new entry goes to the default journal or the given one, a recording upload follows the same rule', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const defaultJournal = await defaultOf(app)
      expect((await newEntry(app, app.alice)).journalId).toBe(defaultJournal.id)
      const inB = await newEntry(app, app.alice, { bodyMd: 'in b', journalId: b.id })
      expect(inB.journalId).toBe(b.id)
      expect((await rowOf(inB.id))?.journalId).toBe(b.id)

      const voice = await app.uploadVoice(app.alice, {
        language: 'en',
        entryDate: '2026-11-26',
        journalId: b.id,
      })
      expect((await rowOf(voice.entryId))?.journalId).toBe(b.id)
      const plain = await app.uploadVoice(app.alice)
      expect((await rowOf(plain.entryId))?.journalId).toBe(defaultJournal.id)

      const both = await app.upload(app.alice, {
        language: 'en',
        entryId: inB.id,
        journalId: defaultJournal.id,
      })
      expect(both.statusCode).toBe(400)
      expect((await rowOf(inB.id))?.journalId).toBe(b.id)
      expect(
        (await app.call(app.alice, 'POST', '/api/v1/entries', { journalId: 'nope' })).statusCode,
      ).toBe(400)
    })

    it('AC-9: moving an entry changes only its journal, recordings and search text stay', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const created = await newEntry(app, app.alice, {
        bodyMd: 'searchable words',
        entryDate: '2026-11-20',
        mood: 4,
      })
      const voice = await app.uploadVoice(app.alice, {
        language: 'en',
        entryId: created.id,
      })
      const before = await rowOf(created.id)
      const moved = await app.call(app.alice, 'PATCH', `/api/v1/entries/${created.id}`, {
        journalId: b.id,
      })
      expect(moved.statusCode).toBe(200)
      expect(moved.json()).toMatchObject({ journalId: b.id })
      const after = await rowOf(created.id)
      expect(after).toMatchObject({
        journalId: b.id,
        entryDate: before?.entryDate,
        bodyMd: before?.bodyMd,
        mood: 4,
        searchText: before?.searchText,
      })
      const recording = (
        await database.db.select().from(recordings).where(eq(recordings.id, voice.id))
      )[0]
      expect(recording?.entryId).toBe(created.id)
      const found = await app.call(app.alice, 'POST', '/api/v1/search', { q: 'searchable' })
      expect(
        found.json<{ results: { entryId: string; journalId: string }[] }>().results[0],
      ).toMatchObject({
        entryId: created.id,
        journalId: b.id,
      })
    })

    it('AC-10: the timeline page, the day form and search take the journal, without it they show every journal', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const defaultJournal = await defaultOf(app)
      const inA = await newEntry(app, app.alice, {
        bodyMd: 'shared word a',
        entryDate: '2026-11-26',
      })
      const inB = await newEntry(app, app.alice, {
        bodyMd: 'shared word b',
        entryDate: '2026-11-26',
        journalId: b.id,
      })
      const ids = async (path: string) =>
        (await app.call(app.alice, 'GET', path))
          .json<{ items: { id: string }[] }>()
          .items.map((i) => i.id)
      expect(await ids(`/api/v1/entries?journal=${b.id}`)).toEqual([inB.id])
      expect(await ids(`/api/v1/entries?journal=${b.id}&date=2026-11-26`)).toEqual([inB.id])
      expect(await ids(`/api/v1/entries?journal=${defaultJournal.id}`)).toEqual([inA.id])
      expect((await ids('/api/v1/entries')).sort()).toEqual([inA.id, inB.id].sort())
      const search = async (body: object) =>
        (await app.call(app.alice, 'POST', '/api/v1/search', { q: 'shared', ...body })).json<{
          total: number
          results: { entryId: string }[]
        }>()
      expect((await search({ journalId: b.id })).results.map((r) => r.entryId)).toEqual([inB.id])
      expect((await search({})).total).toBe(2)
      expect(
        (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{ total: null }>().total,
      ).toBeNull()
    })
  })

  describe('current journal', () => {
    it('stores the current journal in the settings, null means all journals, and a delete resets it', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const stored = await app.call(app.alice, 'PATCH', '/api/v1/me/settings', {
        currentJournalId: b.id,
      })
      expect(stored.json()).toMatchObject({ currentJournalId: b.id })
      expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({
        currentJournalId: b.id,
      })
      const cleared = await app.call(app.alice, 'PATCH', '/api/v1/me/settings', {
        currentJournalId: null,
      })
      expect(cleared.json()).toMatchObject({ currentJournalId: null })
    })
  })

  describe('delete', () => {
    it('AC-11: move puts the entries into the target, removes the journal and resets the current journal', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'B')
      const a = await defaultOf(app)
      for (let index = 0; index < 12; index += 1) {
        await newEntry(app, app.alice, { bodyMd: `entry ${String(index)}`, journalId: b.id })
      }
      await app.call(app.alice, 'PATCH', '/api/v1/me/settings', { currentJournalId: b.id })
      const response = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'move',
        targetJournalId: a.id,
      })
      expect(response.statusCode).toBe(204)
      const after = await list(app)
      expect(after.journals.map((j) => j.id)).toEqual([a.id])
      expect(after.journals[0]?.entryCount).toBe(12)
      expect((await app.call(app.alice, 'GET', '/api/v1/me')).json()).toMatchObject({
        currentJournalId: null,
      })
    })

    it('AC-12: delete removes entries, recordings, transcripts and files, the vendor copies go through the cleanup, mismatch is 400', async () => {
      const app = await launch()
      expect(
        (
          await app.call(app.alice, 'PUT', '/api/v1/admin/transcription/providers/soniox/secrets', {
            apiKey: 'sk-saved-key-9931',
          })
        ).statusCode,
      ).toBe(200)
      const a = await defaultOf(app)
      const b = await make(app, app.alice, 'Álmok')
      const inA = await newEntry(app, app.alice, { bodyMd: 'stays' })
      const voice = await app.uploadVoice(app.alice, {
        language: 'en',
        entryDate: '2026-11-26',
        journalId: b.id,
      })
      await newEntry(app, app.alice, { bodyMd: 'typed in b', journalId: b.id })
      const keep = await app.uploadVoice(app.alice, { language: 'en', entryId: inA.id })
      const file = (
        await database.db.select().from(recordings).where(eq(recordings.id, voice.id))
      )[0]?.filePath as string
      const keptFile = (
        await database.db.select().from(recordings).where(eq(recordings.id, keep.id))
      )[0]?.filePath as string
      expect(await app.storage.size(file)).toBeGreaterThan(0)
      app.cloudServer.files.set('sf-journal', {
        data: Buffer.from('x'),
        name: 'a.webm',
        deleted: false,
      })
      await database.db.insert(cloudCopies).values({
        providerId: 'soniox',
        recordingId: voice.id,
        userId: app.alice.id,
        vendorRef: { fileId: 'sf-journal' },
      })

      const wrong = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'delete',
        confirmName: 'Álm',
      })
      expect(wrong.statusCode).toBe(400)
      expect(wrong.json()).toMatchObject({ error: { code: 'confirmation_mismatch' } })
      expect((await list(app)).journals).toHaveLength(2)

      const response = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'delete',
        confirmName: ' álmok ',
      })
      expect(response.statusCode).toBe(204)
      expect(await rowOf(voice.entryId)).toBeUndefined()
      expect(
        await database.db.select().from(recordings).where(eq(recordings.id, voice.id)),
      ).toHaveLength(0)
      expect(
        await database.db.select().from(transcripts).where(eq(transcripts.recordingId, voice.id)),
      ).toHaveLength(0)
      expect(await app.storage.size(file)).toBeUndefined()
      expect(await app.storage.size(keptFile)).toBeGreaterThan(0)
      expect(await exists('Álmok')).toBe(false)
      const rest = await list(app)
      expect(rest.journals.map((j) => [j.id, j.entryCount])).toEqual([[a.id, 1]])
      await waitFor(() => app.cloudServer.files.get('sf-journal')?.deleted, 'the vendor copy to go')
      await waitFor(
        async () => (await database.db.select().from(cloudCopies)).length === 0,
        'the copy row to go',
      )
    })

    it('AC-12: a file that cannot be removed does not fail the delete, it is logged by key only', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'Álmok')
      const voice = await app.uploadVoice(app.alice, {
        language: 'en',
        entryDate: '2026-11-26',
        journalId: b.id,
      })
      const remove = vi.spyOn(app.storage, 'remove').mockRejectedValue(new Error('disk says no'))
      const response = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'delete',
        confirmName: 'álmok',
      })
      remove.mockRestore()
      expect(response.statusCode).toBe(204)
      expect(await rowOf(voice.entryId)).toBeUndefined()
      const failed = app.capture
        .lines()
        .filter((line) => line['msg'] === 'journal file removal failed')
      expect(failed).toHaveLength(1)
      expect(Object.keys(failed[0] ?? {})).not.toContain('name')
      expect(app.capture.text()).not.toContain('Álmok')
    })

    it('AC-12: the files go after the delete is committed', async () => {
      const app = await launch()
      const b = await make(app, app.alice, 'Álmok')
      const entryId = await insertEntry(database, app.alice.id, b.id)
      await seedRecordingFile(database, app.dataDir, app.alice.id, entryId)
      const rowsWhenRemoved: unknown[] = []
      const remove = app.storage.remove.bind(app.storage)
      vi.spyOn(app.storage, 'remove').mockImplementation(async (key) => {
        rowsWhenRemoved.push(await rowOf(entryId))
        await remove(key)
      })
      const response = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'delete',
        confirmName: 'álmok',
      })
      vi.restoreAllMocks()
      expect(response.statusCode).toBe(204)
      expect(rowsWhenRemoved).toEqual([undefined])
    })

    it('AC-13: the default journal cannot be deleted, a move onto itself is 400', async () => {
      const app = await launch()
      const a = await defaultOf(app)
      const b = await make(app, app.alice, 'B')
      const refused = await app.call(app.alice, 'DELETE', `${journalsPath}/${a.id}`, {
        mode: 'move',
        targetJournalId: b.id,
      })
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toMatchObject({ error: { code: 'default_journal' } })
      const onto = await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, {
        mode: 'move',
        targetJournalId: b.id,
      })
      expect(onto.statusCode).toBe(400)
      expect(onto.json()).toMatchObject({ error: { code: 'invalid_target' } })
      for (const body of [{}, { mode: 'x' }, { mode: 'move' }, { mode: 'delete' }]) {
        expect(
          (await app.call(app.alice, 'DELETE', `${journalsPath}/${b.id}`, body)).statusCode,
        ).toBe(400)
      }
      expect((await list(app)).journals).toHaveLength(2)
    })
  })

  describe('privacy', () => {
    it('AC-27: names and emojis never reach the logs, which name journals and entries by id only', async () => {
      const app = await launch()
      const a = await defaultOf(app)
      const made = await make(app, app.alice, `Name ${marker}`, '🦉')
      const renamed = await app.call(app.alice, 'PATCH', `${journalsPath}/${made.id}`, {
        name: `Renamed ${marker}`,
        emoji: '🌙',
      })
      expect(renamed.statusCode).toBe(200)
      const moving = await newEntry(app, app.alice, { bodyMd: 'x', journalId: made.id })
      const moved = await app.call(app.alice, 'PATCH', `/api/v1/entries/${moving.id}`, {
        journalId: a.id,
      })
      expect(moved.statusCode).toBe(200)
      await app.call(app.alice, 'PATCH', `/api/v1/entries/${moving.id}`, {
        journalId: made.id,
      })
      const duplicate = await app.call(app.alice, 'POST', journalsPath, {
        name: `renamed ${marker}`,
      })
      expect(duplicate.statusCode).toBe(409)
      await app.call(app.alice, 'PATCH', `${journalsPath}/${made.id}`, { emoji: 'no' })
      await app.call(app.alice, 'DELETE', `${journalsPath}/${made.id}`, {
        mode: 'delete',
        confirmName: `wrong ${marker}`,
      })
      const second = await make(app, app.alice, `Second ${marker}`)
      await app.call(app.alice, 'DELETE', `${journalsPath}/${second.id}`, {
        mode: 'move',
        targetJournalId: a.id,
      })
      await app.call(app.alice, 'DELETE', `${journalsPath}/${made.id}`, {
        mode: 'delete',
        confirmName: `renamed ${marker}`,
      })
      expectNoMarkersInLogs(app.capture, [marker, '🦉', '🌙'])
      expect(existsSync(app.dataDir)).toBe(true)
    })
  })
})
