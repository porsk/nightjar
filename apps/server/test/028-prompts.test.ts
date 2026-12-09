import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { promptLibrary } from '@nightjar/shared/prompts'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, prompts, uploads, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings } from './support/voice-harness.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const today = '2026-11-30'
const clock = new Date(`${today}T20:30:00Z`)
const huTexts = promptLibrary.hu.flatMap((theme) => theme.items.map((item) => item.text))
const enTexts = promptLibrary.en.flatMap((theme) => theme.items.map((item) => item.text))

interface PromptJson {
  text: string | null
}

interface OwnJson {
  id: string
  text: string
  createdAt: string
}

describe('028-prompts: the daily question API against a real Postgres', () => {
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
    vi.restoreAllMocks()
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  const { launch: launchHarness } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  type Harness = Awaited<ReturnType<typeof launchHarness>>
  type User = { cookie: string; id: string }

  async function launch() {
    const app = await launchHarness({ now: clock })
    await database.db.update(users).set({ uiLanguage: 'hu' }).where(eq(users.id, app.alice.id))
    const read = (date: string, user: User | null = app.alice) =>
      app.call(user, 'GET', `/api/v1/me/prompt?date=${date}`)
    const textOn = async (date: string, user: User = app.alice) => {
      const response = await read(date, user)
      expect(response.statusCode).toBe(200)
      return response.json<PromptJson>().text
    }
    const addOwn = async (text: string, user: User = app.alice) => {
      const response = await app.call(user, 'POST', '/api/v1/prompts', { text })
      expect(response.statusCode).toBe(201)
      return response.json<OwnJson>()
    }
    const rowOf = async (user: User = app.alice) => {
      const [row] = await database.db.select().from(users).where(eq(users.id, user.id))
      if (!row) throw new Error('no user')
      return row
    }
    const pickOf = async (user: User = app.alice) => {
      const row = await rowOf(user)
      return [row.promptDate, row.promptRef, row.promptDismissed]
    }
    const createEntry = (user: User, payload: object) =>
      app.call(user, 'POST', '/api/v1/entries', payload)
    return { ...app, read, textOn, addOwn, rowOf, pickOf, createEntry }
  }

  type App = Harness & Awaited<ReturnType<typeof launch>>

  const settle = (app: App, payload: object) =>
    app.call(app.alice, 'PATCH', '/api/v1/me/settings', payload)

  it('AC-3: a day keeps its question, the next day has another, language and bad days are checked', async () => {
    const app = await launch()
    const morning = await app.textOn('2026-11-27')
    const evening = await app.textOn('2026-11-27')
    expect(morning).toBe(evening)
    expect(huTexts).toContain(morning)
    const second = await app.textOn('2026-11-28')
    expect(second).not.toBe(morning)
    expect(huTexts).toContain(second)

    expect(enTexts).toContain(await app.textOn('2026-11-27', app.bob))

    for (const date of ['2026-12-01', '2026-02-30', '', 'x']) {
      const response = await app.read(date)
      expect(response.statusCode, date).toBe(400)
      expect(response.json()).toMatchObject({ error: { code: 'invalid_request' } })
    }

    const before = await app.pickOf()
    const stale = await app.read('2026-11-27')
    expect(stale.statusCode).toBe(200)
    expect(stale.json()).toEqual({ text: null })
    expect(await app.pickOf()).toEqual(before)

    expect((await app.read('2026-11-28', null)).statusCode).toBe(401)
  })

  it('AC-4: own questions join the pool, change nothing mid-day and follow edits, deletes and language', async () => {
    const app = await launch()
    const first = await app.textOn('2026-11-27')
    await app.addOwn('MARKER-own-one')
    expect(await app.textOn('2026-11-27')).toBe(first)
    expect(await app.textOn('2026-11-27')).toBe(first)

    await app.addOwn('MARKER-own-two')
    expect((await settle(app, { promptSource: 'own' })).statusCode).toBe(200)
    for (const date of ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']) {
      expect(['MARKER-own-one', 'MARKER-own-two']).toContain(await app.textOn(date))
    }
  })

  it('AC-4: with the own source and no own question a built-in one comes', async () => {
    const app = await launch()
    await settle(app, { promptSource: 'own' })
    expect(huTexts).toContain(await app.textOn('2026-11-30'))
  })

  it('AC-4: adding the first own question mid-day on the own source keeps the built-in one of the day', async () => {
    const app = await launch()
    await settle(app, { promptSource: 'own' })
    const builtIn = await app.textOn('2026-11-30')
    expect(huTexts).toContain(builtIn)
    await app.addOwn('MARKER-own-first')
    expect(await app.textOn('2026-11-30')).toBe(builtIn)
  })

  it('AC-4: switching the source to own replaces a built-in question when own ones exist', async () => {
    const app = await launch()
    await app.addOwn('MARKER-own-switch')
    for (let attempt = 0; attempt < 20; attempt++) {
      const first = await app.textOn('2026-11-30')
      if (first !== 'MARKER-own-switch') break
      await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
    }
    expect(await app.textOn('2026-11-30')).not.toBe('MARKER-own-switch')
    await settle(app, { promptSource: 'own' })
    expect(await app.textOn('2026-11-30')).toBe('MARKER-own-switch')
  })

  it('AC-4: a deleted own question is replaced and an edited one shows its new text', async () => {
    const app = await launch()
    await settle(app, { promptSource: 'own' })
    const mine = await app.addOwn('MARKER-own-keep')
    const doomed = await app.addOwn('MARKER-own-doomed')
    const picked = await app.textOn('2026-11-30')
    const pickedRow = picked === 'MARKER-own-keep' ? mine : doomed
    const otherText = picked === 'MARKER-own-keep' ? 'MARKER-own-doomed' : 'MARKER-own-keep'

    const edited = await app.call(app.alice, 'PATCH', `/api/v1/prompts/${pickedRow.id}`, {
      text: 'MARKER-own-edited',
    })
    expect(edited.statusCode).toBe(200)
    expect(await app.textOn('2026-11-30')).toBe('MARKER-own-edited')

    expect(
      (await app.call(app.alice, 'DELETE', `/api/v1/prompts/${pickedRow.id}`)).statusCode,
    ).toBe(204)
    expect(await app.textOn('2026-11-30')).toBe(otherText)
  })

  it('AC-4: a new language replaces the question of the same day', async () => {
    const app = await launch()
    expect(huTexts).toContain(await app.textOn('2026-11-30'))
    expect((await settle(app, { uiLanguage: 'en' })).statusCode).toBe(200)
    expect(enTexts).toContain(await app.textOn('2026-11-30'))
    await settle(app, { uiLanguage: 'hu' })
    expect(huTexts).toContain(await app.textOn('2026-11-30'))
  })

  it('AC-3: two tabs reading a new day at once store one pick', async () => {
    const app = await launch()
    const [one, two] = await Promise.all([app.read('2026-11-30'), app.read('2026-11-30')])
    expect(one.statusCode).toBe(200)
    expect(two.json()).toEqual(one.json())
    const [date, ref] = await app.pickOf()
    expect(date).toBe('2026-11-30')
    expect(huTexts).toContain(one.json<PromptJson>().text)
    expect(await app.textOn('2026-11-30')).toBe(one.json<PromptJson>().text)
    expect(await app.pickOf()).toEqual([date, ref, false])
  })

  it('AC-5: an answered entry moved to another date makes the day unanswered again', async () => {
    const app = await launch()
    const question = await app.textOn('2026-11-30')
    const created = await app.createEntry(app.alice, {
      entryDate: today,
      bodyMd: 'x',
      promptText: question,
    })
    const id = created.json<{ id: string }>().id
    expect((await app.read('2026-11-30')).json()).toEqual({ text: null })
    const moved = await app.call(app.alice, 'PATCH', `/api/v1/entries/${id}`, {
      entryDate: '2026-11-29',
    })
    expect(moved.statusCode).toBe(200)
    expect(await app.textOn('2026-11-30')).toBe(question)
  })

  it('AC-5: another question differs and stays for the day, a pool of one repeats, dismissed and answered days change nothing', async () => {
    const app = await launch()
    const first = await app.textOn('2026-11-30')
    const next = await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
    expect(next.statusCode).toBe(200)
    const another = next.json<PromptJson>().text
    expect(another).not.toBe(first)
    expect(huTexts).toContain(another)
    expect(await app.textOn('2026-11-30')).toBe(another)

    const answered = await app.createEntry(app.alice, {
      entryDate: today,
      bodyMd: 'x',
      promptText: another,
    })
    expect(answered.statusCode).toBe(201)
    const beforeAnswered = await app.pickOf()
    const onAnswered = await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
    expect(onAnswered.json()).toEqual({ text: null })
    expect(await app.pickOf()).toEqual(beforeAnswered)

    expect(
      (await app.call(app.alice, 'POST', '/api/v1/me/prompt/dismiss', { date: '2026-11-29' }))
        .statusCode,
    ).toBe(204)
    expect(await app.pickOf()).toEqual(beforeAnswered)
    const future = await app.call(app.alice, 'POST', '/api/v1/me/prompt/dismiss', {
      date: '2026-12-01',
    })
    expect(future.statusCode).toBe(400)

    const bobFirst = await app.textOn('2026-11-30', app.bob)
    await app.call(app.bob, 'POST', '/api/v1/me/prompt/dismiss', { date: today })
    const beforeDismissed = await app.pickOf(app.bob)
    const onDismissed = await app.call(app.bob, 'POST', '/api/v1/me/prompt/next', { date: today })
    expect(onDismissed.json()).toEqual({ text: null })
    expect(await app.pickOf(app.bob)).toEqual(beforeDismissed)
    expect(bobFirst).not.toBeNull()
  })

  it('AC-5: with one question in the pool another question is the same one', async () => {
    const app = await launch()
    await settle(app, { promptSource: 'own' })
    await app.addOwn('MARKER-only-one')
    for (let round = 0; round < 2; round++) {
      const response = await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
      expect(response.json()).toEqual({ text: 'MARKER-only-one' })
    }
  })

  it('AC-6: dismiss gives no question for the day and a new one the next day, the switch turns it off', async () => {
    const app = await launch()
    await app.textOn('2026-11-29')
    const dismissed = await app.call(app.alice, 'POST', '/api/v1/me/prompt/dismiss', {
      date: '2026-11-29',
    })
    expect(dismissed.statusCode).toBe(204)
    expect((await app.read('2026-11-29')).json()).toEqual({ text: null })
    expect(await app.textOn('2026-11-30')).not.toBeNull()

    const off = await settle(app, { dailyPrompt: false })
    expect(off.json()).toMatchObject({ dailyPrompt: false })
    expect((await app.read('2026-11-30')).json()).toEqual({ text: null })
    const next = await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
    expect(next.json()).toEqual({ text: null })
    for (const body of [{}, { date: '2026-02-30' }, { date: 5 }, { date: today, x: 1 }]) {
      const bad = await app.call(app.alice, 'POST', '/api/v1/me/prompt/dismiss', body)
      expect(bad.statusCode, JSON.stringify(body)).toBe(400)
    }
    expect(
      (await app.call(null, 'POST', '/api/v1/me/prompt/dismiss', { date: today })).statusCode,
    ).toBe(401)
  })

  it('AC-7: an entry carries the question outside its body, search, previews and word count', async () => {
    const app = await launch()
    const question = await app.textOn('2026-11-30')
    const created = await app.createEntry(app.alice, {
      entryDate: today,
      bodyMd: 'one two three',
      promptText: 'ZQXMARKER question words',
    })
    expect(created.statusCode).toBe(201)
    const entry = created.json<{ id: string; promptText: string | null }>()
    expect(entry.promptText).toBe('ZQXMARKER question words')
    expect((await app.call(app.alice, 'GET', `/api/v1/entries/${entry.id}`)).json()).toMatchObject({
      promptText: 'ZQXMARKER question words',
    })

    expect(question).not.toBeNull()
    expect((await app.read('2026-11-30')).json()).toEqual({ text: null })

    const timeline = await app.call(app.alice, 'GET', `/api/v1/entries?date=${today}`)
    const items = timeline.json<{ items: Record<string, unknown>[] }>().items
    expect(items).toHaveLength(1)
    expect(JSON.stringify(items)).not.toContain('ZQXMARKER')
    expect(Object.keys(items[0] ?? {})).not.toContain('promptText')

    const found = await app.call(app.alice, 'POST', '/api/v1/search', { q: 'ZQXMARKER' })
    expect(found.json()).toMatchObject({ total: 0, results: [] })
    const [row] = await database.db.select().from(entries).where(eq(entries.id, entry.id))
    expect(row?.wordCount).toBe(3)
    expect(row?.searchText).not.toContain('ZQXMARKER')

    const removed = await app.call(app.alice, 'PATCH', `/api/v1/entries/${entry.id}`, {
      promptText: null,
    })
    expect(removed.statusCode).toBe(200)
    expect(removed.json()).toMatchObject({ promptText: null })
    expect(await app.textOn('2026-11-30')).toBe(question)

    for (const promptText of ['', '   ', 'x'.repeat(201)]) {
      const bad = await app.createEntry(app.alice, { entryDate: today, promptText })
      expect(bad.statusCode, promptText.length.toString()).toBe(400)
    }
    const patchString = await app.call(app.alice, 'PATCH', `/api/v1/entries/${entry.id}`, {
      promptText: 'new',
    })
    expect(patchString.statusCode).toBe(400)
    const bodyOnly = await app.call(app.alice, 'PATCH', `/api/v1/entries/${entry.id}`, {
      bodyMd: 'changed',
    })
    expect(bodyOnly.json()).toMatchObject({ promptText: null })
  })

  it('AC-8: an upload takes the question only for a new entry', async () => {
    const app = await launch()
    const entry = (await app.createEntry(app.alice, { entryDate: today, bodyMd: 'x' })).json<{
      id: string
    }>()
    const withEntry = await app.createUpload(app.alice, {
      size: 10,
      language: 'en',
      entryId: entry.id,
      promptText: 'A question',
    })
    expect(withEntry.statusCode).toBe(400)
    expect(withEntry.json()).toMatchObject({ error: { code: 'invalid_request' } })
    for (const promptText of ['', 'x'.repeat(201)]) {
      const bad = await app.createUpload(app.alice, {
        size: 10,
        language: 'en',
        entryDate: today,
        promptText,
      })
      expect(bad.statusCode).toBe(400)
    }

    const created = await app.createUpload(app.alice, {
      size: 10,
      language: 'en',
      entryDate: today,
      promptText: ' A question ',
    })
    expect(created.statusCode).toBe(201)
    const [row] = await database.db
      .select()
      .from(uploads)
      .where(eq(uploads.id, created.json<{ id: string }>().id))
    expect(row?.promptText).toBe('A question')
    expect(JSON.stringify(created.json())).not.toContain('A question')
  })

  it('AC-8: completing an upload puts the question on the new entry and counts the day as answered', async () => {
    const app = await launch()
    const question = await app.textOn('2026-11-30')
    const done = await app.upload(app.alice, {
      language: 'en',
      entryDate: today,
      promptText: question ?? '',
    })
    expect(done.statusCode).toBe(201)
    const [row] = await database.db.select().from(entries).where(eq(entries.userId, app.alice.id))
    expect(row?.promptText).toBe(question)
    expect((await app.read('2026-11-30')).json()).toEqual({ text: null })

    const plain = await app.upload(app.alice, { language: 'en', entryDate: '2026-11-29' })
    expect(plain.statusCode).toBe(201)
    const plainEntry = await database.db
      .select()
      .from(entries)
      .where(eq(entries.entryDate, '2026-11-29'))
    expect(plainEntry[0]?.promptText).toBeNull()
  })

  it('AC-9: own questions are private, trimmed, unique in any case and keep their text on entries', async () => {
    const app = await launch()
    await app.addOwn('  Mire voltam ma büszke a munkában?  ')
    const mineOnly = await app.call(app.alice, 'GET', '/api/v1/prompts')
    expect(mineOnly.json<{ prompts: OwnJson[] }>().prompts.map((item) => item.text)).toEqual([
      'Mire voltam ma büszke a munkában?',
    ])
    const bobsOwn = await app.addOwn('Bob question', app.bob)
    const second = await app.addOwn('Second one')
    const list = (await app.call(app.alice, 'GET', '/api/v1/prompts')).json<{
      prompts: OwnJson[]
    }>()
    expect(list.prompts.map((item) => item.text)).toEqual([
      'Mire voltam ma büszke a munkában?',
      'Second one',
    ])
    expect(Object.keys(list.prompts[0] ?? {}).sort()).toEqual(['createdAt', 'id', 'text'])

    const dupe = await app.call(app.alice, 'POST', '/api/v1/prompts', {
      text: 'mire voltam ma büszke a munkában?',
    })
    expect(dupe.statusCode).toBe(409)
    expect(dupe.json()).toMatchObject({ error: { code: 'prompt_taken' } })
    expect((await app.addOwn('x'.repeat(200))).text).toHaveLength(200)
    for (const text of ['x'.repeat(201), '  ', '']) {
      const bad = await app.call(app.alice, 'POST', '/api/v1/prompts', { text })
      expect(bad.statusCode, String(text.length)).toBe(400)
    }
    expect((await app.call(app.alice, 'POST', '/api/v1/prompts', {})).statusCode).toBe(400)

    const clash = await app.call(app.alice, 'PATCH', `/api/v1/prompts/${second.id}`, {
      text: 'MIRE VOLTAM MA BÜSZKE A MUNKÁBAN?',
    })
    expect(clash.statusCode).toBe(409)
    expect(clash.json()).toMatchObject({ error: { code: 'prompt_taken' } })
    const caseOnly = await app.call(app.alice, 'PATCH', `/api/v1/prompts/${second.id}`, {
      text: 'SECOND ONE',
    })
    expect(caseOnly.statusCode).toBe(200)
    expect(caseOnly.json()).toMatchObject({ id: second.id, text: 'SECOND ONE' })

    const foreign = [bobsOwn.id, crypto.randomUUID(), 'nope']
    for (const id of foreign) {
      for (const method of ['PATCH', 'DELETE'] as const) {
        const response = await app.call(
          app.alice,
          method,
          `/api/v1/prompts/${id}`,
          method === 'PATCH' ? { text: 'hello' } : undefined,
        )
        expect(response.statusCode, `${method} ${id}`).toBe(404)
        expect(response.json()).toMatchObject({ error: { code: 'prompt_not_found' } })
      }
    }
    expect((await app.call(app.bob, 'GET', '/api/v1/prompts')).json()).toMatchObject({
      prompts: [{ id: bobsOwn.id }],
    })

    const answered = await app.createEntry(app.alice, {
      entryDate: today,
      promptText: 'SECOND ONE',
    })
    const answeredId = answered.json<{ id: string }>().id
    expect((await app.call(app.alice, 'DELETE', `/api/v1/prompts/${second.id}`)).statusCode).toBe(
      204,
    )
    expect(await database.db.select().from(prompts).where(eq(prompts.id, second.id))).toHaveLength(
      0,
    )
    expect(
      (await app.call(app.alice, 'GET', `/api/v1/entries/${answeredId}`)).json(),
    ).toMatchObject({ promptText: 'SECOND ONE' })

    for (const [method, path] of [
      ['GET', '/api/v1/prompts'],
      ['POST', '/api/v1/prompts'],
      ['PATCH', `/api/v1/prompts/${second.id}`],
      ['DELETE', `/api/v1/prompts/${second.id}`],
    ] as const) {
      const response = await app.call(
        null,
        method,
        path,
        method === 'POST' || method === 'PATCH' ? { text: 'a' } : undefined,
      )
      expect(response.statusCode, `${method} ${path}`).toBe(401)
    }
  })

  it('AC-10: me and the settings carry the switch and the source, and reject other sources', async () => {
    const app = await launch()
    const me = (await app.call(app.bob, 'GET', '/api/v1/me')).json<Record<string, unknown>>()
    expect(me).toMatchObject({ dailyPrompt: true, promptSource: 'all' })
    expect(Object.keys(me).sort()).toEqual(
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

    const saved = await settle(app, { dailyPrompt: false, promptSource: 'own' })
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toMatchObject({ dailyPrompt: false, promptSource: 'own' })
    const row = await app.rowOf()
    expect([row.dailyPrompt, row.promptSource]).toEqual([false, 'own'])
    const again = await app.call(app.alice, 'GET', '/api/v1/me')
    expect(again.json()).toMatchObject({ dailyPrompt: false, promptSource: 'own' })

    for (const payload of [{ promptSource: 'mine' }, { dailyPrompt: 'yes' }]) {
      const bad = await settle(app, payload)
      expect(bad.statusCode).toBe(400)
      expect(bad.json()).toMatchObject({ error: { code: 'invalid_request' } })
    }
  })

  it('AC-10: a user from before the migration has the switch on and all sources', async () => {
    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-prompts-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0024')
    writeFileSync(journalPath, JSON.stringify(journal))
    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('drop database if exists upgraded_prompts')
    await admin.query('create database upgraded_prompts')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_prompts'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.migrate(shippedMigrations)
      const [row] = await upgraded.db.select().from(users)
      expect([row?.dailyPrompt, row?.promptSource, row?.promptDate, row?.promptDismissed]).toEqual([
        true,
        'all',
        null,
        false,
      ])
    } finally {
      await upgraded.close()
    }
  })

  it('AC-11: no question text reaches the logs through any route', async () => {
    const app = await launch()
    const marker = 'ZQX-PRIVATE-QUESTION-4417'
    const own = await app.addOwn(`${marker} own`)
    await settle(app, { promptSource: 'own' })
    await app.textOn('2026-11-30')
    await app.call(app.alice, 'POST', '/api/v1/me/prompt/next', { date: today })
    await app.call(app.alice, 'GET', '/api/v1/prompts')
    await app.call(app.alice, 'POST', '/api/v1/prompts', { text: `${marker} own` })
    await app.call(app.alice, 'PATCH', `/api/v1/prompts/${own.id}`, { text: `${marker} edited` })
    const entry = await app.createEntry(app.alice, {
      entryDate: today,
      bodyMd: 'body',
      promptText: `${marker} entry`,
    })
    const entryId = entry.json<{ id: string }>().id
    await app.call(app.alice, 'GET', `/api/v1/entries/${entryId}`)
    await app.call(app.alice, 'PATCH', `/api/v1/entries/${entryId}`, { promptText: null })
    await app.call(app.alice, 'PATCH', `/api/v1/entries/${entryId}`, { promptText: marker })
    await app.createEntry(app.alice, { entryDate: today, promptText: 'x'.repeat(250) + marker })
    await app.createUpload(app.alice, {
      size: 10,
      language: 'en',
      entryDate: today,
      promptText: `${marker} upload`,
    })
    await app.call(app.alice, 'POST', '/api/v1/me/prompt/dismiss', { date: today })
    await app.call(app.alice, 'DELETE', `/api/v1/prompts/${own.id}`)
    expectNoMarkersInLogs(app.capture, [marker])
  })
})
