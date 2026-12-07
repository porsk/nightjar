import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { and, eq, sql } from 'drizzle-orm'
import { Client, Pool } from 'pg'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, type Database } from '../src/database.ts'
import { entries, photos } from '../src/db/schema.ts'
import { createLogger } from '../src/logger.ts'
import { pageStatement } from '../src/modules/entries/timeline-query.ts'
import { photoSummaryStatement } from '../src/modules/photos/summary.ts'
import { photoKey, photoThumbKey } from '../src/storage.ts'
import { expectNoMarkersInLogs } from './support/log-capture.ts'
import {
  fileExists,
  gpsFixture,
  heicLike,
  insertEntry,
  jpeg,
  seedPhoto,
  seedRecordingFile,
  twoFileMultipart,
  uploadPhoto,
  type PhotoJson,
} from './support/photos.ts'
import { startPostgres } from './support/postgres.ts'
import { createVoiceHarness, resetInstanceSettings } from './support/voice-harness.ts'

const shippedMigrations = join(import.meta.dirname, '../migrations')

describe('018-photos: photos API against a real Postgres', () => {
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

  const newEntry = async (app: App, user = app.alice, payload: object = {}) =>
    (await app.call(user, 'POST', '/api/v1/entries', payload)).json<{ id: string }>().id

  const upload = (
    app: App,
    entryId: string,
    data: Buffer,
    options?: Parameters<typeof uploadPhoto>[4],
    user = app.alice,
  ) => uploadPhoto(app, user, entryId, data, options)

  const stored = (app: App, key: string) => sharp(join(app.dataDir, key))

  const mediaFiles = (app: App, user = app.alice) => {
    try {
      return readdirSync(join(app.dataDir, 'media', user.id, 'photos'))
    } catch {
      return []
    }
  }

  const tempFiles = (app: App) => {
    try {
      return readdirSync(join(app.dataDir, 'tmp'))
    } catch {
      return []
    }
  }

  const journalOf = async (app: App, user = app.alice) =>
    (await app.call(user, 'GET', '/api/v1/journals')).json<{ journals: { id: string }[] }>()
      .journals[0]?.id ?? ''

  describe('processing', () => {
    it('AC-1: a 4000 x 3000 JPEG is stored at 2560 x 1920 with a 480 x 360 WebP thumbnail, a small one is not enlarged', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const big = await upload(app, entryId, await jpeg(4000, 3000))
      expect(big.statusCode).toBe(201)
      const photo = big.json<PhotoJson>()
      expect(photo).toMatchObject({ entryId, width: 2560, height: 1920 })
      expect(new Date(photo.createdAt).getTime()).not.toBeNaN()
      const image = await stored(app, photoKey(app.alice.id, photo.id)).metadata()
      expect(image).toMatchObject({ format: 'jpeg', width: 2560, height: 1920 })
      const thumb = await stored(app, photoThumbKey(app.alice.id, photo.id)).metadata()
      expect(thumb).toMatchObject({ format: 'webp', width: 480, height: 360 })

      const small = (await upload(app, entryId, await jpeg(800, 600))).json<PhotoJson>()
      expect(small).toMatchObject({ width: 800, height: 600 })
      expect(await stored(app, photoKey(app.alice.id, small.id)).metadata()).toMatchObject({
        width: 800,
        height: 600,
      })
      expect(await stored(app, photoThumbKey(app.alice.id, small.id)).metadata()).toMatchObject({
        width: 480,
        height: 360,
      })
    })

    it('AC-2: EXIF, GPS, XMP and the orientation tag are gone, and the photo is stored upright', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const before = await sharp(gpsFixture).metadata()
      expect(before.orientation).toBe(6)
      expect(before.exif).toBeDefined()
      expect(before.xmp).toBeDefined()
      for (const secret of ['Exif', 'NightjarCam', 'Secret-9000', 'SecretPhotographer']) {
        expect(gpsFixture.includes(secret), `fixture holds ${secret}`).toBe(true)
      }

      const response = await upload(app, entryId, gpsFixture)
      expect(response.statusCode).toBe(201)
      const photo = response.json<PhotoJson>()
      expect(photo).toMatchObject({ width: 300, height: 400 })

      for (const key of [photoKey(app.alice.id, photo.id), photoThumbKey(app.alice.id, photo.id)]) {
        const bytes = readFileSync(join(app.dataDir, key))
        const meta = await sharp(bytes).metadata()
        expect(meta.exif, key).toBeUndefined()
        expect(meta.xmp, key).toBeUndefined()
        expect(meta.orientation, key).toBeUndefined()
        for (const secret of ['Exif', 'NightjarCam', 'Secret-9000', 'SecretPhotographer', 'GPS']) {
          expect(bytes.includes(secret), `${key} holds ${secret}`).toBe(false)
        }
      }
      const { data, info } = await stored(app, photoKey(app.alice.id, photo.id))
        .raw()
        .toBuffer({ resolveWithObject: true })
      expect(info.height).toBeGreaterThan(info.width)
      const pixel = (x: number, y: number) => {
        const at = (y * info.width + x) * info.channels
        return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0]
      }
      const [red, green] = pixel(10, 10)
      expect(red).toBeGreaterThan(200)
      expect(green).toBeLessThan(80)
      const [farRed] = pixel(info.width - 10, info.height - 10)
      expect(farRed).toBeLessThan(100)
    })

    it('AC-3: a PNG named .jpg, a JPEG named .png and a WebP are all stored as JPEG; transparency turns white; an animated WebP keeps its first frame', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const clear = await sharp({
        create: { width: 100, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
      })
        .png()
        .toBuffer()
      const frames = Buffer.concat([
        await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ff0000' } })
          .raw()
          .toBuffer(),
        await sharp({ create: { width: 40, height: 40, channels: 3, background: '#0000ff' } })
          .raw()
          .toBuffer(),
      ])
      const animated = await sharp(frames, {
        raw: { width: 40, height: 80, channels: 3, pageHeight: 40 },
      })
        .webp()
        .toBuffer()
      expect((await sharp(animated).metadata()).pages).toBe(2)

      const cases: [Buffer, string][] = [
        [clear, 'photo.jpg'],
        [await jpeg(60, 60), 'photo.png'],
        [
          await sharp(await jpeg(60, 60))
            .webp()
            .toBuffer(),
          'photo.webp',
        ],
        [animated, 'photo.webp'],
      ]
      const ids: string[] = []
      for (const [data, fileName] of cases) {
        const response = await upload(app, entryId, data, {
          fileName,
          contentType: 'application/octet-stream',
        })
        expect(response.statusCode, fileName).toBe(201)
        ids.push(response.json<PhotoJson>().id)
      }
      for (const id of ids) {
        expect((await stored(app, photoKey(app.alice.id, id)).metadata()).format).toBe('jpeg')
      }
      const transparent = await stored(app, photoKey(app.alice.id, ids[0] ?? ''))
        .raw()
        .toBuffer()
      expect([...transparent.subarray(0, 3)].every((value) => value > 250)).toBe(true)
      const first = await stored(app, photoKey(app.alice.id, ids[3] ?? ''))
        .raw()
        .toBuffer()
      expect(first[0]).toBeGreaterThan(200)
      expect(first[2]).toBeLessThan(80)
    })

    it('AC-4: a PDF, a GIF, an AVIF and a broken JPEG answer 415 unsupported_photo, HEIC and HEIF answer heic_not_supported, and nothing is left behind', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const unsupported: Buffer[] = [
        Buffer.from('%PDF-1.4 fake document'.padEnd(200, ' ')),
        Buffer.from('GIF89a'.padEnd(200, '\0')),
        Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypavif'), Buffer.alloc(200)]),
        Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]),
      ]
      for (const data of unsupported) {
        const response = await upload(app, entryId, data, { fileName: 'photo.jpg' })
        expect(response.statusCode).toBe(415)
        expect(response.json<{ error: { code: string } }>().error.code).toBe('unsupported_photo')
      }
      for (const brand of ['heic', 'mif1']) {
        const response = await upload(app, entryId, heicLike(brand), { fileName: 'IMG_1.jpg' })
        expect(response.statusCode).toBe(415)
        expect(response.json<{ error: { code: string } }>().error.code).toBe('heic_not_supported')
      }
      expect(await database.db.select().from(photos)).toEqual([])
      expect(mediaFiles(app)).toEqual([])
      expect(tempFiles(app)).toEqual([])
    })

    it('AC-4: a request that is not multipart, has no file, or has two files answers 400 invalid_request', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const plain = await app.call(app.alice, 'POST', `/api/v1/entries/${entryId}/photos`, {})
      expect(plain.statusCode).toBe(400)
      const noFile = await uploadPhoto(app, app.alice, entryId, Buffer.alloc(0), {}, [
        { field: 'note', value: 'x' },
      ])
      expect(noFile.statusCode).toBe(400)
      const { payload, headers } = twoFileMultipart(await jpeg(20, 20), await jpeg(20, 20))
      const two = await app.app.inject({
        method: 'POST',
        url: `/api/v1/entries/${entryId}/photos`,
        headers: { cookie: app.alice.cookie, ...headers },
        payload,
      })
      expect(two.statusCode).toBe(400)
      expect(two.json<{ error: { code: string } }>().error.code).toBe('invalid_request')
      expect((await database.db.select().from(photos)).length).toBe(0)
      expect(mediaFiles(app)).toEqual([])
    })

    it('AC-5: 25 MB + 1 byte answers 413 photo_too_large and an image over 100 megapixels answers 413 photo_too_many_pixels', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const huge = Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff]),
        Buffer.alloc(25 * 1024 * 1024 - 2),
      ])
      expect(huge.length).toBe(25 * 1024 * 1024 + 1)
      const tooLarge = await upload(app, entryId, huge)
      expect(tooLarge.statusCode).toBe(413)
      expect(tooLarge.json<{ error: { code: string } }>().error.code).toBe('photo_too_large')

      const wide = await sharp({
        create: { width: 10_001, height: 10_000, channels: 3, background: '#ffffff' },
      })
        .png({ compressionLevel: 9 })
        .toBuffer()
      expect(wide.length).toBeLessThan(25 * 1024 * 1024)
      const pixels = await upload(app, entryId, wide)
      expect(pixels.statusCode).toBe(413)
      expect(pixels.json<{ error: { code: string } }>().error.code).toBe('photo_too_many_pixels')
      expect(await database.db.select().from(photos)).toEqual([])
      expect(mediaFiles(app)).toEqual([])
      expect(tempFiles(app)).toEqual([])
    }, 120_000)
  })

  describe('limits and order', () => {
    it('AC-6: the 21st photo answers 409 photo_limit, and two uploads at once on 19 photos make exactly 20', async () => {
      const app = await launch()
      const full = await newEntry(app)
      for (let index = 0; index < 20; index++) {
        await seedPhoto(database, app.dataDir, app.alice.id, full, { files: false })
      }
      const refused = await upload(app, full, await jpeg(50, 50))
      expect(refused.statusCode).toBe(409)
      expect(refused.json<{ error: { code: string } }>().error.code).toBe('photo_limit')
      expect(mediaFiles(app)).toEqual([])

      const racing = await newEntry(app)
      for (let index = 0; index < 19; index++) {
        await seedPhoto(database, app.dataDir, app.alice.id, racing, { files: false })
      }
      const data = await jpeg(50, 50)
      const [first, second] = await Promise.all([
        upload(app, racing, data),
        upload(app, racing, data),
      ])
      expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409])
      const count = await database.db.$count(photos, eq(photos.entryId, racing))
      expect(count).toBe(20)
      expect(mediaFiles(app)).toHaveLength(2)
    })

    it('AC-7: photos list in the order they were added, and an entry with no text and two photos is valid on the timeline', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const ids: string[] = []
      for (const color of ['#ff0000', '#00ff00', '#0000ff']) {
        ids.push((await upload(app, entryId, await jpeg(60, 40, color))).json<PhotoJson>().id)
      }
      const list = (await app.call(app.alice, 'GET', `/api/v1/entries/${entryId}/photos`)).json<
        PhotoJson[]
      >()
      expect(list.map((photo) => photo.id)).toEqual(ids)
      expect(list[0]).toMatchObject({ entryId, width: 60, height: 40 })

      const timeline = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
        items: { id: string; excerpt: string | null; hasRecordings: boolean; photoCount: number }[]
      }>()
      expect(timeline.items.find((item) => item.id === entryId)).toMatchObject({
        excerpt: null,
        hasRecordings: false,
        photoCount: 3,
      })
    })
  })

  describe('serving and access', () => {
    it('AC-8: the photo and thumbnail have their content types and cache headers, and download names the photo by upload time and place', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const first = (await upload(app, entryId, await jpeg(300, 200))).json<PhotoJson>()
      const second = (await upload(app, entryId, await jpeg(300, 200))).json<PhotoJson>()
      await database.db
        .update(photos)
        .set({ createdAt: new Date('2026-11-21T18:00:00Z') })
        .where(eq(photos.id, first.id))
      await database.db
        .update(photos)
        .set({ createdAt: new Date('2026-11-21T18:32:00Z') })
        .where(eq(photos.id, second.id))

      const image = await app.call(app.alice, 'GET', `/api/v1/photos/${second.id}`)
      expect(image.statusCode).toBe(200)
      expect(image.headers['content-type']).toBe('image/jpeg')
      expect(image.headers['cache-control']).toBe('private, max-age=31536000, immutable')
      expect(image.headers['content-disposition']).toBeUndefined()
      expect((await sharp(image.rawPayload).metadata()).format).toBe('jpeg')
      const thumb = await app.call(app.alice, 'GET', `/api/v1/photos/${second.id}/thumb`)
      expect(thumb.headers['content-type']).toBe('image/webp')
      expect(thumb.headers['cache-control']).toBe('private, max-age=31536000, immutable')
      const download = await app.call(app.alice, 'GET', `/api/v1/photos/${second.id}?download=1`)
      expect(download.headers['content-disposition']).toBe(
        'attachment; filename="nightjar-2026-11-21-1932-2.jpg"',
      )
      const firstDownload = await app.call(
        app.alice,
        'GET',
        `/api/v1/photos/${first.id}?download=1`,
      )
      expect(firstDownload.headers['content-disposition']).toBe(
        'attachment; filename="nightjar-2026-11-21-1900-1.jpg"',
      )
    })

    it('AC-8: a photo whose file is gone answers 404 photo_not_found', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const id = await seedPhoto(database, app.dataDir, app.alice.id, entryId, { files: false })
      const response = await app.call(app.alice, 'GET', `/api/v1/photos/${id}`)
      expect(response.statusCode).toBe(404)
      expect(response.json<{ error: { code: string } }>().error.code).toBe('photo_not_found')
    })

    it('AC-9: no session answers 401, another user (admins too) gets 404 and nothing changes, a bad id answers 404', async () => {
      const app = await launch()
      const bobEntry = await newEntry(app, app.bob)
      const bobPhoto = (
        await upload(app, bobEntry, await jpeg(40, 40), undefined, app.bob)
      ).json<PhotoJson>()

      const noSession = [
        await app.call(null, 'GET', `/api/v1/entries/${bobEntry}/photos`),
        await app.call(null, 'GET', `/api/v1/photos/${bobPhoto.id}`),
        await app.call(null, 'GET', `/api/v1/photos/${bobPhoto.id}/thumb`),
        await app.call(null, 'DELETE', `/api/v1/photos/${bobPhoto.id}`),
        await uploadPhoto(app, { cookie: '' }, bobEntry, await jpeg(40, 40)),
      ]
      for (const response of noSession) expect(response.statusCode).toBe(401)

      // alice is an admin and still may not see bob's photos
      for (const path of [
        `/api/v1/photos/${bobPhoto.id}`,
        `/api/v1/photos/${bobPhoto.id}?download=1`,
        `/api/v1/photos/${bobPhoto.id}/thumb`,
      ]) {
        const response = await app.call(app.alice, 'GET', path)
        expect(response.statusCode, path).toBe(404)
        expect(response.json<{ error: { code: string } }>().error.code).toBe('photo_not_found')
      }
      const deleted = await app.call(app.alice, 'DELETE', `/api/v1/photos/${bobPhoto.id}`)
      expect(deleted.statusCode).toBe(404)
      expect(await database.db.$count(photos)).toBe(1)
      expect(mediaFiles(app, app.bob)).toHaveLength(2)

      const uploaded = await upload(app, bobEntry, await jpeg(40, 40))
      expect(uploaded.statusCode).toBe(404)
      expect(uploaded.json<{ error: { code: string } }>().error.code).toBe('entry_not_found')
      const listed = await app.call(app.alice, 'GET', `/api/v1/entries/${bobEntry}/photos`)
      expect(listed.statusCode).toBe(404)
      expect(listed.json<{ error: { code: string } }>().error.code).toBe('entry_not_found')

      for (const path of ['/api/v1/photos/not-a-uuid', '/api/v1/photos/not-a-uuid/thumb']) {
        expect((await app.call(app.alice, 'GET', path)).statusCode).toBe(404)
      }
      expect((await app.call(app.alice, 'DELETE', '/api/v1/photos/not-a-uuid')).statusCode).toBe(
        404,
      )
      expect((await app.call(app.alice, 'GET', '/api/v1/entries/nope/photos')).statusCode).toBe(404)
      expect((await upload(app, 'nope', await jpeg(40, 40))).statusCode).toBe(404)
    })

    it('AC-10: the 31st upload within a minute answers 429 for that user only, and 400 thumbnail requests all answer 200', async () => {
      const app = await launch()
      const entries = [await newEntry(app), await newEntry(app)]
      const tiny = await jpeg(16, 16)
      let last = 0
      for (let index = 0; index < 31; index++) {
        const response = await upload(app, entries[index % 2] ?? '', tiny)
        last = response.statusCode
        if (index < 30) expect(response.statusCode).toBe(201)
      }
      expect(last).toBe(429)
      expect(
        (await upload(app, await newEntry(app, app.bob), tiny, undefined, app.bob)).statusCode,
      ).toBe(201)

      const [row] = await database.db.select({ id: photos.id }).from(photos).limit(1)
      for (let index = 0; index < 400; index++) {
        const response = await app.call(app.alice, 'GET', `/api/v1/photos/${row?.id ?? ''}/thumb`)
        expect(response.statusCode).toBe(200)
      }
    }, 120_000)
  })

  describe('delete and cascade', () => {
    it('AC-11: deleting one photo removes its row and both files and keeps the order of the rest', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const [a, b, c] = [
        (await upload(app, entryId, await jpeg(30, 30))).json<PhotoJson>(),
        (await upload(app, entryId, await jpeg(31, 30))).json<PhotoJson>(),
        (await upload(app, entryId, await jpeg(32, 30))).json<PhotoJson>(),
      ] as [PhotoJson, PhotoJson, PhotoJson]
      expect((await app.call(app.alice, 'DELETE', `/api/v1/photos/${b.id}`)).statusCode).toBe(204)
      expect(fileExists(app.dataDir, photoKey(app.alice.id, b.id))).toBe(false)
      expect(fileExists(app.dataDir, photoThumbKey(app.alice.id, b.id))).toBe(false)
      expect(fileExists(app.dataDir, photoKey(app.alice.id, a.id))).toBe(true)
      const list = (await app.call(app.alice, 'GET', `/api/v1/entries/${entryId}/photos`)).json<
        PhotoJson[]
      >()
      expect(list.map((photo) => photo.id)).toEqual([a.id, c.id])
      expect((await app.call(app.alice, 'DELETE', `/api/v1/photos/${b.id}`)).statusCode).toBe(404)
    })

    const withMedia = async (app: App, user = app.alice, journalId?: string) => {
      const journal = journalId ?? (await journalOf(app, user))
      const entryId = await insertEntry(database, user.id, journal)
      const recordingsMade = [
        await seedRecordingFile(database, app.dataDir, user.id, entryId),
        await seedRecordingFile(database, app.dataDir, user.id, entryId),
      ]
      const photosMade = [
        await seedPhoto(database, app.dataDir, user.id, entryId),
        await seedPhoto(database, app.dataDir, user.id, entryId),
        await seedPhoto(database, app.dataDir, user.id, entryId),
      ]
      const keys = [
        ...recordingsMade.map((recording) => recording.key),
        ...photosMade.flatMap((id) => [photoKey(user.id, id), photoThumbKey(user.id, id)]),
      ]
      return { entryId, keys }
    }

    it('AC-12: deleting an entry removes its rows and all 2 + 6 files, after the delete is committed', async () => {
      const app = await launch()
      const { entryId, keys } = await withMedia(app)
      expect(keys).toHaveLength(8)
      const stateAtRemoval: boolean[] = []
      const remove = app.storage.remove.bind(app.storage)
      vi.spyOn(app.storage, 'remove').mockImplementation(async (key) => {
        const rows = await database.db
          .select({ id: entries.id })
          .from(entries)
          .where(eq(entries.id, entryId))
        stateAtRemoval.push(rows.length === 0)
        await remove(key)
      })
      expect((await app.call(app.alice, 'DELETE', `/api/v1/entries/${entryId}`)).statusCode).toBe(
        204,
      )
      expect(stateAtRemoval).toHaveLength(8)
      expect(stateAtRemoval.every(Boolean)).toBe(true)
      for (const key of keys) expect(fileExists(app.dataDir, key), key).toBe(false)
      expect(await database.db.$count(photos)).toBe(0)
    })

    it('AC-12: a journal deleted with mode delete loses its photo files, mode move keeps photos and files', async () => {
      const app = await launch()
      const create = async (name: string) =>
        (await app.call(app.alice, 'POST', '/api/v1/journals', { name })).json<{ id: string }>().id
      const doomed = await create('Doomed')
      const moved = await create('Moved')
      const target = await journalOf(app)
      const removed = await withMedia(app, app.alice, doomed)
      const kept = await withMedia(app, app.alice, moved)

      const del = await app.call(app.alice, 'DELETE', `/api/v1/journals/${doomed}`, {
        mode: 'delete',
        confirmName: 'doomed',
      })
      expect(del.statusCode).toBe(204)
      for (const key of removed.keys) expect(fileExists(app.dataDir, key), key).toBe(false)

      const move = await app.call(app.alice, 'DELETE', `/api/v1/journals/${moved}`, {
        mode: 'move',
        targetJournalId: target,
      })
      expect(move.statusCode).toBe(204)
      for (const key of kept.keys) expect(fileExists(app.dataDir, key), key).toBe(true)
      expect(await database.db.$count(photos, eq(photos.entryId, kept.entryId))).toBe(3)
    })

    it('AC-12: deleting a user as an admin removes media/<user>/photos', async () => {
      const app = await launch()
      const bobEntry = await newEntry(app, app.bob)
      await upload(app, bobEntry, await jpeg(30, 30), undefined, app.bob)
      expect(mediaFiles(app, app.bob)).toHaveLength(2)
      const response = await app.call(app.alice, 'DELETE', `/api/v1/admin/users/${app.bob.id}`, {
        confirmUsername: 'bob',
      })
      expect(response.statusCode).toBe(204)
      expect(mediaFiles(app, app.bob)).toEqual([])
      expect(await database.db.$count(photos)).toBe(0)
    })
  })

  describe('lists, filter and journals', () => {
    it('AC-13: timeline items and search results carry photoCount and the first photo added', async () => {
      const app = await launch()
      const none = await newEntry(app, app.alice, { bodyMd: 'zebra none' })
      const one = await newEntry(app, app.alice, { bodyMd: 'zebra one' })
      const five = await newEntry(app, app.alice, { bodyMd: 'zebra five' })
      const oneId = await seedPhoto(database, app.dataDir, app.alice.id, one, { files: false })
      const fiveIds: string[] = []
      for (let index = 0; index < 5; index++) {
        fiveIds.push(
          await seedPhoto(database, app.dataDir, app.alice.id, five, {
            files: false,
            createdAt: new Date(Date.UTC(2026, 10, 21, 10, index)),
          }),
        )
      }
      const summary = async () => {
        const timeline = (await app.call(app.alice, 'GET', '/api/v1/entries')).json<{
          items: { id: string; photoCount: number; firstPhotoId: string | null }[]
        }>()
        const search = (await app.call(app.alice, 'POST', '/api/v1/search', { q: 'zebra' })).json<{
          results: { entryId: string; photoCount: number; firstPhotoId: string | null }[]
        }>()
        const pick = (id: string) => ({
          timeline: timeline.items.find((item) => item.id === id),
          search: search.results.find((item) => item.entryId === id),
        })
        return { none: pick(none), one: pick(one), five: pick(five) }
      }
      let result = await summary()
      for (const where of ['timeline', 'search'] as const) {
        expect(result.none[where]).toMatchObject({ photoCount: 0, firstPhotoId: null })
        expect(result.one[where]).toMatchObject({ photoCount: 1, firstPhotoId: oneId })
        expect(result.five[where]).toMatchObject({ photoCount: 5, firstPhotoId: fiveIds[0] })
      }
      await app.call(app.alice, 'DELETE', `/api/v1/photos/${fiveIds[0] ?? ''}`)
      result = await summary()
      expect(result.five.timeline).toMatchObject({ photoCount: 4, firstPhotoId: fiveIds[1] })
      expect(result.five.search).toMatchObject({ photoCount: 4, firstPhotoId: fiveIds[1] })
    })

    it('AC-14: photo=1 keeps only entries with photos, combines with audio and a journal, works in search, rejects bad values and ignores other users', async () => {
      const app = await launch()
      const journal = await journalOf(app)
      const other = (
        await app.call(app.alice, 'POST', '/api/v1/journals', { name: 'Other' })
      ).json<{ id: string }>().id
      const plain = await newEntry(app, app.alice, { bodyMd: 'kiwi plain' })
      const withPhoto = await newEntry(app, app.alice, { bodyMd: 'kiwi photo' })
      const withBoth = await newEntry(app, app.alice, { bodyMd: 'kiwi both' })
      const inOther = await newEntry(app, app.alice, { bodyMd: 'kiwi other', journalId: other })
      await seedPhoto(database, app.dataDir, app.alice.id, withPhoto, { files: false })
      await seedPhoto(database, app.dataDir, app.alice.id, withBoth, { files: false })
      await seedPhoto(database, app.dataDir, app.alice.id, inOther, { files: false })
      await seedRecordingFile(database, app.dataDir, app.alice.id, withBoth)
      const bobEntry = await newEntry(app, app.bob, { bodyMd: 'kiwi bob' })
      await seedPhoto(database, app.dataDir, app.bob.id, bobEntry, { files: false })

      const ids = async (query: string) => {
        const page = (await app.call(app.alice, 'GET', `/api/v1/entries?${query}`)).json<{
          items: { id: string }[]
          total: number | null
        }>()
        return { ids: page.items.map((item) => item.id).sort(), total: page.total }
      }
      expect(await ids('photo=1')).toEqual({
        ids: [withPhoto, withBoth, inOther].sort(),
        total: 3,
      })
      expect(await ids('photo=1&audio=1')).toEqual({ ids: [withBoth], total: 1 })
      expect(await ids(`photo=1&journal=${journal}`)).toEqual({
        ids: [withPhoto, withBoth].sort(),
        total: 2,
      })
      expect((await ids('')).total).toBeNull()
      expect((await ids('')).ids).toContain(plain)

      const searched = (
        await app.call(app.alice, 'POST', '/api/v1/search', { q: 'kiwi', photo: true })
      ).json<{ total: number; results: { entryId: string }[] }>()
      expect(searched.total).toBe(3)
      expect(searched.results.map((result) => result.entryId).sort()).toEqual(
        [withPhoto, withBoth, inOther].sort(),
      )

      for (const bad of ['photo=0', 'photo=yes', 'photo=true']) {
        const response = await app.call(app.alice, 'GET', `/api/v1/entries?${bad}`)
        expect(response.statusCode, bad).toBe(400)
        expect(response.json<{ error: { code: string } }>().error.code).toBe('invalid_request')
      }
      for (const photo of [false, 1, 'yes']) {
        const response = await app.call(app.alice, 'POST', '/api/v1/search', { q: 'kiwi', photo })
        expect(response.statusCode).toBe(400)
      }
    })

    it('AC-15: journals report their photo count', async () => {
      const app = await launch()
      const journal = await journalOf(app)
      const entry = await newEntry(app)
      for (let index = 0; index < 4; index++) {
        await seedPhoto(database, app.dataDir, app.alice.id, entry, { files: false })
      }
      const list = (await app.call(app.alice, 'GET', '/api/v1/journals')).json<{
        journals: { id: string; photoCount: number }[]
      }>()
      expect(list.journals.find((item) => item.id === journal)?.photoCount).toBe(4)
    })

    it('AC-16: a timeline page makes one photo query and the plans use photos_entry_idx without scanning photos', async () => {
      const app = await launch()
      const journal = await journalOf(app)
      const bobJournal = await journalOf(app, app.bob)
      await database.db.execute(sql`alter table entries disable trigger entries_search_text`)
      try {
        await database.db.execute(sql`
          insert into entries (user_id, journal_id, entry_date, body_md, created_at)
          select ${app.alice.id}::uuid, ${journal}::uuid, date '2026-01-01' + i, 'e',
                 now() - (i * interval '1 minute')
          from generate_series(1, 30) as i`)
        await database.db.execute(sql`
          insert into entries (user_id, journal_id, entry_date, body_md, created_at)
          select ${app.bob.id}::uuid, ${bobJournal}::uuid, date '2026-01-01' + (i % 300), 'e',
                 now() - (i * interval '1 minute')
          from generate_series(1, 1000) as i`)
        // many older photos of the same user, so the plan has to stay with the page and not the user
        await database.db.execute(sql`
          insert into entries (user_id, journal_id, entry_date, body_md, created_at)
          select ${app.alice.id}::uuid, ${journal}::uuid, date '2020-01-01' + i, 'old',
                 now() - interval '1 year' - (i * interval '1 minute')
          from generate_series(1, 1000) as i`)
      } finally {
        await database.db.execute(sql`alter table entries enable trigger entries_search_text`)
      }
      await database.db.execute(sql`
        insert into photos (user_id, entry_id, width, height, size_bytes)
        select user_id, id, 10, 10, 1 from entries, generate_series(1, 20)
        where user_id = ${app.alice.id}::uuid`)
      await database.db.execute(sql`
        insert into photos (user_id, entry_id, width, height, size_bytes)
        select user_id, id, 10, 10, 1 from entries, generate_series(1, 20)
        where user_id = ${app.bob.id}::uuid`)
      await database.db.execute(sql`analyze photos`)
      await database.db.execute(sql`analyze entries`)

      const summaryQueries = async (query: string) => {
        const spy = vi.spyOn(Pool.prototype, 'query')
        const response = await app.call(app.alice, 'GET', `/api/v1/entries?${query}`)
        expect(response.statusCode).toBe(200)
        const texts = spy.mock.calls.map((call) => {
          const first = call[0] as string | { text: string }
          return typeof first === 'string' ? first : first.text
        })
        spy.mockRestore()
        // pg-boss polls its queues with `array_agg` too, so only queries that touch photos count
        return texts.filter((text) => text.includes('array_agg') && text.includes('photos')).length
      }
      expect(await summaryQueries('limit=30')).toBe(1)
      expect(await summaryQueries('limit=30&photo=1')).toBe(1)

      const client = new Client({ connectionString: postgres.getConnectionUri() })
      await client.connect()
      try {
        const plan = async (name: string, statement: { sql: string; params: unknown[] }) => {
          const { rows } = await client.query<{ 'QUERY PLAN': unknown[] }>(
            `explain (format json) ${statement.sql}`,
            statement.params,
          )
          const nodes: Record<string, unknown>[] = []
          const walk = (node: Record<string, unknown>) => {
            nodes.push(node)
            for (const child of (node['Plans'] as Record<string, unknown>[] | undefined) ?? [])
              walk(child)
          }
          walk((rows[0]?.['QUERY PLAN'][0] as { Plan: Record<string, unknown> }).Plan)
          const sequential = nodes.filter(
            (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'photos',
          )
          expect(sequential, `${name}: ${JSON.stringify(nodes)}`).toEqual([])
          expect(
            nodes.some((node) => node['Index Name'] === 'photos_entry_idx'),
            `${name}: ${JSON.stringify(nodes)}`,
          ).toBe(true)
        }
        const pageIds = (
          await database.db
            .select({ id: entries.id })
            .from(entries)
            .where(and(eq(entries.userId, app.alice.id), eq(entries.bodyMd, 'e')))
        ).map((row) => row.id)
        await plan('summary', photoSummaryStatement(database, app.alice.id, pageIds).toSQL())
        await plan(
          'filter',
          pageStatement(database, app.alice.id, {
            before: undefined,
            date: undefined,
            limit: 30,
            filters: { photo: true },
          }).toSQL(),
        )
      } finally {
        await client.end()
      }
    })
  })

  describe('privacy and observability', () => {
    it('AC-17: file names never reach the logs, and the processing histogram counts the successful upload', async () => {
      const app = await launch()
      const entryId = await newEntry(app)
      const name = 'IMG_secret-name.jpg'
      const good = await uploadPhoto(app, app.alice, entryId, await jpeg(40, 40), {
        field: name,
        fileName: name,
      })
      expect(good.statusCode).toBe(201)
      const bad = await uploadPhoto(app, app.alice, entryId, Buffer.from('%PDF-1.4'.padEnd(100)), {
        field: name,
        fileName: name,
        contentType: 'application/pdf',
      })
      expect(bad.statusCode).toBe(415)
      expectNoMarkersInLogs(app.capture, ['secret-name'])
      const metrics = await app.metrics.registry.metrics()
      expect(metrics).toMatch(/nightjar_photo_processing_seconds_count 1\b/)
    })
  })
})
