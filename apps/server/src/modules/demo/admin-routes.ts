import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  demoAdminSchema,
  demoGuestListSchema,
  type DemoAdmin,
  type DemoGuestRow,
} from '@nightjar/shared'
import { and, count, desc, eq, gt, isNotNull, notExists, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Database } from '../../database.ts'
import { demoDays, recordings, transcripts, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { demoDayFor } from './days.ts'
import { guestUsage } from './guard.ts'
import type { DemoOptions } from './routes.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const chartDays = 90

const dayBefore = (day: string, back: number) => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - back)
  return date.toISOString().slice(0, 10)
}

export function registerDemoAdminRoutes(
  app: App,
  { database, now, demo }: { database: Database; now: () => Date; demo: DemoOptions | undefined },
) {
  const { db } = database

  const adminOnDemo = (request: FastifyRequest) => {
    if (!demo) throw new AppError(404, 'not_found')
    if (!request.me) throw new AppError(401, 'unauthorized')
    if (!request.me.isAdmin) throw new AppError(403, 'forbidden')
    return demo
  }

  app.get('/api/v1/admin/demo', async (request): Promise<DemoAdmin> => {
    const options = adminOnDemo(request)
    const today = await demoDayFor(db, now())
    const rows = await db.select().from(demoDays)
    const row = rows.find((candidate) => candidate.day === today)
    const [live] = await db
      .select({ total: count() })
      .from(users)
      .where(and(isNotNull(users.guestExpiresAt), gt(users.guestExpiresAt, now())))
    const sum = (pick: (day: (typeof rows)[number]) => number) =>
      rows.reduce((total, day) => total + pick(day), 0)
    const guestsByDay = new Map(rows.map((day) => [day.day, day.guests]))
    const last90 = Array.from({ length: chartDays }, (_, index) => {
      const day = dayBefore(today, chartDays - 1 - index)
      return { day, guests: guestsByDay.get(day) ?? 0 }
    })
    return demoAdminSchema.parse({
      today: {
        date: today,
        guests: row?.guests ?? 0,
        guestCap: options.guestsPerDay,
        liveGuests: live?.total ?? 0,
        transcribedMs: row?.transcribedMs ?? 0,
        transcribeCapMs: options.transcribeMsPerDay,
        blocked: row?.blocked ?? 0,
      },
      allTime: {
        guests: sum((day) => day.guests),
        hu: sum((day) => day.guestsHu),
        en: sum((day) => day.guestsEn),
        recordings: sum((day) => day.recordings),
        transcribedMs: sum((day) => day.transcribedMs),
        textEntries: sum((day) => day.textEntries),
        photos: sum((day) => day.photos),
      },
      last90,
    })
  })

  app.get('/api/v1/admin/demo/guests', async (request): Promise<DemoGuestRow[]> => {
    adminOnDemo(request)
    const guests = await db
      .select({
        id: users.id,
        username: users.username,
        language: users.guestLanguage,
        createdAt: users.createdAt,
        expiresAt: users.guestExpiresAt,
      })
      .from(users)
      .where(and(isNotNull(users.guestExpiresAt), gt(users.guestExpiresAt, now())))
      .orderBy(desc(users.createdAt), desc(users.id))
    const list: DemoGuestRow[] = []
    for (const guest of guests) {
      if (!guest.language || !guest.expiresAt) continue
      const usage = await guestUsage(db, guest.id, guest.language)
      const [recorded] = await db
        .select({
          total: sql<number>`coalesce(sum(${recordings.durationMs}), 0)::bigint`.mapWith(Number),
        })
        .from(recordings)
        .where(
          and(
            eq(recordings.userId, guest.id),
            notExists(
              db
                .select({ one: sql`1` })
                .from(transcripts)
                .where(
                  and(eq(transcripts.recordingId, recordings.id), eq(transcripts.model, 'sample')),
                ),
            ),
          ),
        )
      list.push({
        code: `${guest.language === 'hu' ? 'vendég' : 'guest'}-${(guest.username ?? '').slice(6, 10)}`,
        language: guest.language,
        createdAt: guest.createdAt.toISOString(),
        expiresAt: guest.expiresAt.toISOString(),
        entries: usage.entries,
        recordings: usage.recordings,
        recordedMs: recorded?.total ?? 0,
        photos: usage.photos,
      })
    }
    return demoGuestListSchema.parse(list)
  })
}
