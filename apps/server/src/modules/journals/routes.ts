import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  confirmsName,
  createJournalSchema,
  deleteJournalSchema,
  journalSchema,
  journalsResponseSchema,
  updateJournalSchema,
  type Journal,
  type JournalsResponse,
} from '@nightjar/shared/journals'
import { and, eq, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Database } from '../../database.ts'
import { entries, journals, photos, recordings } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { photoKey, photoThumbKey, type Storage } from '../../storage.ts'
import { ownedJournal } from './owned.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const journalsPath = '/api/v1/journals'

const isNameTaken = (error: unknown) => {
  const failure = error as { code?: unknown; cause?: { code?: unknown } }
  return failure.code === '23505' || failure.cause?.code === '23505'
}

interface JournalRow extends Record<string, unknown> {
  id: string
  name: string
  emoji: string | null
  is_default: boolean
  created_at: Date
  entry_count: number
  recording_count: number
  photo_count: number
}

export async function listJournals({ db }: Database, userId: string): Promise<JournalsResponse> {
  const { rows } = await db.execute<JournalRow>(sql`
    SELECT j.id, j.name, j.emoji, j.is_default, j.created_at,
      (SELECT count(*)::int FROM entries e
        WHERE e.journal_id = j.id AND e.user_id = j.user_id) AS entry_count,
      (SELECT count(*)::int FROM recordings r JOIN entries e ON e.id = r.entry_id
        WHERE e.journal_id = j.id AND e.user_id = j.user_id AND r.user_id = j.user_id) AS recording_count,
      (SELECT count(*)::int FROM photos p JOIN entries e ON e.id = p.entry_id
        WHERE e.journal_id = j.id AND e.user_id = j.user_id AND p.user_id = j.user_id) AS photo_count
    FROM journals j
    WHERE j.user_id = ${userId}
    ORDER BY j.is_default DESC, j.created_at ASC, j.id ASC
  `)
  const list = rows.map((row) =>
    journalSchema.parse({
      id: row.id,
      name: row.name,
      emoji: row.emoji,
      isDefault: row.is_default,
      entryCount: row.entry_count,
      recordingCount: row.recording_count,
      photoCount: row.photo_count,
      createdAt: new Date(row.created_at).toISOString(),
    }),
  )
  return journalsResponseSchema.parse({
    journals: list,
    total: list.reduce((sum, journal) => sum + journal.entryCount, 0),
  })
}

export function registerJournalRoutes(
  app: App,
  {
    database,
    storage,
    queueCloudCleanup,
  }: {
    database: Database
    storage: Pick<Storage, 'remove'>
    queueCloudCleanup?: (() => Promise<void>) | undefined
  },
) {
  const { db } = database

  const me = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  const journalIdOf = (request: FastifyRequest) => (request.params as { id?: string }).id ?? ''

  const find = async (userId: string, id: string): Promise<Journal> => {
    const found = (await listJournals(database, userId)).journals.find((row) => row.id === id)
    if (!found) throw new AppError(404, 'journal_not_found')
    return found
  }

  app.get(journalsPath, async (request) => listJournals(database, me(request).id))

  app.post(journalsPath, async (request, reply) => {
    const user = me(request)
    const parsed = createJournalSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    try {
      const [row] = await db
        .insert(journals)
        .values({ userId: user.id, name: parsed.data.name, emoji: parsed.data.emoji ?? null })
        .returning({ id: journals.id })
      if (!row) throw new Error('journal was not created')
      return await reply.code(201).send(await find(user.id, row.id))
    } catch (error) {
      if (isNameTaken(error)) throw new AppError(409, 'journal_name_taken')
      throw error
    }
  })

  app.patch(`${journalsPath}/:id`, async (request) => {
    const user = me(request)
    const row = await ownedJournal(db, user.id, journalIdOf(request))
    const parsed = updateJournalSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    try {
      await db
        .update(journals)
        .set({
          updatedAt: new Date(),
          ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }),
          ...(parsed.data.emoji === undefined ? {} : { emoji: parsed.data.emoji }),
        })
        .where(and(eq(journals.id, row.id), eq(journals.userId, user.id)))
    } catch (error) {
      if (isNameTaken(error)) throw new AppError(409, 'journal_name_taken')
      throw error
    }
    return find(user.id, row.id)
  })

  app.delete(`${journalsPath}/:id`, async (request, reply) => {
    const user = me(request)
    const row = await ownedJournal(db, user.id, journalIdOf(request))
    if (row.isDefault) throw new AppError(409, 'default_journal')
    const parsed = deleteJournalSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const body = parsed.data
    if (body.mode === 'move' && body.targetJournalId === row.id) {
      throw new AppError(400, 'invalid_target')
    }
    if (body.mode === 'delete' && !confirmsName(body.confirmName, row.name)) {
      throw new AppError(400, 'confirmation_mismatch')
    }

    const files = await db.transaction(async (tx) => {
      await tx
        .select({ id: journals.id })
        .from(journals)
        .where(and(eq(journals.id, row.id), eq(journals.userId, user.id)))
        .for('update')
      if (body.mode === 'move') {
        await ownedJournal(tx, user.id, body.targetJournalId)
        await tx
          .update(entries)
          .set({ journalId: body.targetJournalId })
          .where(and(eq(entries.journalId, row.id), eq(entries.userId, user.id)))
        await tx.delete(journals).where(eq(journals.id, row.id))
        return []
      }
      await tx
        .select({ id: entries.id })
        .from(entries)
        .where(and(eq(entries.journalId, row.id), eq(entries.userId, user.id)))
        .for('update')
      const keys = await tx
        .select({ key: recordings.filePath })
        .from(recordings)
        .innerJoin(entries, eq(entries.id, recordings.entryId))
        .where(and(eq(entries.journalId, row.id), eq(entries.userId, user.id)))
      const photoRows = await tx
        .select({ id: photos.id })
        .from(photos)
        .innerJoin(entries, eq(entries.id, photos.entryId))
        .where(and(eq(entries.journalId, row.id), eq(entries.userId, user.id)))
      await tx
        .delete(entries)
        .where(and(eq(entries.journalId, row.id), eq(entries.userId, user.id)))
      await tx.delete(journals).where(eq(journals.id, row.id))
      return [
        ...keys.map(({ key }) => key),
        ...photoRows.flatMap((photo) => [
          photoKey(user.id, photo.id),
          photoThumbKey(user.id, photo.id),
        ]),
      ]
    })
    const removals = await Promise.allSettled(files.map((key) => storage.remove(key)))
    removals.forEach((removal, index) => {
      if (removal.status === 'rejected') {
        request.log.warn({ key: files[index] }, 'journal file removal failed')
      }
    })
    if (files.length > 0) await queueCloudCleanup?.()
    return reply.code(204).send()
  })
}
