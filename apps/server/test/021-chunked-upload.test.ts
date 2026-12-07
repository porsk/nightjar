import { randomBytes, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { uploadPartBytes } from '@nightjar/shared/recordings'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, recordings, uploads, users } from '../src/db/schema.ts'
import { uploadExpireQueue } from '../src/jobs.ts'
import { createLogger } from '../src/logger.ts'
import { createUploadExpireHandler, resetJoiningUploads } from '../src/modules/uploads/routes.ts'
import { start } from '../src/start.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import { startPostgres } from './support/postgres.ts'
import {
  createVoiceHarness,
  enWav,
  filesUnder,
  resetInstanceSettings,
  waitFor,
} from './support/voice-harness.ts'

const marker = 'ZQX-PRIVATE-7781'
const kib = 1024
const usersPath = '/api/v1/admin/users'

interface UploadJson {
  id: string
  size: number
  partSize: number
  partCount: number
  received: number[]
  status: string
  recordingId: string | null
  entryId: string | null
  error: string | null
  expiresAt: string
}

/** A WAV file with a correct header and random samples, so the parts can be told apart. */
const wavOf = (pcmBytes: number) => {
  const header = Buffer.from(enWav.subarray(0, 44))
  header.writeUInt32LE(36 + pcmBytes, 4)
  header.writeUInt32LE(pcmBytes, 40)
  return Buffer.concat([header, randomBytes(pcmBytes)])
}

