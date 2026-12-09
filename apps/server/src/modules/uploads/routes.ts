import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { todayIn } from '@nightjar/shared'
import {
  createUploadSchema,
  maxRecordingMs,
  maxUploadBytes as defaultMaxUploadBytes,
  uploadExpiryMs,
  uploadPartBytes as defaultPartBytes,
  uploadPartCount,
  uploadPartRange,
  uploadSchema,
  type Upload,
} from '@nightjar/shared/recordings'
import { and, eq, ne } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { UnreadableAudioError, measureDurationMs } from '../../audio/ffmpeg.ts'
import { ffmpegFormatFor, sniffAudio, sniffLength } from '../../audio/sniff.ts'
import type { Database } from '../../database.ts'
import { entries, recordings, transcripts, uploads } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Events } from '../../events.ts'
import type { UploadExpireJob, UploadExpireJobData } from '../../jobs.ts'
import type { Logger } from '../../logger.ts'
import { uploadFolderKey, uploadPartKey, type Storage } from '../../storage.ts'
import { ownedJournal } from '../journals/owned.ts'
import type { Metrics } from '../../metrics.ts'
import type { Remux } from '../recordings/remux.ts'
import type { GuestGuard } from '../demo/guard.ts'
import { saveRecording } from '../recordings/save.ts'
import { toRecording } from '../recordings/to-recording.ts'
import type { TranscriptionService } from '../transcription/service.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>
type UploadRow = typeof uploads.$inferSelect

const idSchema = z.uuid()

/** The status a stored failure is answered with when complete is asked again. */
const failureStatus: Record<string, number> = {
  unsupported_audio: 415,
  recording_too_long: 413,
  demo_recording_limit: 403,
  entry_not_found: 404,
  journal_not_found: 404,
}

const partNames = /^\d+$/

interface Dependencies {
  database: Database
  storage: Storage
  events: Events
  transcription: Pick<TranscriptionService, 'initialStatus' | 'schedule'>
  now: () => Date
  metrics: Pick<Metrics, 'audioRemux'>
  remux: Remux
  maxUploadBytes?: number | undefined
  partBytes?: number | undefined
  /** A part whose sender goes quiet for this long is dropped. */
  partIdleTimeoutMs?: number | undefined
  /** Parts per minute from one address, whoever sends them. */
  partsPerAddress?: number | undefined
  queueUploadExpire?: ((data: UploadExpireJobData, startAfter: Date) => Promise<void>) | undefined
  guestGuard?: GuestGuard | undefined
}

/** Puts uploads that a stopped server left in `joining` back to `receiving`. Their parts are still there. */
export async function resetJoiningUploads(database: Database) {
  await database.db
    .update(uploads)
    .set({ status: 'receiving' })
    .where(eq(uploads.status, 'joining'))
}

/** Deletes an unfinished upload and its parts. A row that is `joining` is left, and the job tries again later. */
export function createUploadExpireHandler({
  database,
  storage,
}: {
  database: Database
  storage: Pick<Storage, 'removeFolder'>
}) {
  return async (job: Pick<UploadExpireJob, 'data'>) => {
    const { userId, uploadId } = job.data
    const [row] = await database.db.select().from(uploads).where(eq(uploads.id, uploadId))
    if (row?.status === 'joining') throw new Error('upload is still being joined')
    if (row) {
      const [deleted] = await database.db
        .delete(uploads)
        .where(and(eq(uploads.id, uploadId), ne(uploads.status, 'joining')))
        .returning({ id: uploads.id })
      // the row started joining between the read and the delete: leave its parts alone
      if (!deleted) throw new Error('upload is still being joined')
    }
    await storage.removeFolder(uploadFolderKey(userId, uploadId))
  }
}

/** Writes a part to disk, remembering how long it is and its first bytes. */
async function writePart(source: Readable, path: string, expected: number) {
  let head = Buffer.alloc(0)
  let size = 0
  const watcher = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      if (size > expected) {
        done(new AppError(400, 'part_size_mismatch'))
        return
      }
      if (head.length < sniffLength) {
        head = Buffer.concat([head, chunk.subarray(0, sniffLength - head.length)])
      }
      done(null, chunk)
    },
  })
  await pipeline(source, watcher, createWriteStream(path))
  return { size, head }
}

