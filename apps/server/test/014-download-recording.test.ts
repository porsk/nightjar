import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { recordings, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { startPostgres } from './support/postgres.ts'
import { packetHashes } from './support/webm.ts'
import { createVoiceHarness, enWav, resetInstanceSettings } from './support/voice-harness.ts'

function makeAudio(extension: string, codec: string) {
  const folder = mkdtempSync(join(tmpdir(), 'nightjar-audio-'))
  const path = join(folder, `sound.${extension}`)
  const result = spawnSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    '-c:a',
    codec,
    path,
  ])
  if (result.status !== 0) throw new Error(`ffmpeg could not make ${extension}`)
  return readFileSync(path)
}

const namePattern = /^nightjar-\d{4}-\d{2}-\d{2}-\d{4}\.\w+$/

describe('014-download-recording: download API against a real Postgres', () => {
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

  const audioPath = (id: string, query = '?download=1') => `/api/v1/recordings/${id}/audio${query}`

  const upload = async (app: App, data: Buffer = enWav, name = 'memo.wav') =>
    app.uploadVoice(app.alice, { language: 'en', entryDate: '2026-11-26' }, { data, name })

  it('AC-1: download=1 sends the stored bytes with an attachment name, without it nothing changes', async () => {
    const app = await launch()
    const saved = await upload(app)
    const download = await app.call(app.alice, 'GET', audioPath(saved.id))
    expect(download.statusCode).toBe(200)
    expect(download.rawPayload.equals(enWav)).toBe(true)
    expect(download.headers['content-type']).toBe('audio/wav')
    expect(download.headers['cache-control']).toBe('private, no-store')
    expect(String(download.headers['content-disposition'])).toMatch(
      /^attachment; filename="nightjar-\d{4}-\d{2}-\d{2}-\d{4}\.wav"$/,
    )

    for (const query of ['', '?download=0', '?download=true', '?download=']) {
      const inline = await app.call(app.alice, 'GET', audioPath(saved.id, query))
      expect(inline.statusCode, query).toBe(200)
      expect(inline.headers['content-disposition'], query).toBeUndefined()
    }
  })

  it('AC-2: the name uses the time the recording was saved in the time zone of its owner', async () => {
    const app = await launch()
    const saved = await upload(app)
    const setSaved = (at: string) =>
      database.db
        .update(recordings)
        .set({ createdAt: new Date(at) })
        .where(eq(recordings.id, saved.id))
    const setZone = (timeZone: string) =>
      database.db.update(users).set({ timeZone }).where(eq(users.id, app.alice.id))
    const nameFor = async () =>
      String((await app.call(app.alice, 'GET', audioPath(saved.id))).headers['content-disposition'])

    await setSaved('2026-11-26T19:42:30Z')
    expect(await nameFor()).toBe('attachment; filename="nightjar-2026-11-26-2042.wav"')
    await setZone('America/New_York')
    expect(await nameFor()).toBe('attachment; filename="nightjar-2026-11-26-1442.wav"')
    await setSaved('2026-12-31T22:05:00Z')
    await setZone('Europe/Budapest')
    expect(await nameFor()).toBe('attachment; filename="nightjar-2026-12-31-2305.wav"')
  })

  it('AC-3: every stored format downloads with its own extension and the same audio', async () => {
    const app = await launch()
    const samples: [string, Buffer][] = [
      ['m4a', makeAudio('m4a', 'aac')],
      ['mp3', makeAudio('mp3', 'libmp3lame')],
      ['wav', enWav],
      ['ogg', makeAudio('ogg', 'libopus')],
      ['webm', makeAudio('webm', 'libopus')],
      ['flac', makeAudio('flac', 'flac')],
    ]
    for (const [extension, data] of samples) {
      const saved = await upload(app, data, `memo.${extension}`)
      const response = await app.call(app.alice, 'GET', audioPath(saved.id))
      expect(response.statusCode, extension).toBe(200)
      // a webm is stored with a seek index in front: same audio packets, other container bytes
      if (extension === 'webm') {
        expect(packetHashes(response.rawPayload, 'webm')).toEqual(packetHashes(data, 'webm'))
      } else {
        expect(response.rawPayload.equals(data), extension).toBe(true)
      }
      expect(String(response.headers['content-disposition']), extension).toMatch(
        new RegExp(`\\.${extension}"$`),
      )
    }
  })

  it('AC-3: an aac stream keeps the aac extension', async () => {
    const app = await launch()
    const aac = makeAudio('aac', 'aac')
    const saved = await upload(app, aac, 'memo.aac')
    const response = await app.call(app.alice, 'GET', audioPath(saved.id))
    expect(response.rawPayload.equals(aac)).toBe(true)
    expect(String(response.headers['content-disposition'])).toMatch(/\.aac"$/)
  })

  it('AC-4: a range request with download=1 answers 206 with the same disposition', async () => {
    const app = await launch()
    const saved = await upload(app)
    const plain = await app.call(app.alice, 'GET', audioPath(saved.id))
    const response = await app.call(app.alice, 'GET', audioPath(saved.id), undefined, {
      range: 'bytes=0-99',
    })
    expect(response.statusCode).toBe(206)
    expect(response.rawPayload.equals(enWav.subarray(0, 100))).toBe(true)
    expect(response.headers['content-range']).toBe(`bytes 0-99/${String(enWav.length)}`)
    expect(response.headers['content-disposition']).toBe(plain.headers['content-disposition'])
  })

  it('AC-5: another user, an admin on another user, or a made-up id gets 404, no session gets 401', async () => {
    const app = await launch()
    const bobs = await app.uploadVoice(app.bob)
    const asAdmin = await app.call(app.alice, 'GET', audioPath(bobs.id))
    expect(asAdmin.statusCode).toBe(404)
    expect(asAdmin.json()).toMatchObject({ error: { code: 'recording_not_found' } })
    expect(asAdmin.rawPayload.length).toBeLessThan(200)
    const alices = await upload(app)
    expect((await app.call(app.bob, 'GET', audioPath(alices.id))).statusCode).toBe(404)
    const missing = await app.call(app.alice, 'GET', audioPath(randomUUID()))
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'recording_not_found' } })
    expect((await app.call(null, 'GET', audioPath(alices.id))).statusCode).toBe(401)
  })

  it('AC-6: the recordings list gives every recording the name its download gets', async () => {
    const app = await launch()
    const first = await upload(app)
    const second = await app.uploadVoice(
      app.alice,
      { language: 'en', entryId: first.entryId },
      { data: makeAudio('m4a', 'aac'), name: 'memo.m4a' },
    )
    const list = (
      await app.call(app.alice, 'GET', `/api/v1/entries/${first.entryId}/recordings`)
    ).json<{ id: string; fileName: string }[]>()
    expect(list.map((recording) => recording.id)).toEqual([first.id, second.id])
    for (const recording of list) {
      expect(recording.fileName).toMatch(namePattern)
      const download = await app.call(app.alice, 'GET', audioPath(recording.id))
      expect(download.headers['content-disposition']).toBe(
        `attachment; filename="${recording.fileName}"`,
      )
    }
  })

  it('AC-10: downloads leave no file name or storage key in the logs', async () => {
    const app = await launch()
    const saved = await upload(app)
    const [row] = await database.db.select().from(recordings).where(eq(recordings.id, saved.id))
    const response = await app.call(app.alice, 'GET', audioPath(saved.id))
    const name = /filename="([^"]+)"/.exec(String(response.headers['content-disposition']))?.[1]
    expect(name).toBeDefined()
    const output = app.capture.text()
    expect(output.length).toBeGreaterThan(0)
    expect(output).not.toContain(name)
    expect(output).not.toContain('nightjar-2026')
    expect(output).not.toContain(row?.filePath)
    expect(output).not.toContain('memo.wav')
  })
})
