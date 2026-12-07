import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  lookbackDays,
  lookbacksQuerySchema,
  lookbacksResponseSchema,
  type Lookback,
} from '@nightjar/shared/lookbacks'
import { and, eq, inArray, min, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Database } from '../../database.ts'
import { entries } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { photosOf } from '../photos/summary.ts'
import { ownedJournal } from '../journals/owned.ts'
import { bodyPreviewLength, recordingsOf, toTimelineItem } from '../entries/timeline-query.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

export function registerLookbackRoutes(app: App, { database }: { database: Database }) {
  const { db } = database

  app.get('/api/v1/lookbacks', async (request) => {
    const user = request.me
    if (!user) throw new AppError(401, 'unauthorized')
    const parsed = lookbacksQuerySchema.safeParse(request.query)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const journalId =
      parsed.data.journal === undefined
        ? undefined
        : (await ownedJournal(db, user.id, parsed.data.journal)).id
    const scope = and(
      eq(entries.userId, user.id),
      journalId === undefined ? undefined : eq(entries.journalId, journalId),
    )

    const [first] = await db
      .select({ date: min(entries.entryDate) })
      .from(entries)
      .where(scope)
    const days = lookbackDays(parsed.data.date, first?.date ?? null)
    if (days.length === 0) return lookbacksResponseSchema.parse({ lookbacks: [] })

    const perDay = sql`partition by ${entries.entryDate} order by ${entries.createdAt}, ${entries.id}`
    const ranked = db
      .select({
        id: entries.id,
        entryDate: entries.entryDate,
        createdAt: entries.createdAt,
        mood: entries.mood,
        journalId: entries.journalId,
        isFavourite: entries.isFavourite,
        bodyMd: sql<string>`left(${entries.bodyMd}, ${bodyPreviewLength})`.as('body_md'),
        position: sql<number>`row_number() over (${perDay})`.as('position'),
        dayCount: sql<number>`(count(*) over (partition by ${entries.entryDate}))::int`.as(
          'day_count',
        ),
      })
      .from(entries)
      .where(
        and(
          scope,
          inArray(
            entries.entryDate,
            days.map((day) => day.date),
          ),
        ),
      )
      .as('ranked')
    const firstOfDay = await db.select().from(ranked).where(eq(ranked.position, 1))

    const ids = firstOfDay.map((row) => row.id)
    const details = await recordingsOf(db, user.id, ids)
    const photoSummaries = await photosOf(database, user.id, ids)
    const lookbacks = days.flatMap((day): Lookback[] => {
      const row = firstOfDay.find((candidate) => candidate.entryDate === day.date)
      if (!row) return []
      return [
        {
          ...day,
          entry: toTimelineItem(row, details.get(row.id), photoSummaries.get(row.id)),
          more: row.dayCount - 1,
        },
      ]
    })
    return lookbacksResponseSchema.parse({ lookbacks })
  })
}