describe('021-chunked-upload: chunked uploads API against a real Postgres', () => {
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
    vi.restoreAllMocks()
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  const { launch } = createVoiceHarness({
    postgres: () => postgres,
    database: () => database,
    cleanups,
  })

  type App = Awaited<ReturnType<typeof launch>>
  type User = { cookie: string; id: string }

  const fields = { language: 'en', entryDate: '2026-11-26' }

  const create = async (app: App, size: number, user: User = app.alice, extra: object = {}) => {
    const response = await app.createUpload(user, { size, ...fields, ...extra })
    expect(response.statusCode).toBe(201)
    return response.json<UploadJson>()
  }

  const partOf = (data: Buffer, n: number, partSize = 64 * kib) =>
    data.subarray(n * partSize, (n + 1) * partSize)

  const sendAll = async (app: App, user: User, id: string, data: Buffer, partSize = 64 * kib) => {
    for (let n = 0; n * partSize < data.length; n++) {
      expect((await app.putPart(user, id, n, partOf(data, n, partSize))).statusCode).toBe(204)
    }
  }

  const complete = (app: App, user: User, id: string) =>
    app.call(user, 'POST', `/api/v1/uploads/${id}/complete`)

  const state = async (app: App, id: string, user: User = app.alice) =>
    (await app.call(user, 'GET', `/api/v1/uploads/${id}`)).json<UploadJson>()

  const folderOf = (app: App, id: string, user: User = app.alice) =>
    join(app.dataDir, 'media', user.id, 'uploads', id)

  describe('create, parts and limits', () => {
    it('AC-1: create answers with the part layout, makes the folder and queues the expiry job', async () => {
      const app = await launch({ uploadPartBytes })
      const body = await create(app, 157_286_400)
      expect(body).toMatchObject({
        partSize: 8_388_608,
        partCount: 19,
        received: [],
        status: 'receiving',
        recordingId: null,
      })
      const [row] = await database.db.select().from(uploads).where(eq(uploads.id, body.id))
      const day = 24 * 60 * 60 * 1000
      expect(new Date(body.expiresAt).getTime()).toBe((row?.createdAt.getTime() ?? 0) + day)
      expect(readdirSync(folderOf(app, body.id))).toEqual([])
      const jobs = await app.jobs.boss.findJobs(uploadExpireQueue, { key: body.id })
      expect(jobs).toHaveLength(1)
      expect(jobs[0]?.data).toEqual({ userId: app.alice.id, uploadId: body.id })
      expect(jobs[0]?.startAfter.getTime()).toBe((row?.createdAt.getTime() ?? 0) + day)
    })

    it('AC-2: refuses a bad create with the right code and leaves nothing behind', async () => {
      const app = await launch()
      const entry = await app.call(app.bob, 'POST', '/api/v1/entries', { bodyMd: 'bob' })
      const bobsEntry = entry.json<{ id: string }>().id
      const bobsJournal = (await app.call(app.bob, 'GET', '/api/v1/journals')).json<{
        journals: { id: string }[]
      }>().journals[0]?.id
      const attempts: [object, number, string?][] = [
        [{ size: 200 * 1024 * 1024 + 1, ...fields }, 413, 'file_too_large'],
        [{ size: 0, ...fields }, 400, 'invalid_request'],
        [{ size: -1, ...fields }, 400, 'invalid_request'],
        [{ size: 1.5, ...fields }, 400, 'invalid_request'],
        [{ size: 10, entryDate: '2026-11-26' }, 400, 'invalid_request'],
        [{ size: 10, ...fields, entryId: randomUUID() }, 400, 'invalid_request'],
        [{ size: 10, language: 'en' }, 400, 'invalid_request'],
        [{ size: 10, language: 'en', entryId: randomUUID(), journalId: randomUUID() }, 400],
        [{ size: 10, language: 'en', entryDate: '2026-11-28' }, 400, 'invalid_entry_date'],
        [{ size: 10, language: 'en', entryId: bobsEntry }, 404, 'entry_not_found'],
        [{ size: 10, ...fields, journalId: bobsJournal }, 404, 'journal_not_found'],
      ]
      for (const [body, status, code] of attempts) {
        const response = await app.createUpload(app.alice, body)
        expect(response.statusCode, JSON.stringify(body)).toBe(status)
        if (code) expect(response.json()).toMatchObject({ error: { code } })
      }
      expect(await database.db.select().from(uploads)).toHaveLength(0)
      expect(existsSync(join(app.dataDir, 'media'))).toBe(false)
      expect(await app.jobs.boss.findJobs(uploadExpireQueue, {})).toHaveLength(0)
    })

    it('AC-3: parts sent out of order are joined into the original file', async () => {
      const app = await launch()
      const data = wavOf(150 * kib - 44)
      const up = await create(app, data.length)
      expect(up.partCount).toBe(3)
      for (const n of [2, 0, 1]) {
        expect((await app.putPart(app.alice, up.id, n, partOf(data, n))).statusCode).toBe(204)
      }
      expect((await state(app, up.id)).received).toEqual([0, 1, 2])
      const done = await complete(app, app.alice, up.id)
      expect(done.statusCode).toBe(201)
      const [row] = await database.db.select().from(recordings)
      expect(readFileSync(join(app.dataDir, row?.filePath ?? '')).equals(data)).toBe(true)
    })

    it('AC-3: a file of exactly one part is one part, and one byte more is two', async () => {
      const app = await launch()
      expect((await create(app, 64 * kib)).partCount).toBe(1)
      expect((await create(app, 64 * kib + 1)).partCount).toBe(2)
      expect((await create(app, 1)).partCount).toBe(1)
    })

    it('AC-4: a part that is too short, too long or has a wrong content-length is refused', async () => {
      const app = await launch()
      const data = wavOf(150 * kib - 44)
      const up = await create(app, data.length)
      const whole = partOf(data, 0)
      const attempts = [
        await app.putPart(app.alice, up.id, 0, whole.subarray(0, whole.length - 1)),
        await app.putPart(app.alice, up.id, 0, Buffer.concat([whole, Buffer.from([1])])),
        await app.putPart(app.alice, up.id, 0, whole, { 'content-length': '10' }),
        await app.putPart(app.alice, up.id, 0, whole, {
          'content-length': String(whole.length + 1),
        }),
      ]
      for (const response of attempts) {
        expect(response.statusCode).toBe(400)
        expect(response.json()).toMatchObject({ error: { code: 'part_size_mismatch' } })
      }
      expect(readdirSync(folderOf(app, up.id))).toEqual([])
      expect((await state(app, up.id)).received).toEqual([])
      for (const n of [3, -1, 'x']) {
        const response = await app.putPart(app.alice, up.id, n, whole)
        expect(response.statusCode, String(n)).toBe(400)
        expect(response.json()).toMatchObject({ error: { code: 'invalid_part' } })
      }
    })

    it('AC-5: a part sent twice is listed once, and two parallel copies never mix', async () => {
      const app = await launch()
      const data = wavOf(150 * kib - 44)
      const up = await create(app, data.length)
      expect((await app.putPart(app.alice, up.id, 0, partOf(data, 0))).statusCode).toBe(204)
      expect((await app.putPart(app.alice, up.id, 0, partOf(data, 0))).statusCode).toBe(204)
      expect((await state(app, up.id)).received).toEqual([0])

      const [a, b] = await Promise.all([
        app.putPart(app.alice, up.id, 1, Buffer.alloc(64 * kib, 0x41)),
        app.putPart(app.alice, up.id, 1, Buffer.alloc(64 * kib, 0x42)),
      ])
      expect([a.statusCode, b.statusCode]).toEqual([204, 204])
      const stored = readFileSync(join(folderOf(app, up.id), '1'))
      expect(stored.length).toBe(64 * kib)
      expect(stored.every((byte) => byte === stored[0])).toBe(true)
      expect(readdirSync(folderOf(app, up.id)).sort()).toEqual(['0', '1'])
    })

    it('AC-6: a first part that is not audio stops the upload after that part', async () => {
      const app = await launch()
      const heads = [Buffer.from('%PDF-1.7\n'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])]
      for (const head of heads) {
        const part = Buffer.concat([head, Buffer.alloc(64 * kib - head.length)])
        const up = await create(app, 150 * kib)
        const refused = await app.putPart(app.alice, up.id, 0, part)
        expect(refused.statusCode).toBe(415)
        expect(refused.json()).toMatchObject({ error: { code: 'unsupported_audio' } })
        expect(existsSync(folderOf(app, up.id))).toBe(false)
        expect(await state(app, up.id)).toMatchObject({
          status: 'failed',
          error: 'unsupported_audio',
        })
        const again = await app.putPart(app.alice, up.id, 1, Buffer.alloc(64 * kib))
        expect(again.statusCode).toBe(409)
        expect(again.json()).toMatchObject({ error: { code: 'upload_closed' } })
      }
    })
  })

  describe('complete', () => {
    it('AC-7: complete stores the recording, removes the parts and is safe to repeat', async () => {
      const app = await launch()
      const up = await create(app, enWav.length)
      await sendAll(app, app.alice, up.id, enWav)
      const done = await complete(app, app.alice, up.id)
      expect(done.statusCode).toBe(201)
      const body = done.json<{ id: string; mimeType: string; durationMs: number; status: string }>()
      expect(body.mimeType).toBe('audio/wav')
      expect(Math.abs(body.durationMs - (enWav.length - 44) / 32)).toBeLessThan(100)
      expect(['pending', 'skipped']).toContain(body.status)
      expect(
        existsSync(join(app.dataDir, 'media', app.alice.id, 'recordings', `${body.id}.wav`)),
      ).toBe(true)
      expect(existsSync(folderOf(app, up.id))).toBe(false)
      expect(filesUnder(join(app.dataDir, 'tmp'))).toEqual([])
      const finished = await state(app, up.id)
      expect(finished).toMatchObject({ status: 'done', recordingId: body.id })
      expect(finished.entryId).toBeTruthy()

      const second = await complete(app, app.alice, up.id)
      expect(second.statusCode).toBe(200)
      expect(second.json<{ id: string }>().id).toBe(body.id)
      expect(await database.db.select().from(recordings)).toHaveLength(1)
      expect(await database.db.select().from(entries)).toHaveLength(1)
    })

    it('AC-7: a client that hangs up during complete still gets its recording, found with GET', async () => {
      const app = await launch()
      const up = await create(app, enWav.length)
      await sendAll(app, app.alice, up.id, enWav)
      let release = (): void => undefined
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const adopt = app.storage.adopt.bind(app.storage)
      let reached = false
      vi.spyOn(app.storage, 'adopt').mockImplementation(async (from, key) => {
        reached = true
        await gate
        await adopt(from, key)
      })
      const address = await app.app.listen({ port: 0, host: '127.0.0.1' })
      const controller = new AbortController()
      const request = fetch(`${address}/api/v1/uploads/${up.id}/complete`, {
        method: 'POST',
        headers: { cookie: app.alice.cookie },
        signal: controller.signal,
      }).catch(() => undefined)
      await waitFor(() => reached, 'the complete to reach the file move')
      controller.abort()
      await request
      release()
      const finished = await waitFor(async () => {
        const current = await state(app, up.id)
        return current.status === 'done' ? current : false
      }, 'the upload to finish')
      expect(finished.recordingId).toBeTruthy()
      expect(await database.db.select().from(recordings)).toHaveLength(1)
    })

    it('AC-8: complete with a part missing is refused, and parallel completes make one recording', async () => {
      const app = await launch()
      const data = wavOf(150 * kib - 44)
      const up = await create(app, data.length)
      await app.putPart(app.alice, up.id, 0, partOf(data, 0))
      await app.putPart(app.alice, up.id, 2, partOf(data, 2))
      const missing = await complete(app, app.alice, up.id)
      expect(missing.statusCode).toBe(409)
      expect(missing.json()).toMatchObject({ error: { code: 'parts_missing' } })
      expect((await state(app, up.id)).status).toBe('receiving')

      await app.putPart(app.alice, up.id, 1, partOf(data, 1))
      const [a, b] = await Promise.all([
        complete(app, app.alice, up.id),
        complete(app, app.alice, up.id),
      ])
      const codes = [a.statusCode, b.statusCode].sort((x, y) => x - y)
      expect(codes[0]).toBe(201)
      expect([200, 409]).toContain(codes[1])
      const refused = [a, b].find((response) => response.statusCode === 409)
      if (refused) expect(refused.json()).toMatchObject({ error: { code: 'upload_busy' } })
      expect(await database.db.select().from(recordings)).toHaveLength(1)
    })

    it('AC-9: a refused complete leaves nothing, fails the upload and answers the same again', async () => {
      const app = await launch({ uploadPartBytes })
      const folder = mkdtempSync(join(tmpdir(), 'nightjar-long-'))
      const path = join(folder, 'long.wav')
      const made = spawnSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono'],
        ...['-t', '10900', '-c:a', 'pcm_u8', path],
      ])
      expect(made.status).toBe(0)
      const long = readFileSync(path)
      const garbage = Buffer.concat([
        Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVE'),
        Buffer.alloc(100, 7),
      ])
      const textEntry = await app.call(app.alice, 'POST', '/api/v1/entries', { bodyMd: 'x' })
      const entryId = textEntry.json<{ id: string }>().id

      const cases: [string, Buffer, object, number, string][] = [
        ['too long', long, fields, 413, 'recording_too_long'],
        ['garbage', garbage, fields, 415, 'unsupported_audio'],
        ['entry deleted', enWav, { language: 'en', entryId }, 404, 'entry_not_found'],
      ]
      for (const [name, data, target, status, code] of cases) {
        const up = await create(app, data.length, app.alice, {
          entryDate: undefined,
          entryId: undefined,
          ...target,
        })
        await sendAll(app, app.alice, up.id, data, uploadPartBytes)
        if (name === 'entry deleted') {
          expect(
            (await app.call(app.alice, 'DELETE', `/api/v1/entries/${entryId}`)).statusCode,
          ).toBe(204)
        }
        const response = await complete(app, app.alice, up.id)
        expect(response.statusCode, name).toBe(status)
        expect(response.json(), name).toMatchObject({ error: { code } })
        expect(await database.db.select().from(recordings), name).toHaveLength(0)
        expect(filesUnder(join(app.dataDir, 'media', app.alice.id, 'recordings')), name).toEqual([])
        expect(existsSync(folderOf(app, up.id)), name).toBe(false)
        expect(await state(app, up.id), name).toMatchObject({ status: 'failed', error: code })
        const again = await complete(app, app.alice, up.id)
        expect(again.statusCode, name).toBe(status)
        expect(again.json(), name).toMatchObject({ error: { code } })
      }
    }, 120_000)

    it('AC-10: an unexpected failure keeps the parts, and a row left joining is reset when the server starts', async () => {
      const app = await launch()
      const up = await create(app, enWav.length)
      await sendAll(app, app.alice, up.id, enWav)
      vi.spyOn(app.storage, 'read').mockImplementationOnce(() => {
        throw new Error('disk failure')
      })
      const broken = await complete(app, app.alice, up.id)
      expect(broken.statusCode).toBe(500)
      const kept = await state(app, up.id)
      expect(kept.status).toBe('receiving')
      expect(kept.received).toHaveLength(kept.partCount)
      expect((await complete(app, app.alice, up.id)).statusCode).toBe(201)

      const stuck = await create(app, enWav.length)
      await sendAll(app, app.alice, stuck.id, enWav)
      await database.db.update(uploads).set({ status: 'joining' }).where(eq(uploads.id, stuck.id))
      expect((await complete(app, app.alice, stuck.id)).statusCode).toBe(409)
      await resetJoiningUploads(database)
      expect((await state(app, stuck.id)).status).toBe('receiving')
      expect((await complete(app, app.alice, stuck.id)).statusCode).toBe(201)
    })

    it('AC-10: a server start resets uploads left joining', async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'nightjar-joining-'))
      const [owner] = await database.db
        .insert(users)
        .values({ name: 'owner', username: 'owner' })
        .returning()
      const [row] = await database.db
        .insert(uploads)
        .values({
          userId: owner?.id ?? '',
          sizeBytes: 10,
          partSize: 10,
          language: 'en',
          entryDate: '2026-11-26',
          status: 'joining',
        })
        .returning()
      const folder = join(dataDir, 'media', owner?.id ?? '', 'uploads', row?.id ?? '')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, '0'), 'x')
      const server = await start({
        config: loadConfig({
          DATABASE_URL: postgres.getConnectionUri(),
          PORT: '0',
          NIGHTJAR_METRICS_PORT: '0',
          NIGHTJAR_DATA_DIR: dataDir,
        }),
        logger: createLogger({ level: 'silent' }),
        migrationsFolder: join(import.meta.dirname, '../migrations'),
        exit: () => undefined,
      })
      try {
        await server.ready
        const [after] = await database.db
          .select()
          .from(uploads)
          .where(eq(uploads.id, row?.id ?? ''))
        expect(after?.status).toBe('receiving')
        expect(existsSync(join(folder, '0'))).toBe(true)
      } finally {
        await server.close()
      }
    })
  })

  describe('delete, expiry, ownership and limits', () => {
    it('AC-11: delete removes the row and the folder, and is refused while joining', async () => {
      const app = await launch()
      const data = wavOf(100 * kib)
      const up = await create(app, data.length)
      await app.putPart(app.alice, up.id, 0, partOf(data, 0))
      await app.putPart(app.alice, up.id, 1, partOf(data, 1))
      expect((await app.call(app.alice, 'DELETE', `/api/v1/uploads/${up.id}`)).statusCode).toBe(204)
      expect(existsSync(folderOf(app, up.id))).toBe(false)
      expect((await app.call(app.alice, 'GET', `/api/v1/uploads/${up.id}`)).statusCode).toBe(404)

      const busy = await create(app, data.length)
      await database.db.update(uploads).set({ status: 'joining' }).where(eq(uploads.id, busy.id))
      const refused = await app.call(app.alice, 'DELETE', `/api/v1/uploads/${busy.id}`)
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toMatchObject({ error: { code: 'upload_busy' } })
    })

    it('AC-12: the expiry job removes receiving, done and failed uploads, but not a joining one', async () => {
      const app = await launch()
      const expire = createUploadExpireHandler({ database, storage: app.storage })
      const job = (id: string) => ({ data: { userId: app.alice.id, uploadId: id } })
      const receiving = await create(app, enWav.length)
      await app.putPart(app.alice, receiving.id, 0, partOf(enWav, 0))
      const finished = await create(app, enWav.length)
      await sendAll(app, app.alice, finished.id, enWav)
      expect((await complete(app, app.alice, finished.id)).statusCode).toBe(201)
      const failed = await create(app, 100)
      await app.putPart(app.alice, failed.id, 0, Buffer.alloc(100))
      const joining = await create(app, 100)
      await database.db.update(uploads).set({ status: 'joining' }).where(eq(uploads.id, joining.id))

      for (const id of [receiving.id, finished.id, failed.id]) await expire(job(id))
      await expect(expire(job(joining.id))).rejects.toThrow()
      await expect(expire(job(randomUUID()))).resolves.toBeUndefined()
      await expect(expire(job(receiving.id))).resolves.toBeUndefined()

      const left = await database.db.select({ id: uploads.id }).from(uploads)
      expect(left.map((row) => row.id)).toEqual([joining.id])
      expect(existsSync(folderOf(app, receiving.id))).toBe(false)
    })

    it('AC-12: deleting a user removes their upload rows and media folder', async () => {
      const app = await launch()
      const up = await create(app, 100, app.bob)
      await app.putPart(app.bob, up.id, 0, Buffer.alloc(100))
      expect(existsSync(join(app.dataDir, 'media', app.bob.id))).toBe(true)
      const response = await app.call(app.alice, 'DELETE', `${usersPath}/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(response.statusCode).toBe(204)
      expect(await database.db.select().from(uploads)).toHaveLength(0)
      expect(existsSync(join(app.dataDir, 'media', app.bob.id))).toBe(false)
    })

    it('AC-13: another user, an admin too, never reaches an upload, and a session is needed', async () => {
      const app = await launch()
      const up = await create(app, enWav.length, app.bob)
      await sendAll(app, app.bob, up.id, enWav)
      const routes: [string, string, Buffer?][] = [
        ['GET', `/api/v1/uploads/${up.id}`],
        ['PUT', `/api/v1/uploads/${up.id}/parts/0`, Buffer.alloc(64 * kib)],
        ['POST', `/api/v1/uploads/${up.id}/complete`],
        ['DELETE', `/api/v1/uploads/${up.id}`],
        ['GET', '/api/v1/uploads/not-an-id'],
      ]
      for (const [method, path, payload] of routes) {
        const response = await app.app.inject({
          method: method as 'GET',
          url: path,
          headers: {
            cookie: app.alice.cookie,
            ...(payload ? { 'content-type': 'application/octet-stream' } : {}),
          },
          ...(payload ? { payload } : {}),
        })
        expect(response.statusCode, `${method} ${path}`).toBe(404)
        expect(response.json()).toMatchObject({ error: { code: 'upload_not_found' } })
        const anonymous = await app.app.inject({ method: method as 'GET', url: path })
        expect(anonymous.statusCode, `${method} ${path} without a session`).toBe(401)
      }
      expect((await state(app, up.id, app.bob)).received).toHaveLength(up.partCount)
      expect((await app.call(null, 'POST', '/api/v1/uploads')).statusCode).toBe(401)
    })

    it('AC-14: creates and parts have their own limits per user', async () => {
      const app = await launch()
      const first = await create(app, 100)
      for (let i = 1; i < 30; i++) await create(app, 10)
      const over = await app.createUpload(app.alice, { size: 10, ...fields })
      expect(over.statusCode).toBe(429)
      expect(over.json()).toMatchObject({ error: { code: 'too_many_attempts' } })
      expect(over.headers['retry-after']).toBeDefined()

      const body = enWav.subarray(0, 100)
      for (let i = 0; i < 120; i++) {
        expect((await app.putPart(app.alice, first.id, 0, body)).statusCode).toBe(204)
      }
      const limited = await app.putPart(app.alice, first.id, 0, body)
      expect(limited.statusCode).toBe(429)
      expect(limited.json()).toMatchObject({ error: { code: 'too_many_attempts' } })
      const theirs = await create(app, 100, app.bob)
      expect((await app.putPart(app.bob, theirs.id, 0, body)).statusCode).toBe(204)
    }, 60_000)

    it('AC-14: parts are outside the general limit of the address', async () => {
      const app = await launch({ rateLimitMax: 5 })
      const up = await create(app, 100)
      for (let i = 0; i < 10; i++) {
        expect((await app.putPart(app.alice, up.id, 0, enWav.subarray(0, 100))).statusCode).toBe(
          204,
        )
      }
    })

    it('AC-15: the old upload route is gone and photos still upload', async () => {
      const app = await launch()
      const old = await app.call(app.alice, 'POST', '/api/v1/recordings', {})
      expect(old.statusCode).toBe(404)
      const entry = await app.call(app.alice, 'POST', '/api/v1/entries', { bodyMd: 'p' })
      const entryId = entry.json<{ id: string }>().id
      const jpeg = readFileSync(join(import.meta.dirname, '../../../e2e/fixtures/photo-sample.jpg'))
      const boundary = '----nightjar'
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="photo"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        jpeg,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ])
      const photo = await app.app.inject({
        method: 'POST',
        url: `/api/v1/entries/${entryId}/photos`,
        headers: {
          cookie: app.alice.cookie,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      })
      expect(photo.statusCode).toBe(201)
    })

    it('AC-16: file names never reach the server, the logs or the parts on disk', async () => {
      const app = await launch()
      const data = wavOf(150 * kib - 44)
      const up = await create(app, data.length)
      await sendAll(app, app.alice, up.id, data)
      expect(readdirSync(folderOf(app, up.id)).sort()).toEqual(['0', '1', '2'])
      expect((await complete(app, app.alice, up.id)).statusCode).toBe(201)
      const refused = await create(app, 100)
      await app.putPart(app.alice, refused.id, 0, Buffer.alloc(100))
      const broken = await create(app, 100)
      await app.putPart(app.alice, broken.id, 0, enWav.subarray(0, 100))
      await complete(app, app.alice, broken.id)
      expectNoMarkersInLogs(app.capture, [marker, up.id, refused.id, broken.id, 'media/'])
      const everything = await database.db.execute(
        sql`select string_agg(to_jsonb(u)::text, ' ') as text from uploads u`,
      )
      expect(JSON.stringify(everything.rows)).not.toContain(marker)
    })

    it('AC-10: a write that fails during the join answers 500 and the server stays up', async () => {
      const app = await launch()
      const up = await create(app, enWav.length)
      await sendAll(app, app.alice, up.id, enWav)
      vi.spyOn(app.storage, 'tempFile').mockResolvedValueOnce({
        path: join(app.dataDir, 'missing-folder', 'joined.bin'),
        remove: () => Promise.resolve(),
      })
      const broken = await complete(app, app.alice, up.id)
      expect(broken.statusCode).toBe(500)
      expect((await state(app, up.id)).status).toBe('receiving')
      expect((await complete(app, app.alice, up.id)).statusCode).toBe(201)
    })

    it('AC-15: only the upload routes accept an octet-stream body', async () => {
      const app = await launch()
      for (const url of ['/api/v1/entries', '/api/v1/auth/sign-out']) {
        const response = await app.app.inject({
          method: 'POST',
          url,
          headers: { cookie: app.alice.cookie, 'content-type': 'application/octet-stream' },
          payload: Buffer.from('x'),
        })
        expect(response.statusCode, url).toBe(415)
      }
    })

    it('AC-14: parts are also limited per address, for everyone behind it', async () => {
      const app = await launch({ uploadPartsPerAddress: 3 })
      const mine = await create(app, 100)
      const theirs = await create(app, 100, app.bob)
      const body = enWav.subarray(0, 100)
      for (let i = 0; i < 3; i++) {
        expect((await app.putPart(app.alice, mine.id, 0, body)).statusCode).toBe(204)
      }
      const limited = await app.putPart(app.bob, theirs.id, 0, body)
      expect(limited.statusCode).toBe(429)
      expect(limited.json()).toMatchObject({ error: { code: 'too_many_attempts' } })
    })

    it('AC-12: the expiry job leaves the parts of a row that started joining after it looked', async () => {
      const app = await launch()
      const up = await create(app, 100)
      await app.putPart(app.alice, up.id, 0, enWav.subarray(0, 100))
      const racing = {
        db: {
          select: database.db.select.bind(database.db),
          delete: () => ({ where: () => ({ returning: () => Promise.resolve([]) }) }),
        },
      } as unknown as Database
      const expire = createUploadExpireHandler({ database: racing, storage: app.storage })
      await expect(expire({ data: { userId: app.alice.id, uploadId: up.id } })).rejects.toThrow()
      expect(existsSync(folderOf(app, up.id))).toBe(true)

      await database.db.update(uploads).set({ status: 'joining' }).where(eq(uploads.id, up.id))
      const real = createUploadExpireHandler({ database, storage: app.storage })
      await expect(real({ data: { userId: app.alice.id, uploadId: up.id } })).rejects.toThrow()
      expect(existsSync(folderOf(app, up.id))).toBe(true)
    })

    it('AC-6: a refused first part does not fail an upload that started joining meanwhile', async () => {
      const app = await launch()
      const up = await create(app, 150 * kib)
      const body = new PassThrough()
      const pending = app.app.inject({
        method: 'PUT',
        url: `/api/v1/uploads/${up.id}/parts/0`,
        headers: {
          cookie: app.alice.cookie,
          'content-type': 'application/octet-stream',
          'content-length': String(64 * kib),
        },
        payload: body,
      })
      await new Promise((resolve) => setTimeout(resolve, 150))
      await database.db.update(uploads).set({ status: 'joining' }).where(eq(uploads.id, up.id))
      body.end(Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64 * kib - 9)]))
      expect((await pending).statusCode).toBe(415)
      const [row] = await database.db.select().from(uploads).where(eq(uploads.id, up.id))
      expect(row?.status).toBe('joining')
      expect(existsSync(folderOf(app, up.id))).toBe(true)
    })

    const sendShort = async (app: App, up: UploadJson, keepOpen: boolean) => {
      const address = await app.app.listen({ port: 0, host: '127.0.0.1' })
      const port = Number(new URL(address).port)
      const socket = connect(port, '127.0.0.1')
      const closed = new Promise<void>((resolve) => socket.once('close', resolve))
      socket.on('error', () => undefined)
      socket.write(
        [
          `PUT /api/v1/uploads/${up.id}/parts/0 HTTP/1.1`,
          'host: localhost',
          `cookie: ${app.alice.cookie}`,
          'content-type: application/octet-stream',
          `content-length: ${String(64 * kib)}`,
          '',
          '',
        ].join('\r\n'),
      )
      socket.write(Buffer.alloc(100, 1))
      if (!keepOpen) socket.end()
      return closed
    }

    it('AC-4: a body that stops early is answered as a bad part, not as a server error, and leaves no temp file', async () => {
      const app = await launch()
      const up = await create(app, 150 * kib)
      void sendShort(app, up, false)
      await waitFor(
        () =>
          app.capture
            .lines()
            .some((line) => line['msg'] === 'request failed' && line['statusCode'] === 400),
        'the bad part to be logged',
      )
      expect(app.capture.lines().filter((line) => line['level'] === 'error')).toEqual([])
      expect(readdirSync(folderOf(app, up.id))).toEqual([])
    })

    it('AC-4: a sender that goes quiet is dropped after the idle time', async () => {
      const app = await launch({ uploadPartIdleTimeoutMs: 300 })
      const up = await create(app, 150 * kib)
      const outcome = await Promise.race([
        sendShort(app, up, true).then(() => 'dropped'),
        new Promise((resolve) => {
          setTimeout(() => {
            resolve('held')
          }, 5000)
        }),
      ])
      expect(outcome).toBe('dropped')
      await waitFor(() => readdirSync(folderOf(app, up.id)).length === 0, 'no temp file')
    })
  })
})
