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

describe('016-favourites: favourite flag API against a real Postgres', () => {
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
      isFavourite: boolean
    }>()

  const patch = (app: App, id: string, payload: object, user = app.alice) =>
    app.call(user, 'PATCH', `/api/v1/entries/${id}`, payload)

  const rowOf = async (id: string) =>
    (await database.db.select().from(entries).where(eq(entries.id, id)))[0]

  it('AC-1: PATCH stores true and false and the routes return it, bad values answer 400, another user gets 404', async () => {
    const app = await launch()
    const { id } = await newEntry(app, { bodyMd: 'favourite words' })
    const starred = await patch(app, id, { isFavourite: true })
    expect(starred.statusCode).toBe(200)
    expect(starred.json()).toMatchObject({ isFavourite: true })
    expect((await app.call(app.alice, 'GET', `/api/v1/entries/${id}`)).json()).toMatchObject({
      isFavourite: true,
    })
    const timeline = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
      items: { id: string; isFavourite: boolean }[]
    }>()
    expect(timeline.items.find((item) => item.id === id)?.isFavourite).toBe(true)
    const found = (await app.call(app.alice, 'POST', '/api/v1/search', { q: 'favourite' })).json<{
      results: { entryId: string; isFavourite: boolean }[]
    }>()
    expect(found.results.find((result) => result.entryId === id)?.isFavourite).toBe(true)

    for (const isFavourite of ['yes', 1, 0, null, 'true']) {
      expect((await patch(app, id, { isFavourite })).statusCode, JSON.stringify(isFavourite)).toBe(
        400,
      )
    }
    expect((await rowOf(id))?.isFavourite).toBe(true)
    expect((await patch(app, id, { isFavourite: false })).json()).toMatchObject({
      isFavourite: false,
    })
    expect((await rowOf(id))?.isFavourite).toBe(false)

    expect((await patch(app, id, { isFavourite: true }, app.bob)).statusCode).toBe(404)
    const asAdmin = await newEntry(app)
    const other = await app.call(app.bob, 'POST', '/api/v1/entries', { bodyMd: 'bobs' })
    expect(
      (await patch(app, other.json<{ id: string }>().id, { isFavourite: true })).statusCode,
    ).toBe(404)
    expect((await rowOf(asAdmin.id))?.isFavourite).toBe(false)
  })

  it('AC-2: a new entry cannot be created as a favourite, and the migration leaves every entry not a favourite', async () => {
    const app = await launch()
    const refused = await app.call(app.alice, 'POST', '/api/v1/entries', {
      bodyMd: 'x',
      isFavourite: true,
    })
    expect(refused.statusCode).toBe(400)
    expect(refused.json()).toMatchObject({ error: { code: 'invalid_request' } })
    expect(await newEntry(app)).toMatchObject({ isFavourite: false })

    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-favourite-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const parsed = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    parsed.entries = parsed.entries.filter((entry) => entry.tag < '0015')
    writeFileSync(journalPath, JSON.stringify(parsed))
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('create database upgraded_favourite')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_favourite'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.db.execute(sql`
        insert into journals (user_id, name, is_default) select id, 'Journal', true from users`)
      await upgraded.db.execute(sql`
        insert into entries (user_id, journal_id, entry_date, body_md)
        select users.id, journals.id, '2026-11-01', 'from 0.5' from users join journals on journals.user_id = users.id`)
      await upgraded.migrate(shippedMigrations)
      const [row] = await upgraded.db.select().from(entries)
      expect(row?.bodyMd).toBe('from 0.5')
      expect(row?.isFavourite).toBe(false)
    } finally {
      await upgraded.close()
    }
  })

  it('AC-3: starring leaves the date, the body, the mood, the journal and the search text alone', async () => {
    const app = await launch()
    const journal = (
      await app.call(app.alice, 'POST', '/api/v1/journals', { name: 'Other' })
    ).json<{ id: string }>()
    const { id } = await newEntry(app, {
      bodyMd: 'searchable words',
      entryDate: '2026-11-20',
      mood: 3,
      journalId: journal.id,
    })
    const before = await rowOf(id)
    expect((await patch(app, id, { isFavourite: true })).statusCode).toBe(200)
    const after = await rowOf(id)
    expect(after).toMatchObject({
      entryDate: before?.entryDate,
      bodyMd: before?.bodyMd,
      mood: before?.mood,
      journalId: journal.id,
      searchText: before?.searchText,
      isFavourite: true,
    })
  })

  it('AC-6: timeline and search items carry isFavourite for exactly the starred entries', async () => {
    const app = await launch()
    const first = await newEntry(app, { bodyMd: 'word one' })
    const second = await newEntry(app, { bodyMd: 'word two' })
    await newEntry(app, { bodyMd: 'word three' })
    await patch(app, first.id, { isFavourite: true })
    await patch(app, second.id, { isFavourite: true })
    const timeline = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
      items: { id: string; isFavourite: boolean }[]
    }>()
    expect(
      timeline.items
        .filter((item) => item.isFavourite)
        .map((item) => item.id)
        .sort(),
    ).toEqual([first.id, second.id].sort())
    const day = (await app.call(app.alice, 'GET', '/api/v1/entries?date=2026-11-26')).json<{
      items: { isFavourite: boolean }[]
    }>()
    expect(day.items.every((item) => typeof item.isFavourite === 'boolean')).toBe(true)
    const search = (await app.call(app.alice, 'POST', '/api/v1/search', { q: 'word' })).json<{
      results: { entryId: string; isFavourite: boolean }[]
    }>()
    expect(search.results).toHaveLength(3)
    expect(
      search.results
        .filter((result) => result.isFavourite)
        .map((r) => r.entryId)
        .sort(),
    ).toEqual([first.id, second.id].sort())
  })
})