async function readHead(path: string) {
  const chunks: Buffer[] = []
  for await (const chunk of createReadStream(path, { start: 0, end: sniffLength - 1 })) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

/** The upload routes live in their own scope, so only they accept `application/octet-stream`. */
export function registerUploadRoutes(app: App, dependencies: Dependencies) {
  void app.register((scope, _options, done) => {
    addUploadRoutes(scope as unknown as App, dependencies)
    done()
  })
}

function addUploadRoutes(
  app: App,
  {
    database,
    storage,
    events,
    transcription,
    now,
    metrics,
    remux,
    maxUploadBytes,
    partBytes,
    partIdleTimeoutMs,
    partsPerAddress,
    queueUploadExpire,
    guestGuard,
  }: Dependencies,
) {
  const { db } = database
  const maxBytes = maxUploadBytes ?? defaultMaxUploadBytes
  const partSizeNow = partBytes ?? defaultPartBytes

  // a part is handed over as the raw stream, so nothing is buffered and the body limit does not apply
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    done(null, payload)
  })

  const createLimit = app.createRateLimit({
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.me?.id ?? request.ip,
  })
  // generous: people behind one address share it, and each user also has the lower limit below
  const partAddressLimit = app.createRateLimit({
    max: partsPerAddress ?? 600,
    timeWindow: '1 minute',
  })
  const partLimit = app.createRateLimit({
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.me?.id ?? request.ip,
  })

  const limited = async (
    limit: typeof createLimit,
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const result = await limit(request)
    if (!result.isAllowed && result.isExceeded) {
      reply.header('retry-after', result.ttlInSeconds)
      throw new AppError(429, 'too_many_attempts')
    }
  }

  const me = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  const idParam = (request: FastifyRequest) => {
    const parsed = idSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) throw new AppError(404, 'upload_not_found')
    return parsed.data
  }

  const findOwned = async (userId: string, id: string) => {
    const [row] = await db
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, id), eq(uploads.userId, userId)))
    if (!row) throw new AppError(404, 'upload_not_found')
    return row
  }

  const receivedParts = async (row: UploadRow) =>
    (await storage.files(uploadFolderKey(row.userId, row.id)))
      .filter((name) => partNames.test(name))
      .map(Number)
      .sort((a, b) => a - b)

  const toUpload = async (row: UploadRow): Promise<Upload> => {
    let entryId: string | null = null
    if (row.recordingId) {
      const [found] = await db
        .select({ entryId: recordings.entryId })
        .from(recordings)
        .where(eq(recordings.id, row.recordingId))
      entryId = found?.entryId ?? null
    }
    return uploadSchema.parse({
      id: row.id,
      size: row.sizeBytes,
      partSize: row.partSize,
      partCount: uploadPartCount(row.sizeBytes, row.partSize),
      received:
        row.status === 'receiving' || row.status === 'joining' ? await receivedParts(row) : [],
      status: row.status,
      recordingId: row.recordingId,
      entryId,
      error: row.error,
      expiresAt: new Date(row.createdAt.getTime() + uploadExpiryMs).toISOString(),
    })
  }

  /** Fails an upload that is still in the `from` state. A row that changed in the meantime is left alone. */
  const fail = async (row: UploadRow, code: string, from: 'receiving' | 'joining') => {
    const [changed] = await db
      .update(uploads)
      .set({ status: 'failed', error: code })
      .where(and(eq(uploads.id, row.id), eq(uploads.status, from)))
      .returning({ id: uploads.id })
    if (changed) await storage.removeFolder(uploadFolderKey(row.userId, row.id))
  }

  app.post('/api/v1/uploads', async (request, reply) => {
    const user = me(request)
    await limited(createLimit, request, reply)
    const parsed = createUploadSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const { size, language, entryId, entryDate, journalId, promptText } = parsed.data
    if (size > maxBytes) throw new AppError(413, 'file_too_large')
    guestGuard?.assertUploadSize(user, size)
    await guestGuard?.check(user, entryId === undefined ? 'recordingEntry' : 'recording')
    if (journalId !== undefined) await ownedJournal(db, user.id, journalId)
    if (entryDate !== undefined && entryDate > todayIn(user.timeZone, now())) {
      throw new AppError(400, 'invalid_entry_date')
    }
    if (entryId !== undefined) {
      const [entry] = await db
        .select({ id: entries.id })
        .from(entries)
        .where(and(eq(entries.id, entryId), eq(entries.userId, user.id)))
      if (!entry) throw new AppError(404, 'entry_not_found')
    }

    const [row] = await db
      .insert(uploads)
      .values({
        userId: user.id,
        sizeBytes: size,
        partSize: partSizeNow,
        language,
        entryId: entryId ?? null,
        entryDate: entryDate ?? null,
        journalId: journalId ?? null,
        promptText: promptText ?? null,
      })
      .returning()
    if (!row) throw new Error('upload was not saved')
    try {
      await storage.makeFolder(uploadFolderKey(user.id, row.id))
      await queueUploadExpire?.(
        { userId: user.id, uploadId: row.id },
        new Date(row.createdAt.getTime() + uploadExpiryMs),
      )
    } catch (error) {
      await db.delete(uploads).where(eq(uploads.id, row.id))
      await storage.removeFolder(uploadFolderKey(user.id, row.id))
      throw error
    }
    return reply.code(201).send(await toUpload(row))
  })

  app.get('/api/v1/uploads/:id', async (request) => {
    const user = me(request)
    return toUpload(await findOwned(user.id, idParam(request)))
  })

  app.put(
    '/api/v1/uploads/:id/parts/:n',
    { config: { rateLimit: false } },
    async (request, reply) => {
      await limited(partAddressLimit, request, reply)
      const user = me(request)
      await limited(partLimit, request, reply)
      const row = await findOwned(user.id, idParam(request))
      if (row.status !== 'receiving') throw new AppError(409, 'upload_closed')
      const rawIndex = (request.params as { n?: string }).n ?? ''
      const index = partNames.test(rawIndex) ? Number(rawIndex) : -1
      const count = uploadPartCount(row.sizeBytes, row.partSize)
      if (!Number.isSafeInteger(index) || index < 0 || index >= count) {
        throw new AppError(400, 'invalid_part')
      }
      const range = uploadPartRange(index, row.sizeBytes, row.partSize)
      const expected = range.end - range.start
      if (request.headers['content-length'] !== String(expected)) {
        throw new AppError(400, 'part_size_mismatch')
      }

      const finalKey = uploadPartKey(user.id, row.id, index)
      const tempKey = `${finalKey}.${randomUUID()}.tmp`
      const tempPath = storage.localPath(tempKey)
      try {
        // a stand-in socket (injected requests in tests) has no timeout
        const socket: Partial<Socket> = request.raw.socket
        socket.setTimeout?.(partIdleTimeoutMs ?? 60_000)
        socket.once?.('timeout', () => {
          request.raw.destroy()
        })
        const received = await writePart(request.body as Readable, tempPath, expected).catch(
          (error: unknown) => {
            const code = (error as NodeJS.ErrnoException).code
            if (code === 'ENOENT') throw new AppError(404, 'upload_not_found')
            if (code === 'ERR_STREAM_PREMATURE_CLOSE' || (error as Error).message === 'aborted') {
              throw new AppError(400, 'part_size_mismatch')
            }
            throw error
          },
        )
        if (received.size !== expected) throw new AppError(400, 'part_size_mismatch')
        if (index === 0 && !sniffAudio(received.head)) {
          await fail(row, 'unsupported_audio', 'receiving')
          throw new AppError(415, 'unsupported_audio')
        }
        await rename(tempPath, storage.localPath(finalKey))
      } finally {
        await rm(tempPath, { force: true })
      }
      return reply.code(204).send()
    },
  )

  const joinParts = async (row: UploadRow, outPath: string) => {
    const count = uploadPartCount(row.sizeBytes, row.partSize)
    const out = await open(outPath, 'w')
    try {
      for (let index = 0; index < count; index++) {
        const range = uploadPartRange(index, row.sizeBytes, row.partSize)
        const key = uploadPartKey(row.userId, row.id, index)
        if ((await storage.size(key)) !== range.end - range.start) {
          throw new Error('a part has the wrong length')
        }
        for await (const chunk of storage.read(key)) await out.write(chunk as Buffer)
      }
    } finally {
      await out.close()
    }
  }

  const finishedRecording = async (row: UploadRow, timeZone: string) => {
    const [found] = row.recordingId
      ? await db
          .select({ recording: recordings, transcript: transcripts })
          .from(recordings)
          .leftJoin(transcripts, eq(transcripts.recordingId, recordings.id))
          .where(eq(recordings.id, row.recordingId))
      : []
    if (!found) throw new AppError(404, 'recording_not_found')
    return toRecording(found.recording, found.transcript, timeZone)
  }

  app.post('/api/v1/uploads/:id/complete', async (request, reply) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request))
    if (row.status === 'done') return reply.send(await finishedRecording(row, user.timeZone))
    if (row.status === 'failed') {
      const code = row.error ?? 'internal_error'
      throw new AppError(failureStatus[code] ?? 500, code)
    }
    if (row.status === 'joining') throw new AppError(409, 'upload_busy')
    const count = uploadPartCount(row.sizeBytes, row.partSize)
    if ((await receivedParts(row)).length !== count) throw new AppError(409, 'parts_missing')

    const [claimed] = await db
      .update(uploads)
      .set({ status: 'joining' })
      .where(and(eq(uploads.id, row.id), eq(uploads.status, 'receiving')))
      .returning({ id: uploads.id })
    if (!claimed) throw new AppError(409, 'upload_busy')

    const joined = await storage.tempFile('upload').catch(async (error: unknown) => {
      await db
        .update(uploads)
        .set({ status: 'receiving' })
        .where(and(eq(uploads.id, row.id), eq(uploads.status, 'joining')))
      throw error
    })
    let saved: Awaited<ReturnType<typeof saveRecording>>
    try {
      await joinParts(row, joined.path)
      const kind = sniffAudio(await readHead(joined.path))
      if (!kind) throw new AppError(415, 'unsupported_audio')
      if (row.journalId) await ownedJournal(db, user.id, row.journalId)
      if (row.entryId) {
        const [entry] = await db
          .select({ id: entries.id })
          .from(entries)
          .where(and(eq(entries.id, row.entryId), eq(entries.userId, user.id)))
        if (!entry) throw new AppError(404, 'entry_not_found')
      }
      const durationMs = await measureDurationMs(
        joined.path,
        ffmpegFormatFor(kind.extension) ?? '',
      ).catch((error: unknown) => {
        if (error instanceof UnreadableAudioError) throw new AppError(415, 'unsupported_audio')
        throw error
      })
      if (durationMs > maxRecordingMs) throw new AppError(413, 'recording_too_long')
      guestGuard?.assertRecordingLength(user, durationMs)

      saved = await saveRecording(
        { database, storage, events, transcription, now, logger: app.log, metrics, remux },
        {
          user,
          tempPath: joined.path,
          kind,
          sizeBytes: row.sizeBytes,
          durationMs,
          language: row.language,
          entryId: row.entryId,
          entryDate: row.entryDate,
          journalId: row.journalId,
          promptText: row.promptText,
          requestId: request.id,
          beforeInsert: async (tx) => {
            await guestGuard?.admit(tx, user, row.entryId ? 'recording' : 'recordingEntry')
          },
          inTransaction: async (tx, recordingId) => {
            await tx
              .update(uploads)
              .set({ status: 'done', recordingId, error: null })
              .where(eq(uploads.id, row.id))
          },
        },
      )
    } catch (error) {
      if (error instanceof AppError) await fail(row, error.code, 'joining')
      else {
        await db
          .update(uploads)
          .set({ status: 'receiving' })
          .where(and(eq(uploads.id, row.id), eq(uploads.status, 'joining')))
      }
      throw error
    } finally {
      await joined.remove()
    }
    await storage.removeFolder(uploadFolderKey(user.id, row.id))
    return reply.code(201).send(toRecording(saved, null, user.timeZone))
  })

  app.delete('/api/v1/uploads/:id', async (request, reply) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request))
    const [deleted] = await db
      .delete(uploads)
      .where(and(eq(uploads.id, row.id), ne(uploads.status, 'joining')))
      .returning({ id: uploads.id })
    if (!deleted) throw new AppError(409, 'upload_busy')
    await storage.removeFolder(uploadFolderKey(user.id, row.id))
    return reply.code(204).send()
  })
}
