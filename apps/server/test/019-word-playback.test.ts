import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { recordings, transcripts } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createSonioxProvider } from '../src/modules/transcription/cloud/soniox.ts'
import { createGladiaProvider } from '../src/modules/transcription/cloud/gladia.ts'
import { pausesOgg, sampleAs } from './support/audio.ts'
import type { CloudServer } from './support/cloud-server.ts'
import { insertEntry, seedRecordingFile } from './support/photos.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'

const adminPath = '/api/v1/admin/transcription'

describe('019-word-playback: word times against a real Postgres', () => {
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

  const { launch, enableTranscription, doneStatus } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })
  type App = Awaited<ReturnType<typeof launch>>

  const transcriptOf = async (recordingId: string) =>
    (
      await database.db.select().from(transcripts).where(eq(transcripts.recordingId, recordingId))
    )[0]

  const useProvider = async (app: App, id: string) => {
    await enableTranscription(app)
    await app.call(app.alice, 'PUT', `${adminPath}/providers/${id}/secrets`, { apiKey: 'sk-key-1' })
    expect((await app.call(app.alice, 'POST', `${adminPath}/providers/${id}/use`)).statusCode).toBe(
      200,
    )
  }

  const waitDone = (app: App, id: string) =>
    waitFor(async () => (await app.statusOf(id)) === 'done', 'a done recording')

  /** A recording with a transcript and times, made without audio or the job. */
  const seedTimed = async (app: App, text: string, wordTimes: number[] | null) => {
    const journals = (await app.call(app.alice, 'GET', '/api/v1/journals')).json<{
      journals: { id: string }[]
    }>()
    const entryId = await insertEntry(database, app.alice.id, journals.journals[0]?.id ?? '')
    const { id } = await seedRecordingFile(database, app.dataDir, app.alice.id, entryId)
    await database.db
      .update(recordings)
      .set({ status: 'done', durationMs: 10_000 })
      .where(eq(recordings.id, id))
    await database.db
      .insert(transcripts)
      .values({
        userId: app.alice.id,
        recordingId: id,
        model: 'fake',
        language: 'en',
        text,
        wordTimes,
      })
    return { id, entryId }
  }

  it('AC-1: the job stores two times per word of the text, or null when the engine has none', async () => {
    const app = await launch()
    await enableTranscription(app)
    const timed = await app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26' })
    await doneStatus(app, timed.id)
    const row = await transcriptOf(timed.id)
    const words = (row?.text ?? '').split(/\s+/).length
    expect(row?.wordTimes).toHaveLength(words * 2)
    const durationMs =
      (await database.db.select().from(recordings).where(eq(recordings.id, timed.id)))[0]
        ?.durationMs ?? 0
    for (const value of row?.wordTimes ?? []) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(durationMs)
    }
    app.fake.state.calls.length = 0
  })

  it('AC-1: a fake told wordTimes null stores null', async () => {
    const app = await launch({ fake: { wordTimes: null } })
    await enableTranscription(app)
    const saved = await app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26' })
    await doneStatus(app, saved.id)
    expect((await transcriptOf(saved.id))?.wordTimes).toBeNull()
  })

  it('AC-2: Soniox tokens become word times, and without tokens the times are null', async () => {
    const app = await launch()
    await useProvider(app, 'soniox')
    app.cloudServer.behaviour.texts = ['Ma reggel korán keltem.']
    const saved = await app.uploadVoice(
      app.alice,
      { language: 'hu', entryDate: '2026-11-26' },
      { data: sampleAs('m4a'), name: 'memo.m4a' },
    )
    await waitDone(app, saved.id)
    expect((await transcriptOf(saved.id))?.wordTimes).toEqual([0, 80, 100, 180, 200, 280, 300, 380])

    app.cloudServer.behaviour.withoutTimings = true
    const plain = await app.uploadVoice(
      app.alice,
      { language: 'hu', entryDate: '2026-11-26' },
      { data: sampleAs('m4a'), name: 'memo.m4a' },
    )
    await waitDone(app, plain.id)
    expect((await transcriptOf(plain.id))?.wordTimes).toBeNull()
  })

  it('AC-3: Gladia words become milliseconds, and the second part of a split recording is shifted by its start', async () => {
    const limited = (server: CloudServer) => [
      createSonioxProvider({ baseUrl: `${server.origin}/soniox/v1` }),
      (() => {
        const gladia = createGladiaProvider({ baseUrl: `${server.origin}/gladia/v2` })
        return { ...gladia, capabilities: { ...gladia.capabilities, maxAudioMs: 60_000 } }
      })(),
    ]
    const app = await launch({ providers: limited })
    await useProvider(app, 'gladia')
    app.cloudServer.behaviour.texts = ['alpha beta', 'gamma delta', 'epsilon zeta']
    const saved = await app.uploadVoice(
      app.alice,
      { language: 'hu', entryDate: '2026-11-26' },
      { data: pausesOgg(), name: 'long.ogg' },
    )
    await waitDone(app, saved.id)
    const times = (await transcriptOf(saved.id))?.wordTimes ?? []
    expect(times).toHaveLength(12)
    expect(times.slice(0, 4)).toEqual([0, 80, 100, 180])
    const secondStart = times[4] ?? 0
    expect(secondStart).toBeGreaterThan(48_000)
    expect(secondStart).toBeLessThan(50_000)
    expect(times[6]).toBe(secondStart + 100)
    for (let index = 2; index < times.length; index += 2) {
      expect(times[index] ?? 0).toBeGreaterThanOrEqual(times[index - 2] ?? 0)
    }
  })

  it('AC-7: after the 0.7 migrations a transcript that had no times has word_times null and keeps its text', async () => {
    const app = await launch()
    const { id } = await seedTimed(app, 'old text here', null)
    expect((await transcriptOf(id))?.wordTimes).toBeNull()
    expect((await transcriptOf(id))?.text).toBe('old text here')
    expect(app.fake.state.calls).toHaveLength(0)
  })

  it('AC-8: transcribing again replaces text and times, an edited transcript keeps both unless replaced', async () => {
    const app = await launch({ fake: { text: 'fresh words only' } })
    await enableTranscription(app)
    const saved = await app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26' })
    await doneStatus(app, saved.id)
    await database.db
      .update(transcripts)
      .set({ text: 'old text', wordTimes: [0, 5, 6, 9], isUserEdited: true })
      .where(eq(transcripts.recordingId, saved.id))

    const refused = await app.call(
      app.alice,
      'POST',
      `/api/v1/recordings/${saved.id}/retranscribe`,
      {},
    )
    expect(refused.statusCode).toBe(409)
    expect(await transcriptOf(saved.id)).toMatchObject({
      text: 'old text',
      wordTimes: [0, 5, 6, 9],
    })

    const again = await app.call(app.alice, 'POST', `/api/v1/recordings/${saved.id}/retranscribe`, {
      replaceEdited: true,
    })
    expect(again.statusCode).toBe(200)
    await waitFor(
      async () => (await transcriptOf(saved.id))?.text === 'fresh words only',
      'new text',
    )
    expect((await transcriptOf(saved.id))?.wordTimes).toHaveLength(6)
  })

  it('AC-9: saving an edit keeps unchanged times and the answer matches what is stored', async () => {
    const app = await launch()
    const { id } = await seedTimed(
      app,
      'Ma reggel korán keltem a lakásban',
      [0, 100, 200, 400, 500, 700, 800, 1000, 1100, 1150, 1200, 1500],
    )
    const response = await app.call(app.alice, 'PATCH', `/api/v1/recordings/${id}/transcript`, {
      text: 'Ma reggel nagyon korán keltem a Duna-parton',
    })
    expect(response.statusCode).toBe(200)
    const answer = response.json<{ wordTimes: number[] }>()
    expect((await transcriptOf(id))?.wordTimes).toEqual(answer.wordTimes)
    expect(answer.wordTimes).toHaveLength(14)
    expect(answer.wordTimes.slice(0, 4)).toEqual([0, 100, 200, 400])
    expect(answer.wordTimes.slice(6, 12)).toEqual([500, 700, 800, 1000, 1100, 1150])
    expect(answer.wordTimes.slice(12)).toEqual([1200, 1500])
  })

  it('AC-10: an untimed transcript stays untimed on edit and an empty text stores null', async () => {
    const app = await launch()
    const untimed = await seedTimed(app, 'one two', null)
    const edited = await app.call(
      app.alice,
      'PATCH',
      `/api/v1/recordings/${untimed.id}/transcript`,
      { text: 'one three' },
    )
    expect(edited.json<{ wordTimes: number[] | null }>().wordTimes).toBeNull()
    const timed = await seedTimed(app, 'one two', [0, 10, 20, 30])
    const emptied = await app.call(
      app.alice,
      'PATCH',
      `/api/v1/recordings/${timed.id}/transcript`,
      { text: '' },
    )
    expect(emptied.json<{ wordTimes: number[] | null }>().wordTimes).toBeNull()
    expect((await transcriptOf(timed.id))?.wordTimes).toBeNull()
  })

  it('AC-11: the recordings list carries the times, the other lists and events never do, another user gets 404', async () => {
    const app = await launch()
    const timed = await seedTimed(app, 'one two', [0, 10, 20, 30])
    await seedRecordingFile(database, app.dataDir, app.alice.id, timed.entryId)
    const list = (
      await app.call(app.alice, 'GET', `/api/v1/entries/${timed.entryId}/recordings`)
    ).json<{ id: string; transcript: { wordTimes: number[] | null } | null }[]>()
    expect(list.find((item) => item.id === timed.id)?.transcript?.wordTimes).toEqual([
      0, 10, 20, 30,
    ])
    const untimed = await seedTimed(app, 'plain words', null)
    const second = (
      await app.call(app.alice, 'GET', `/api/v1/entries/${untimed.entryId}/recordings`)
    ).json<{ transcript: { wordTimes: number[] | null } }[]>()
    expect(second[0]?.transcript.wordTimes).toBeNull()

    for (const body of [
      (await app.call(app.alice, 'GET', '/api/v1/entries')).body,
      (await app.call(app.alice, 'GET', '/api/v1/entries?date=2026-11-21')).body,
      (await app.call(app.alice, 'POST', '/api/v1/search', { q: 'one' })).body,
    ]) {
      expect(body).not.toContain('wordTimes')
    }
    const events = app.hubEvents(app.alice.id)
    await app.events.publishToUser(app.alice.id, {
      type: 'recording.updated',
      entryId: timed.entryId,
      recordingId: timed.id,
      status: 'done',
    })
    expect(JSON.stringify(events)).not.toContain('wordTimes')

    expect(
      (await app.call(app.bob, 'GET', `/api/v1/entries/${timed.entryId}/recordings`)).statusCode,
    ).toBe(404)
    expect(
      (await app.call(app.bob, 'PATCH', `/api/v1/recordings/${timed.id}/transcript`, { text: 'x' }))
        .statusCode,
    ).toBe(404)
  })
})
