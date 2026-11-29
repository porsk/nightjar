import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, recordings } from '../src/db/schema.ts'
import { countStatement, pageStatement } from '../src/modules/entries/timeline-query.ts'
import { createLogger } from '../src/logger.ts'
import { join } from 'node:path'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings } from './support/voice-harness.ts'

interface Page {
  items: { id: string; entryDate: string }[]
  nextCursor: string | null
  total: number | null
}

describe('017-filters: filters API against a real Postgres', () => {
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
  type Caller = { cookie: string; id: string }

  const defaultJournal = async (app: App, user: Caller = app.alice) =>
    (await app.call(user, 'GET', '/api/v1/journals'))
      .json<{
        journals: { id: string; isDefault: boolean }[]
      }>()
      .journals.find((journal) => journal.isDefault)?.id as string

  /** Puts an entry straight into the database, so a test can pick its date, mood and flags. */
  const seed = async (
    app: App,
    options: {
      user?: Caller
      journalId?: string
      entryDate: string
      mood?: number | null
      isFavourite?: boolean
      bodyMd?: string
      recording?: 'pending' | 'failed' | 'done'
    },
  ) => {
    const user = options.user ?? app.alice
    const [row] = await database.db
      .insert(entries)
      .values({
        userId: user.id,
        journalId: options.journalId ?? (await defaultJournal(app, user)),
        entryDate: options.entryDate,
        mood: options.mood ?? null,
        isFavourite: options.isFavourite ?? false,
        bodyMd: options.bodyMd ?? 'text',
      })
      .returning({ id: entries.id })
    if (!row) throw new Error('no entry')
    if (options.recording) {
      await database.db.insert(recordings).values({
        userId: user.id,
        entryId: row.id,
        filePath: `media/${user.id}/x.wav`,
        mimeType: 'audio/wav',
        sizeBytes: 1,
        durationMs: 1000,
        language: 'en',
        status: options.recording,
      })
    }
    return row.id
  }

  const timeline = async (app: App, query: string, user: Caller = app.alice) =>
    (await app.call(user, 'GET', `/api/v1/entries${query}`)).json<Page>()

  const idsOf = (page: Page) => page.items.map((item) => item.id)

  describe('timeline filters', () => {
    it('AC-1: the date range is inclusive on both ends and may be open, from after to is invalid_range', async () => {
      const app = await launch()
      const days = await Promise.all(
        ['2026-11-20', '2026-11-23', '2026-11-26', '2026-11-30'].map((entryDate) =>
          seed(app, { entryDate }),
        ),
      )
      const both = await timeline(app, '?from=2026-11-23&to=2026-11-29')
      expect(idsOf(both).sort()).toEqual([days[1], days[2]].sort())
      expect(both.total).toBe(2)
      const sameDay = await timeline(app, '?from=2026-11-23&to=2026-11-23')
      expect(idsOf(sameDay)).toEqual([days[1]])
      const fromOnly = await timeline(app, '?from=2026-11-26')
      expect(idsOf(fromOnly)).toEqual([days[3], days[2]])
      expect(fromOnly.total).toBe(2)
      const toOnly = await timeline(app, '?to=2026-11-23')
      expect(idsOf(toOnly)).toEqual([days[1], days[0]])
      const reversed = await app.call(
        app.alice,
        'GET',
        '/api/v1/entries?from=2026-11-29&to=2026-11-23',
      )
      expect(reversed.statusCode).toBe(400)
      expect(reversed.json()).toMatchObject({ error: { code: 'invalid_range' } })
      for (const bad of ['from=2026-02-30', 'to=yesterday', 'from=']) {
        expect((await app.call(app.alice, 'GET', `/api/v1/entries?${bad}`)).statusCode).toBe(400)
      }
    })

    it('AC-2: mood sets match any of the faces, and entries without a mood never match', async () => {
      const app = await launch()
      const moods = [1, 4, 5, null]
      const ids = await Promise.all(
        moods.map((mood) => seed(app, { entryDate: '2026-11-26', mood })),
      )
      const found = await timeline(app, '?mood=4,5')
      expect(idsOf(found).sort()).toEqual([ids[1], ids[2]].sort())
      expect(found.total).toBe(2)
      expect(idsOf(await timeline(app, '?mood=1'))).toEqual([ids[0]])
      expect((await timeline(app, '?mood=4,4')).total).toBe(1)
      for (const bad of [
        'mood=0',
        'mood=6',
        'mood=a',
        'mood=',
        'mood=4,',
        'mood=4,x',
        'mood=1.5',
      ]) {
        expect((await app.call(app.alice, 'GET', `/api/v1/entries?${bad}`)).statusCode, bad).toBe(
          400,
        )
      }
    })

    it('AC-3: favourite returns only favourites, audio only entries with a recording in any state', async () => {
      const app = await launch()
      const plain = await seed(app, { entryDate: '2026-11-26' })
      const star = await seed(app, { entryDate: '2026-11-26', isFavourite: true })
      const failed = await seed(app, { entryDate: '2026-11-26', recording: 'failed' })
      const pending = await seed(app, { entryDate: '2026-11-26', recording: 'pending' })
      const done = await seed(app, { entryDate: '2026-11-26', recording: 'done' })
      expect(idsOf(await timeline(app, '?favourite=1'))).toEqual([star])
      const withAudio = await timeline(app, '?audio=1')
      expect(idsOf(withAudio).sort()).toEqual([failed, pending, done].sort())
      expect(withAudio.total).toBe(3)
      expect(idsOf(await timeline(app, '')).sort()).toEqual(
        [plain, star, failed, pending, done].sort(),
      )
      for (const bad of ['favourite=0', 'favourite=true', 'audio=2', 'audio=']) {
        expect((await app.call(app.alice, 'GET', `/api/v1/entries?${bad}`)).statusCode, bad).toBe(
          400,
        )
      }
    })

    it('AC-4: filters of several kinds and the journal all narrow, total is null without a filter other than the journal', async () => {
      const app = await launch()
      const dreams = (
        await app.call(app.alice, 'POST', '/api/v1/journals', { name: 'Dreams' })
      ).json<{ id: string }>().id
      const base = await defaultJournal(app)
      const match = await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        recording: 'done',
      })
      await seed(app, {
        journalId: base,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        recording: 'done',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 3,
        isFavourite: true,
        recording: 'done',
      })
      await seed(app, { journalId: dreams, entryDate: '2026-11-25', mood: 4, recording: 'done' })
      await seed(app, { journalId: dreams, entryDate: '2026-11-25', mood: 4, isFavourite: true })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-10-01',
        mood: 4,
        isFavourite: true,
        recording: 'done',
      })
      const narrowed = await timeline(
        app,
        `?journal=${dreams}&from=2026-11-01&to=2026-11-30&mood=4,5&favourite=1&audio=1`,
      )
      expect(idsOf(narrowed)).toEqual([match])
      expect(narrowed.total).toBe(1)
      expect((await timeline(app, `?journal=${dreams}`)).total).toBeNull()
      expect((await timeline(app, '')).total).toBeNull()
      expect((await timeline(app, `?journal=${dreams}&favourite=1`)).total).toBe(4)
      const day = await timeline(app, `?date=2026-11-25&journal=${dreams}&mood=4`)
      expect(day.items).toHaveLength(3)
      expect(day.total).toBe(3)
    })

    it('AC-5: a filtered list pages 30, 30 and 10 with no duplicates or gaps and the same total on every page', async () => {
      const app = await launch()
      const journal = await defaultJournal(app)
      await database.db.execute(sql`
        insert into entries (user_id, journal_id, entry_date, body_md, is_favourite)
        select ${app.alice.id}::uuid, ${journal}::uuid, date '2026-01-01' + (i % 40), 'e' || i, i % 20 < 7
        from generate_series(1, 200) as i`)
      const seen: string[] = []
      const sizes: number[] = []
      let cursor: string | null = null
      do {
        const page: Page = await timeline(
          app,
          `?favourite=1${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`,
        )
        expect(page.total).toBe(70)
        sizes.push(page.items.length)
        seen.push(...idsOf(page))
        cursor = page.nextCursor
      } while (cursor)
      expect(sizes).toEqual([30, 30, 10])
      expect(new Set(seen).size).toBe(70)
      const all = (
        await database.db.execute<{ id: string }>(sql`
          select id from entries where is_favourite order by entry_date desc, created_at desc, id`)
      ).rows.map((row) => row.id)
      expect(seen).toEqual(all)
    })

    it('AC-7: another user matching entries are never returned or counted', async () => {
      const app = await launch()
      await seed(app, {
        user: app.bob,
        entryDate: '2026-11-26',
        mood: 5,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'shared words',
      })
      const own = await seed(app, {
        entryDate: '2026-11-26',
        mood: 5,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'shared words',
      })
      const query = '?from=2026-11-01&mood=5&favourite=1&audio=1'
      const page = await timeline(app, query)
      expect(idsOf(page)).toEqual([own])
      expect(page.total).toBe(1)
      const search = (
        await app.call(app.alice, 'POST', '/api/v1/search', {
          q: 'shared',
          from: '2026-11-01',
          mood: [5],
          favourite: true,
          audio: true,
        })
      ).json<{ total: number; results: { entryId: string }[] }>()
      expect(search.total).toBe(1)
      expect(search.results.map((result) => result.entryId)).toEqual([own])
    })
  })

  describe('search filters', () => {
    it('AC-6: words plus a journal and every filter narrow the results and the total, unknown keys are 400', async () => {
      const app = await launch()
      const dreams = (
        await app.call(app.alice, 'POST', '/api/v1/journals', { name: 'Dreams' })
      ).json<{ id: string }>().id
      const match = await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 2,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: false,
        recording: 'done',
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-09-01',
        mood: 4,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'a költözés napja',
      })
      await seed(app, {
        journalId: dreams,
        entryDate: '2026-11-25',
        mood: 4,
        isFavourite: true,
        recording: 'done',
        bodyMd: 'nothing relevant',
      })
      const search = (body: object) =>
        app.call(app.alice, 'POST', '/api/v1/search', { q: 'koltozes', ...body })
      const filtered = await search({
        journalId: dreams,
        from: '2026-11-01',
        to: '2026-11-30',
        mood: [4, 5],
        favourite: true,
        audio: true,
      })
      expect(filtered.statusCode).toBe(200)
      const json = filtered.json<{ total: number; results: { entryId: string }[] }>()
      expect(json.total).toBe(1)
      expect(json.results.map((result) => result.entryId)).toEqual([match])
      expect(filtered.json<{ results: { journalId: string }[] }>().results[0]?.journalId).toBe(
        dreams,
      )
      expect((await search({})).json<{ total: number }>().total).toBe(6)
      expect((await search({ journalId: dreams })).json<{ total: number }>().total).toBe(5)

      for (const body of [
        { extra: 1 },
        { favourite: false },
        { audio: 1 },
        { mood: [] },
        { mood: [0] },
        { mood: [6] },
        { from: 'x' },
      ]) {
        expect((await search(body)).statusCode, JSON.stringify(body)).toBe(400)
      }
      const reversed = await search({ from: '2026-11-30', to: '2026-11-01' })
      expect(reversed.statusCode).toBe(400)
      expect(reversed.json()).toMatchObject({ error: { code: 'invalid_range' } })
    })
  })

  describe('indexes', () => {
    it('AC-8: a filtered timeline page with a journal, favourites or a date range uses an index of entries and no sequential scan', async () => {
      const app = await launch()
      const journals = {
        alice: await defaultJournal(app),
        bob: await defaultJournal(app, app.bob),
      }
      const second = (
        await app.call(app.alice, 'POST', '/api/v1/journals', { name: 'Second' })
      ).json<{ id: string }>().id
      await database.db.execute(sql`alter table entries disable trigger entries_search_text`)
      try {
        for (const [owner, journalId] of [
          [app.alice.id, journals.alice],
          [app.bob.id, journals.bob],
        ] as const) {
          await database.db.execute(sql`
            insert into entries (user_id, journal_id, entry_date, body_md, mood, is_favourite, created_at)
            select ${owner}::uuid,
                   case when ${owner}::uuid = ${app.alice.id}::uuid and i % 4 = 0 then ${second}::uuid else ${journalId}::uuid end,
                   date '2022-01-01' + (i % 1500), 'e', (i % 5) + 1, i % 50 = 0,
                   now() - (i * interval '1 minute')
            from generate_series(1, 20000) as i`)
        }
      } finally {
        await database.db.execute(sql`alter table entries enable trigger entries_search_text`)
      }
      await database.db.execute(sql`analyze entries`)

      const client = new Client({ connectionString: postgres.getConnectionUri() })
      await client.connect()
      try {
        const cases = {
          journal: { journalId: second },
          favourites: { filters: { favourite: true as const } },
          'date range': { filters: { from: '2023-03-01', to: '2023-03-31' } },
        }
        const plan = async (name: string, statement: { sql: string; params: unknown[] }) => {
          const { rows } = await client.query<{ 'QUERY PLAN': unknown[] }>(
            `explain (format json) ${statement.sql}`,
            statement.params,
          )
          const nodes: { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string }[] =
            []
          const walk = (node: Record<string, unknown>) => {
            nodes.push(node as never)
            for (const child of (node['Plans'] as Record<string, unknown>[] | undefined) ?? [])
              walk(child)
          }
          walk((rows[0]?.['QUERY PLAN'][0] as { Plan: Record<string, unknown> }).Plan)
          const sequential = nodes.filter(
            (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'entries',
          )
          expect(sequential, `${name}: ${JSON.stringify(nodes)}`).toEqual([])
          expect(
            nodes.some((node) => node['Index Name']?.startsWith('entries_')),
            `${name}: ${JSON.stringify(nodes)}`,
          ).toBe(true)
        }
        for (const [name, scope] of Object.entries(cases)) {
          const query = { before: undefined, date: undefined, limit: 30, ...scope }
          await plan(`page ${name}`, pageStatement(database, app.alice.id, query).toSQL())
          await plan(`count ${name}`, countStatement(database, app.alice.id, query).toSQL())
        }
      } finally {
        await client.end()
      }
    })
  })
})
