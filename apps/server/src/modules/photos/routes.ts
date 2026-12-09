import type { GuestGuard } from '../demo/guard.ts'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import multipart from '@fastify/multipart'
import {
  maxPhotoBytes,
  maxPhotosPerEntry,
  photoSchema,
  photoSniffLength,
  photosResponseSchema,
  sniffPhoto,
  type Photo,
} from '@nightjar/shared/photos'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { entries, photos } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import type { Metrics } from '../../metrics.ts'
import { photoKey, photoThumbKey, type Storage } from '../../storage.ts'
import { photoFileName } from '../recordings/file-name.ts'
import { createPhotoProcessor, PhotoDecodeError } from './process.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const idSchema = z.uuid()
const cacheForever = 'private, max-age=31536000, immutable'

type PhotoRow = typeof photos.$inferSelect

const toPhoto = (row: Pick<PhotoRow, 'id' | 'entryId' | 'width' | 'height' | 'createdAt'>): Photo =>
  photoSchema.parse({
    id: row.id,
    entryId: row.entryId,
    width: row.width,
    height: row.height,
    createdAt: row.createdAt.toISOString(),
  })

/** Writes the upload to disk and remembers its size and first bytes, so the format is checked by content. */
async function writeUpload(source: Readable, path: string) {
  let head = Buffer.alloc(0)
  let size = 0
  const watcher = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      if (head.length < photoSniffLength) {
        head = Buffer.concat([head, chunk.subarray(0, photoSniffLength - head.length)])
      }
      done(null, chunk)
    },
  })
  await pipeline(source, watcher, createWriteStream(path))
  return { size, kind: sniffPhoto(head) }
}

interface Dependencies {
  database: Database
  storage: Storage
  metrics: Pick<Metrics, 'photoProcessing'>
  guestGuard?: GuestGuard | undefined
}

