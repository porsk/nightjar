import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings } from './support/voice-harness.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')

describe('013-mood: mood API against a real Postgres', () => {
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

  const newEntry = async (app: App, payload: object = { bodyMd: 'a typed entry' }) =>
    (await app.call(app.alice, 'POST', '/api/v1/entries', payload)).json<{
      id: string
      mood: number | null
    }>()

  const patch = (app: App, id: string, payload: object, user = app.alice) =>
    app.call(user, 'PATCH', `/api/v1/entries/${id}`, payload)

  it('AC-1: PATCH stores 1 to 5, null clears, bad values answer 400, another user gets 404', async () => {
    const app = await launch()
    const { id } = await newEntry(app)
    for (const mood of [1, 2, 3, 4, 5]) {
      const response = await patch(app, id, { mood })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ mood })
      expect((await app.call(app.alice, 'GET', `/api/v1/entries/${id}`)).json()).toMatchObject({
        mood,
      })
      const timeline = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
        items: { id: string; mood: number | null }[]
      }>()
      expect(timeline.items.find((item) => item.id === id)?.mood).toBe(mood)
    }
    await patch(app, id, { mood: 4 })
    for (const mood of [0, 6, 2.5, '4', -1, true]) {
      const response = await patch(app, id, { mood })
      expect(response.statusCode, JSON.stringify(mood)).toBe(400)
    }
    const stored = await database.db.select().from(entries).where(eq(entries.id, id))
    expect(stored[0]?.mood).toBe(4)
    expect((await patch(app, id, { mood: 2 }, app.bob)).statusCode).toBe(404)
    expect((await app.call(app.alice, 'GET', `/api/v1/entries/${id}`)).json()).toMatchObject({
      mood: 4,
    })
    const cleared = await patch(app, id, { mood: null })
    expect(cleared.statusCode).toBe(200)
    expect(cleared.json()).toMatchObject({ mood: null })
    const [row] = await database.db.select().from(entries).where(eq(entries.id, id))
    expect(row?.mood).toBeNull()
  })

  it('AC-2: POST keeps a given mood, defaults to null, and old entries have null after the migration', async () => {
    const app = await launch()
    expect(await newEntry(app, { bodyMd: 'with mood', mood: 3 })).toMatchObject({ mood: 3 })
    expect(await newEntry(app, { bodyMd: 'without mood' })).toMatchObject({ mood: null })
    expect(
      (await app.call(app.alice, 'POST', '/api/v1/entries', { bodyMd: 'x', mood: 9 })).statusCode,
    ).toBe(400)

    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-mood-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries: { tag: string }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0013')
    writeFileSync(journalPath, JSON.stringify(journal))

    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('create database upgraded')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.db.execute(
        sql`insert into entries (user_id, entry_date, body_md) select id, '2026-11-01', 'from 0.4' from users`,
      )
      await upgraded.migrate(shippedMigrations)
      const [row] = await upgraded.db.select().from(entries)
      expect(row?.bodyMd).toBe('from 0.4')
      expect(row?.mood).toBeNull()
    } finally {
      await upgraded.close()
    }
  })

  it('AC-3: a mood change leaves the date, the body and the search text alone', async () => {
    const app = await launch()
    const { id } = await newEntry(app, { bodyMd: 'searchable words', entryDate: '2026-11-20' })
    const [before] = await database.db.select().from(entries).where(eq(entries.id, id))
    const response = await patch(app, id, { mood: 5 })
    expect(response.statusCode).toBe(200)
    const [after] = await database.db.select().from(entries).where(eq(entries.id, id))
    expect(after?.entryDate).toBe(before?.entryDate)
    expect(after?.bodyMd).toBe(before?.bodyMd)
    expect(after?.searchText).toBe(before?.searchText)
    const found = await app.call(app.alice, 'POST', '/api/v1/search', { q: 'searchable' })
    expect(found.body).toContain(id)
  })

  it('AC-12: timeline items carry the mood, and none is null', async () => {
    const app = await launch()
    for (const mood of [1, 2, 3, 4, 5])
      await newEntry(app, { bodyMd: `mood ${String(mood)}`, mood })
    await newEntry(app, { bodyMd: 'no mood' })
    const page = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
      items: { mood: number | null }[]
    }>()
    expect(page.items.map((item) => item.mood).sort()).toEqual([1, 2, 3, 4, 5, null])
  })
})
