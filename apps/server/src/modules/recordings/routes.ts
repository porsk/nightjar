import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  recordingsResponseSchema,
  retranscribeSchema,
  updateTranscriptSchema,
  type RecordingStatus,
} from '@nightjar/shared/recordings'
import { countWords } from '@nightjar/shared/words'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { entries, recordings, transcripts } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Events } from '../../events.ts'
import type { Logger } from '../../logger.ts'
import type { Storage } from '../../storage.ts'
import { recordingFileName } from './file-name.ts'
import { toRecording, toTranscript } from './to-recording.ts'
import type { TranscriptionService } from '../transcription/service.ts'
import { realignWordTimes } from '../transcription/word-times.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

interface Dependencies {
  database: Database
  storage: Storage
  events: Events
  transcription: Pick<TranscriptionService, 'initialStatus' | 'schedule' | 'availability'>
}

const idSchema = z.uuid()

/** Reads `bytes=a-b`, `bytes=a-` or `bytes=-n`. Anything else is ignored and the whole file is sent. */
function parseRange(header: string | undefined, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!match || (match[1] === '' && match[2] === '')) return undefined
  const [first = '', last = ''] = [match[1], match[2]]
  const start = first === '' ? Math.max(0, size - Number(last)) : Number(first)
  const end = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1)
  return start <= end && start < size ? { start, end } : 'unsatisfiable'
}

export function registerRecordingRoutes(
  app: App,
  { database, storage, events, transcription }: Dependencies,
) {
  const { db } = database

  const me = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  const idParam = (request: FastifyRequest, code: string) => {
    const parsed = idSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) throw new AppError(404, code)
    return parsed.data
  }

  const findOwned = async (userId: string, id: string) => {
    const [row] = await db
      .select()
      .from(recordings)
      .where(and(eq(recordings.id, id), eq(recordings.userId, userId)))
    if (!row) throw new AppError(404, 'recording_not_found')
    return row
  }

  const announce = (
    row: { userId: string; entryId: string; id: string },
    status: RecordingStatus,
  ) =>
    events.publishToUser(row.userId, {
      type: 'recording.updated',
      entryId: row.entryId,
      recordingId: row.id,
      status,
    })

  app.get('/api/v1/recordings/:id/audio', async (request, reply) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request, 'recording_not_found'))
    const size = await storage.size(row.filePath)
    if (size === undefined) throw new AppError(404, 'recording_not_found')
    reply.header('content-type', row.mimeType).header('accept-ranges', 'bytes')
    reply.header('cache-control', 'private, no-store')
    if ((request.query as { download?: unknown }).download === '1') {
      reply.header(
        'content-disposition',
        `attachment; filename="${recordingFileName(row.createdAt, user.timeZone, row.filePath)}"`,
      )
    }

    const range = parseRange(request.headers.range, size)
    if (range === 'unsatisfiable') {
      return reply
        .code(416)
        .header('content-range', `bytes */${String(size)}`)
        .send()
    }
    if (!range) {
      return reply.header('content-length', size).send(storage.read(row.filePath))
    }
    return reply
      .code(206)
      .header('content-range', `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`)
      .header('content-length', range.end - range.start + 1)
      .send(storage.read(row.filePath, range))
  })

  app.patch('/api/v1/recordings/:id/transcript', async (request) => {
    const user = me(request)
    const id = idParam(request, 'recording_not_found')
    const parsed = updateTranscriptSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const row = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          text: transcripts.text,
          wordTimes: transcripts.wordTimes,
          durationMs: recordings.durationMs,
        })
        .from(transcripts)
        .innerJoin(recordings, eq(recordings.id, transcripts.recordingId))
        .where(and(eq(transcripts.recordingId, id), eq(transcripts.userId, user.id)))
        .for('update', { of: transcripts })
      if (!current) return undefined
      const [saved] = await tx
        .update(transcripts)
        .set({
          text: parsed.data.text,
          wordCount: countWords(parsed.data.text),
          isUserEdited: true,
          wordTimes: realignWordTimes(
            current.text,
            current.wordTimes,
            parsed.data.text,
            current.durationMs,
          ),
        })
        .where(eq(transcripts.recordingId, id))
        .returning()
      return saved
    })
    if (!row) throw new AppError(404, 'recording_not_found')
    await db.update(recordings).set({ replaceEdited: false }).where(eq(recordings.id, id))
    return toTranscript(row)
  })

  app.post('/api/v1/recordings/:id/retry', async (request) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request, 'recording_not_found'))
    // a recording stuck in `transcribing` after a crash can be retried too
    if (!['failed', 'transcribing', 'pending'].includes(row.status)) {
      throw new AppError(409, 'not_failed')
    }
    const status = await transcription.initialStatus()
    const [updated] = await db
      .update(recordings)
      .set({ status, failure: null })
      .where(eq(recordings.id, row.id))
      .returning()
    if (!updated) throw new AppError(404, 'recording_not_found')
    await announce(updated, status)
    await transcription.schedule(updated, request.id)
    return toRecording(updated, null, user.timeZone)
  })

  app.post('/api/v1/recordings/:id/retranscribe', async (request) => {
    const user = me(request)
    const row = await findOwned(user.id, idParam(request, 'recording_not_found'))
    const parsed = retranscribeSchema.safeParse(request.body ?? {})
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const replaceEdited = parsed.data.replaceEdited === true
    if ((await transcription.availability()).state !== 'ready') {
      throw new AppError(409, 'model_not_ready')
    }
    if (row.status === 'pending' || row.status === 'transcribing') {
      throw new AppError(409, 'already_transcribing')
    }
    const [transcript] = await db
      .select()
      .from(transcripts)
      .where(eq(transcripts.recordingId, row.id))
    if (transcript?.isUserEdited && !replaceEdited) throw new AppError(409, 'transcript_edited')
    const [updated] = await db
      .update(recordings)
      .set({ status: 'pending', replaceEdited, failure: null })
      .where(
        and(eq(recordings.id, row.id), inArray(recordings.status, ['done', 'failed', 'skipped'])),
      )
      .returning()
    if (!updated) throw new AppError(409, 'already_transcribing')
    await announce(updated, 'pending')
    await transcription.schedule(updated, request.id, replaceEdited)
    return toRecording(updated, transcript, user.timeZone)
  })

  app.get('/api/v1/entries/:id/recordings', async (request) => {
    const user = me(request)
    const entryId = idParam(request, 'entry_not_found')
    const [entry] = await db
      .select({ id: entries.id })
      .from(entries)
      .where(and(eq(entries.id, entryId), eq(entries.userId, user.id)))
    if (!entry) throw new AppError(404, 'entry_not_found')
    const rows = await db
      .select({ recording: recordings, transcript: transcripts })
      .from(recordings)
      .leftJoin(transcripts, eq(transcripts.recordingId, recordings.id))
      .where(and(eq(recordings.entryId, entryId), eq(recordings.userId, user.id)))
      .orderBy(asc(recordings.createdAt), asc(recordings.id))
    return recordingsResponseSchema.parse(
      rows.map((row) => toRecording(row.recording, row.transcript, user.timeZone)),
    )
  })
}
