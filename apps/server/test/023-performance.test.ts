import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { desc, eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { remuxForSeeking } from '../src/audio/ffmpeg.ts'
import { loadConfig } from '../src/config.ts'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, journals, recordings, users } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { createAudioBackfillHandler } from '../src/modules/recordings/backfill.ts'
import { start } from '../src/start.ts'
import { recordingKey } from '../src/storage.ts'
import { sampleAs } from './support/audio.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings, waitFor } from './support/voice-harness.ts'
import {
  cuelessWebm,
  decodedSeconds,
  hasSeekIndexInFront,
  packetHashes,
  webmLayout,
} from './support/webm.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')
const marker = 'ZQX-PRIVATE-4417'
const fields = { language: 'en', entryDate: '2026-11-26' }

describe('023-performance: audio index and backfill against a real Postgres', () => {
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

  const { launch } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  type App = Awaited<ReturnType<typeof launch>>

  const uploaded = async (app: App, data: Buffer, name: string) => {
    const { id } = await app.uploadVoice(app.alice, fields, { data, name })
    const [row] = await database.db.select().from(recordings).where(eq(recordings.id, id))
    if (!row) throw new Error('recording missing')
    return { row, path: join(app.dataDir, row.filePath) }
  }

  it('AC-22: a webm without index or duration is stored with both, same audio bytes', async () => {
    const original = cuelessWebm(300)
    expect(hasSeekIndexInFront(original)).toBe(false)
    const app = await launch()
    const { row, path } = await uploaded(app, original, 'memo.webm')
    const stored = readFileSync(path)
    expect(hasSeekIndexInFront(stored)).toBe(true)
    // the header and the index of five minutes of audio fit in one small first request
    expect(webmLayout(stored).firstClusterAt).toBeLessThan(32 * 1024)
    expect(packetHashes(stored, 'webm')).toEqual(packetHashes(original, 'webm'))
    expect(Math.abs(decodedSeconds(path) - row.durationMs / 1000)).toBeLessThan(0.02)
    expect(row.sizeBytes).toBe(stored.length)
    expect(row.seekable).toBe(true)
    expect(row.mimeType).toBe('audio/webm')
    const metric = await app.metrics.registry.getSingleMetricAsString('nightjar_audio_remux_total')
    expect(metric).toContain('nightjar_audio_remux_total{source="save",result="ok"} 1')
  })

  it('AC-22: an m4a is stored byte for byte as uploaded', async () => {
    const original = sampleAs('m4a')
    const app = await launch()
    const { row, path } = await uploaded(app, original, 'memo.m4a')
    expect(readFileSync(path).equals(original)).toBe(true)
    expect(row.sizeBytes).toBe(original.length)
    expect(row.seekable).toBe(true)
  })

  it('AC-22: when the remux fails the original is stored, the upload works and the log has the id only', async () => {
    const original = cuelessWebm(5)
    const app = await launch({ remux: () => Promise.reject(new Error(`broke ${marker}`)) })
    const { row, path } = await uploaded(app, original, `${marker}.webm`)
    expect(readFileSync(path).equals(original)).toBe(true)
    expect(row.seekable).toBe(false)
    expect(row.sizeBytes).toBe(original.length)
    const warning = app.capture.lines().find((line) => line.msg === 'recording remux failed')
    expect(warning).toMatchObject({ level: 'warn', recordingId: row.id })
    expectNoMarkersInLogs(app.capture, [marker, 'media/', row.filePath])
    const metric = await app.metrics.registry.getSingleMetricAsString('nightjar_audio_remux_total')
    expect(metric).toContain('nightjar_audio_remux_total{source="save",result="failed"} 1')
  })

  it('AC-19: the live events stream is not compressed and delivers an event within 100 ms', async () => {
    const app = await launch()
    const stream = await app.openStream(app.alice)
    expect(stream.status).toBe(200)
    expect(stream.contentType).toBe('text/event-stream')
    expect(stream.contentEncoding).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const sentAt = performance.now()
    await app.events.publishToUser(app.alice.id, {
      type: 'recording.updated',
      entryId: '00000000-0000-4000-8000-000000000001',
      recordingId: '00000000-0000-4000-8000-000000000002',
      status: 'done',
    })
    await waitFor(() => stream.seen.length > 0, 'the event')
    expect(performance.now() - sentAt).toBeLessThan(100)
  })

  it('AC-19: an audio range answer is a plain 206 with the right bytes', async () => {
    const app = await launch()
    const original = cuelessWebm(6)
    const { row, path } = await uploaded(app, original, 'memo.webm')
    const stored = readFileSync(path)
    const response = await app.app.inject({
      method: 'GET',
      url: `/api/v1/recordings/${row.id}/audio`,
      headers: { cookie: app.alice.cookie, range: 'bytes=100-399', 'accept-encoding': 'br, gzip' },
    })
    expect(response.statusCode).toBe(206)
    expect(response.headers['content-encoding']).toBeUndefined()
    expect(response.headers['cache-control']).toBe('private, no-store')
    expect(response.rawPayload.equals(stored.subarray(100, 400))).toBe(true)
  })

  describe('backfill', () => {
    const seedUnseekable = async (app: App, count: number) => {
      const seeded: { id: string; path: string; key: string; original: Buffer }[] = []
      for (let n = 0; n < count; n++) {
        const original = cuelessWebm(4 + n)
        const { id, entryId } = await app.uploadVoice(app.alice, fields, {
          data: original,
          name: 'memo.webm',
        })
        const key = recordingKey(app.alice.id, id, 'webm')
        writeFileSync(join(app.dataDir, key), original)
        await database.db
          .update(recordings)
          .set({
            seekable: false,
            sizeBytes: original.length,
            createdAt: new Date(Date.UTC(2026, 10, 20, 10, n)),
          })
          .where(eq(recordings.id, id))
        expect(entryId).toBeTruthy()
        seeded.push({ id, path: join(app.dataDir, key), key, original })
      }
      return seeded
    }

    const backfillOf = (app: App, remux = remuxForSeeking, storage = app.storage) =>
      createAudioBackfillHandler({
        database,
        storage,
        logger: app.logger,
        metrics: app.metrics,
        remux,
      })

    const rowOf = async (id: string) =>
      (await database.db.select().from(recordings).where(eq(recordings.id, id)))[0]

    it('AC-23: it fixes the good ones, leaves the broken one, drops the deleted one and counts', async () => {
      const app = await launch()
      const [good, broken, doomed] = await seedUnseekable(app, 3)
      if (!good || !broken || !doomed) throw new Error('seed')
      writeFileSync(broken.path, Buffer.from('not audio at all'))
      const brokenBytes = readFileSync(broken.path)
      const calls: string[] = []
      const run = backfillOf(app, async (input, output) => {
        calls.push(input)
        if (input === doomed.path) {
          await database.db.delete(recordings).where(eq(recordings.id, doomed.id))
        }
        await remuxForSeeking(input, output)
      })

      await run()

      const fixed = readFileSync(good.path)
      expect(hasSeekIndexInFront(fixed)).toBe(true)
      expect(packetHashes(fixed, 'webm')).toEqual(packetHashes(good.original, 'webm'))
      expect(await rowOf(good.id)).toMatchObject({ seekable: true, sizeBytes: fixed.length })
      expect(readFileSync(broken.path).equals(brokenBytes)).toBe(true)
      expect(await rowOf(broken.id)).toMatchObject({ seekable: false })
      expect(existsSync(doomed.path)).toBe(false)
      expect(await rowOf(doomed.id)).toBeUndefined()
      expect(calls).toEqual([good.path, broken.path, doomed.path])

      const lines = app.capture.lines()
      expect(lines.find((line) => line.msg === 'audio backfill failed')).toMatchObject({
        recordingId: broken.id,
      })
      expect(lines.find((line) => line.msg === 'audio backfill finished')).toMatchObject({
        done: 2,
        failed: 1,
      })
      expectNoMarkersInLogs(app.capture, ['media/', '.webm'])
      const metric = await app.metrics.registry.getSingleMetricAsString(
        'nightjar_audio_remux_total',
      )
      expect(metric).toContain('{source="backfill",result="ok"} 2')
      expect(metric).toContain('{source="backfill",result="failed"} 1')

      // a second start remuxes only the rows that failed before
      calls.length = 0
      await run()
      expect(calls).toEqual([broken.path])
      expect(await rowOf(good.id)).toMatchObject({ seekable: true })
    })

    it('AC-23: a copy of another length is thrown away and the original stays', async () => {
      const app = await launch()
      const [only] = await seedUnseekable(app, 1)
      if (!only) throw new Error('seed')
      await database.db
        .update(recordings)
        .set({ durationMs: 60_000 })
        .where(eq(recordings.id, only.id))
      await backfillOf(app)()
      expect(readFileSync(only.path).equals(only.original)).toBe(true)
      expect(await rowOf(only.id)).toMatchObject({ seekable: false })
      expect(readdirSync(join(app.dataDir, 'tmp'))).toEqual([])
      expect(
        app.capture.lines().find((line) => line.msg === 'audio backfill failed'),
      ).toMatchObject({ recordingId: only.id })
    })

    it('AC-22: on save a copy of another length is not stored, the original is, with seekable false', async () => {
      const shortCopy = (input: string, output: string) =>
        // stream copy of one second only: a shorter file than the recording
        remuxForSeeking(input, output, ['-t', '1'])
      const app = await launch({ remux: shortCopy })
      const original = cuelessWebm(8)
      const { row, path } = await uploaded(app, original, 'memo.webm')
      expect(readFileSync(path).equals(original)).toBe(true)
      expect(row.seekable).toBe(false)
    })

    it('AC-23: a failed remux leaves no temp file behind and the original file as it was', async () => {
      const app = await launch()
      const [only] = await seedUnseekable(app, 1)
      if (!only) throw new Error('seed')
      await backfillOf(app, () => Promise.reject(new Error('boom')))()
      expect(readFileSync(only.path).equals(only.original)).toBe(true)
      expect(await rowOf(only.id)).toMatchObject({ seekable: false })
      expect(existsSync(join(app.dataDir, 'tmp'))).toBe(true)
      expect(readdirSync(join(app.dataDir, 'tmp'))).toEqual([])
    })

    it('AC-23: it checks the free disk space first and skips what does not fit', async () => {
      const app = await launch()
      const [only] = await seedUnseekable(app, 1)
      if (!only) throw new Error('seed')
      const remux = vi.fn(remuxForSeeking)
      const full = { ...app.storage, freeBytes: () => Promise.resolve(1024) }
      await backfillOf(app, remux, full)()
      expect(remux).not.toHaveBeenCalled()
      expect(readFileSync(only.path).equals(only.original)).toBe(true)
      expect(await rowOf(only.id)).toMatchObject({ seekable: false })
      expect(
        app.capture.lines().find((line) => line.msg === 'audio backfill finished'),
      ).toMatchObject({ skipped: 1, done: 0 })
    })

    it('AC-23: a server start queues the backfill', async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'nightjar-backfill-'))
      const [owner] = await database.db
        .insert(users)
        .values({ name: 'owner', username: 'owner' })
        .returning()
      const [journal] = await database.db
        .insert(journals)
        .values({ userId: owner?.id ?? '', name: 'Napló', isDefault: true })
        .returning()
      const [entry] = await database.db
        .insert(entries)
        .values({ userId: owner?.id ?? '', journalId: journal?.id ?? '', entryDate: '2026-11-20' })
        .returning()
      const original = cuelessWebm(5)
      const [row] = await database.db
        .insert(recordings)
        .values({
          userId: owner?.id ?? '',
          entryId: entry?.id ?? '',
          filePath: 'media/placeholder',
          mimeType: 'audio/webm',
          sizeBytes: original.length,
          durationMs: 5000,
          language: 'en',
          status: 'skipped',
          seekable: false,
        })
        .returning()
      const key = recordingKey(owner?.id ?? '', row?.id ?? '', 'webm')
      await database.db
        .update(recordings)
        .set({ filePath: key })
        .where(eq(recordings.id, row?.id ?? ''))
      mkdirSync(join(dataDir, 'media', owner?.id ?? '', 'recordings'), { recursive: true })
      writeFileSync(join(dataDir, key), original)
      const server = await start({
        config: loadConfig({
          DATABASE_URL: postgres.getConnectionUri(),
          PORT: '0',
          NIGHTJAR_METRICS_PORT: '0',
          NIGHTJAR_DATA_DIR: dataDir,
        }),
        logger: createLogger({ level: 'silent' }),
        migrationsFolder: shippedMigrations,
        exit: () => undefined,
      })
      try {
        await server.ready
        await waitFor(async () => (await rowOf(row?.id ?? ''))?.seekable === true, 'the backfill')
        expect(hasSeekIndexInFront(readFileSync(join(dataDir, key)))).toBe(true)
      } finally {
        await server.close()
      }
    })
  })

  it('AC-24: the migration marks existing webm recordings as not seekable and the rest as seekable', async () => {
    const before = mkdtempSync(join(tmpdir(), 'nightjar-before-seekable-'))
    cpSync(shippedMigrations, before, { recursive: true })
    const journalPath = join(before, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.tag < '0019')
    writeFileSync(journalPath, JSON.stringify(journal))

    const admin = new Client({ connectionString: postgres.getConnectionUri() })
    await admin.connect()
    await admin.query('drop database if exists upgraded_seekable')
    await admin.query('create database upgraded_seekable')
    await admin.end()
    const url = new URL(postgres.getConnectionUri())
    url.pathname = '/upgraded_seekable'
    const upgraded = createDatabase(url.toString(), createLogger({ level: 'silent' }))
    try {
      await upgraded.migrate(before)
      await upgraded.db.execute(
        sql`insert into users (id, name, username) values (gen_random_uuid(), 'Old', 'old')`,
      )
      await upgraded.db.execute(
        sql`insert into journals (user_id, name, is_default) select id, 'Napló', true from users`,
      )
      await upgraded.db.execute(
        sql`insert into entries (user_id, journal_id, entry_date) select u.id, j.id, '2026-11-01' from users u join journals j on j.user_id = u.id`,
      )
      for (const [name, mime] of [
        ['a.webm', 'audio/webm'],
        ['b.m4a', 'audio/mp4'],
        ['c.ogg', 'audio/ogg'],
        ['d.wav', 'audio/wav'],
      ] as const) {
        await upgraded.db.execute(sql`
          insert into recordings (user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status)
          select user_id, id, ${`media/x/recordings/${name}`}, ${mime}, 10, 1000, 'en', 'skipped' from entries`)
      }
      await upgraded.migrate(shippedMigrations)
      const rows = await upgraded.db.select().from(recordings).orderBy(desc(recordings.filePath))
      expect(rows.map((row) => [row.filePath.split('/').pop(), row.seekable])).toEqual([
        ['d.wav', true],
        ['c.ogg', true],
        ['b.m4a', true],
        ['a.webm', false],
      ])
    } finally {
      await upgraded.close()
    }
  })
})