export function registerPhotoRoutes(
  app: App,
  { database, storage, metrics, guestGuard }: Dependencies,
) {
  const { db } = database

  void app.register(multipart, {
    limits: { fileSize: maxPhotoBytes, files: 1, fields: 8, fieldSize: 256 },
    throwFileSizeLimit: false,
  })

  const process = createPhotoProcessor({
    observe: (seconds) => {
      metrics.photoProcessing.observe(seconds)
    },
  })

  const uploadLimit = app.createRateLimit({
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.me?.id ?? request.ip,
  })

  const me = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  const idParam = (request: FastifyRequest, code: string) => {
    const parsed = idSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) throw new AppError(404, code)
    return parsed.data
  }

  const ownedEntry = async (userId: string, id: string) => {
    const [entry] = await db
      .select({ id: entries.id })
      .from(entries)
      .where(and(eq(entries.id, id), eq(entries.userId, userId)))
    if (!entry) throw new AppError(404, 'entry_not_found')
  }

  const findOwned = async (userId: string, id: string) => {
    const [row] = await db
      .select()
      .from(photos)
      .where(and(eq(photos.id, id), eq(photos.userId, userId)))
    if (!row) throw new AppError(404, 'photo_not_found')
    return row
  }

  const removeFiles = (userId: string, id: string) =>
    Promise.allSettled([
      storage.remove(photoKey(userId, id)),
      storage.remove(photoThumbKey(userId, id)),
    ])

  app.post('/api/v1/entries/:id/photos', async (request, reply) => {
    const user = me(request)
    const limit = await uploadLimit(request)
    if (!limit.isAllowed && limit.isExceeded) throw new AppError(429, 'too_many_attempts')
    const entryId = idParam(request, 'entry_not_found')
    await ownedEntry(user.id, entryId)
    await guestGuard?.check(user, 'photo')
    if (!request.isMultipart()) throw new AppError(400, 'invalid_request')

    const [early] = await db
      .select({ total: count() })
      .from(photos)
      .where(and(eq(photos.entryId, entryId), eq(photos.userId, user.id)))
    if ((early?.total ?? 0) >= maxPhotosPerEntry) throw new AppError(409, 'photo_limit')

    const upload = await storage.tempFile('upload')
    const image = await storage.tempFile('jpg')
    const thumb = await storage.tempFile('webp')
    const photoId = randomUUID()
    let stored = false
    try {
      let received: Awaited<ReturnType<typeof writeUpload>> | undefined
      let truncated = false
      let invalid = false
      try {
        for await (const part of request.parts({ limits: { fileSize: maxPhotoBytes } })) {
          if (part.type === 'field') {
            invalid = true
          } else if (received) {
            invalid = true
            part.file.resume()
          } else {
            received = await writeUpload(part.file, upload.path)
            truncated = part.file.truncated
          }
        }
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code === 'FST_FILES_LIMIT' || code === 'FST_FIELDS_LIMIT') {
          throw new AppError(400, 'invalid_request')
        }
        throw error
      }
      if (truncated) throw new AppError(413, 'photo_too_large')
      if (invalid || !received) throw new AppError(400, 'invalid_request')
      if (received.kind === 'heic') throw new AppError(415, 'heic_not_supported')
      if (received.kind === null) throw new AppError(415, 'unsupported_photo')

      const processed = await process(upload.path, image.path, thumb.path).catch(
        (error: unknown) => {
          if (error instanceof PhotoDecodeError) {
            throw error.tooManyPixels
              ? new AppError(413, 'photo_too_many_pixels')
              : new AppError(415, 'unsupported_photo')
          }
          throw error
        },
      )

      stored = true
      await storage.adopt(image.path, photoKey(user.id, photoId))
      await storage.adopt(thumb.path, photoThumbKey(user.id, photoId))
      const row = await db.transaction(async (tx) => {
        await guestGuard?.admit(tx, user, 'photo')
        const [entry] = await tx
          .select({ id: entries.id })
          .from(entries)
          .where(and(eq(entries.id, entryId), eq(entries.userId, user.id)))
          .for('update')
        if (!entry) throw new AppError(404, 'entry_not_found')
        const [existing] = await tx
          .select({ total: count() })
          .from(photos)
          .where(eq(photos.entryId, entryId))
        if ((existing?.total ?? 0) >= maxPhotosPerEntry) throw new AppError(409, 'photo_limit')
        const [saved] = await tx
          .insert(photos)
          .values({
            id: photoId,
            userId: user.id,
            entryId,
            width: processed.width,
            height: processed.height,
            sizeBytes: processed.sizeBytes,
            createdAt: sql`clock_timestamp()`,
          })
          .returning()
        if (!saved) throw new Error('photo was not saved')
        return saved
      })
      stored = false
      return await reply.code(201).send(toPhoto(row))
    } finally {
      await Promise.all([upload.remove(), image.remove(), thumb.remove()])
      if (stored) await removeFiles(user.id, photoId)
    }
  })

  app.get('/api/v1/entries/:id/photos', async (request) => {
    const user = me(request)
    const entryId = idParam(request, 'entry_not_found')
    await ownedEntry(user.id, entryId)
    const rows = await db
      .select()
      .from(photos)
      .where(and(eq(photos.entryId, entryId), eq(photos.userId, user.id)))
      .orderBy(asc(photos.createdAt), asc(photos.id))
    return photosResponseSchema.parse(rows.map(toPhoto))
  })

  const send = async (request: FastifyRequest, reply: FastifyReply, thumbnail: boolean) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request, 'photo_not_found'))
    const key = thumbnail ? photoThumbKey(user.id, row.id) : photoKey(user.id, row.id)
    const size = await storage.size(key)
    if (size === undefined) throw new AppError(404, 'photo_not_found')
    reply
      .header('content-type', thumbnail ? 'image/webp' : 'image/jpeg')
      .header('cache-control', cacheForever)
    if (!thumbnail && (request.query as { download?: unknown }).download === '1') {
      const { rows } = await db.execute<{ position: number }>(sql`
        SELECT count(*)::int AS position FROM photos AS p
        WHERE p.entry_id = ${row.entryId}
          AND (p.created_at, p.id) <= (SELECT created_at, id FROM photos WHERE id = ${row.id})
      `)
      reply.header(
        'content-disposition',
        `attachment; filename="${photoFileName(row.createdAt, user.timeZone, rows[0]?.position ?? 1)}"`,
      )
    }
    return reply.header('content-length', size).send(storage.read(key))
  }

  app.get('/api/v1/photos/:id', { config: { rateLimit: false } }, (request, reply) =>
    send(request, reply, false),
  )

  app.get('/api/v1/photos/:id/thumb', { config: { rateLimit: false } }, (request, reply) =>
    send(request, reply, true),
  )

  app.delete('/api/v1/photos/:id', async (request, reply) => {
    const user = me(request)
    const id = idParam(request, 'photo_not_found')
    const [deleted] = await db
      .delete(photos)
      .where(and(eq(photos.id, id), eq(photos.userId, user.id)))
      .returning({ id: photos.id })
    if (!deleted) throw new AppError(404, 'photo_not_found')
    await removeFiles(user.id, id)
    return reply.code(204).send()
  })
}
