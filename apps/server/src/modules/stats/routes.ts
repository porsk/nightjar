import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { ownStatsSchema, userStatsSchema, type OwnStats } from '@nightjar/shared/stats'
import { sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const idSchema = z.uuid()

interface StatsRow extends Record<string, unknown> {
  member_since: Date | string
  last_sign_in_at: Date | string | null
  journals: number | string
  entries: number | string
  favourites: number | string
  words_written: number | string
  voice_entries: number | string
  recordings: number | string
  recording_ms: number | string
  photos: number | string
  words_spoken: number | string
}

const iso = (value: Date | string) => new Date(value).toISOString()

/** Totals for one user. One query: an aggregate per table, each filtered by `user_id`. */
async function loadStats(database: Database, userId: string): Promise<OwnStats | undefined> {
  const result = await database.db.execute<StatsRow>(sql`
    select
      u.created_at as member_since,
      u.last_sign_in_at,
      (select count(*) from journals where user_id = u.id) as journals,
      e.entries, e.favourites, e.words_written,
      r.voice_entries, r.recordings, r.recording_ms,
      (select count(*) from photos where user_id = u.id) as photos,
      t.words_spoken
    from users u
    cross join lateral (
      select count(*) as entries,
             count(*) filter (where is_favourite) as favourites,
             coalesce(sum(word_count), 0) as words_written
      from entries where user_id = u.id
    ) e
    cross join lateral (
      select count(distinct entry_id) as voice_entries,
             count(*) as recordings,
             coalesce(sum(duration_ms), 0) as recording_ms
      from recordings where user_id = u.id
    ) r
    cross join lateral (
      select coalesce(sum(word_count), 0) as words_spoken
      from transcripts where user_id = u.id
    ) t
    where u.id = ${userId}
  `)
  const row = result.rows[0]
  if (!row) return undefined
  const entries = Number(row.entries)
  const voiceEntries = Number(row.voice_entries)
  return ownStatsSchema.parse({
    memberSince: iso(row.member_since),
    lastSignInAt: row.last_sign_in_at === null ? null : iso(row.last_sign_in_at),
    journals: Number(row.journals),
    entries,
    voiceEntries,
    writtenEntries: entries - voiceEntries,
    recordings: Number(row.recordings),
    recordingMs: Number(row.recording_ms),
    wordsWritten: Number(row.words_written),
    wordsSpoken: Number(row.words_spoken),
    photos: Number(row.photos),
    favourites: Number(row.favourites),
  })
}

export function registerStatsRoutes(app: App, { database }: { database: Database }) {
  const signedIn = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  app.get('/api/v1/me/stats', async (request) => {
    const me = signedIn(request)
    const stats = await loadStats(database, me.id)
    if (!stats) throw new AppError(401, 'unauthorized')
    return stats
  })

  app.get('/api/v1/admin/users/:id/stats', async (request) => {
    const me = signedIn(request)
    if (!me.isAdmin) throw new AppError(403, 'forbidden')
    const id = idSchema.safeParse((request.params as { id?: unknown }).id)
    if (!id.success) throw new AppError(404, 'user_not_found')
    const stats = await loadStats(database, id.data)
    if (!stats) throw new AppError(404, 'user_not_found')
    return z.object(userStatsSchema.shape).parse(stats)
  })
}
