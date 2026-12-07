import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { entryDateSchema, todayIn } from '@nightjar/shared'
import {
  calendarMonthSchema,
  calendarYearSchema,
  type CalendarMonth,
  type CalendarYear,
} from '@nightjar/shared/calendar'
import { sql, type SQL } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { ownedJournal } from '../journals/owned.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const monthQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .refine((month) => entryDateSchema.safeParse(`${month}-01`).success),
  journal: z.string().optional(),
})
const yearQuerySchema = z.object({
  year: z
    .string()
    .regex(/^\d{4}$/)
    .refine((year) => entryDateSchema.safeParse(`${year}-01-01`).success),
  journal: z.string().optional(),
})

interface MonthRow extends Record<string, unknown> {
  days: { date: string; entries: number; mood: number | string | null }[]
  entries: number | string
  active_days: number | string
  words: number | string
  moods: (number | string)[]
  run_days: number | string | null
  run_start: string | null
  has_entries: boolean
}

interface YearRow extends Record<string, unknown> {
  month: number | string
  entries: number | string
}

const journalFilter = (journalId: string | undefined): SQL =>
  journalId === undefined ? sql`` : sql`and journal_id = ${journalId}`

/** One statement: the month's per-day numbers, the run of this year up to today, and whether the scope has any entry. */
async function loadMonth(
  database: Database,
  userId: string,
  journalId: string | undefined,
  month: string,
  today: string,
): Promise<CalendarMonth> {
  const monthStart = `${month}-01`
  const yearStart = `${today.slice(0, 4)}-01-01`
  const scope = journalFilter(journalId)
  const result = await database.db.execute<MonthRow>(sql`
    with month_entries as (
      select e.id, e.entry_date, e.mood, coalesce(e.word_count, 0) as written,
             (select coalesce(sum(t.word_count), 0)
              from recordings r join transcripts t on t.recording_id = r.id
              where r.entry_id = e.id) as spoken
      from entries e
      where e.user_id = ${userId} ${scope}
        and e.entry_date >= ${monthStart}::date
        and e.entry_date < ${monthStart}::date + interval '1 month'
    ),
    per_day as (
      select entry_date, count(*) as entries, round(avg(mood)) as mood
      from month_entries group by entry_date
    ),
    year_days as (
      select distinct entry_date
      from entries
      where user_id = ${userId} ${scope}
        and entry_date >= ${yearStart}::date and entry_date <= ${today}::date
    ),
    islands as (
      select entry_date - (row_number() over (order by entry_date))::int as island, entry_date
      from year_days
    ),
    longest as (
      select count(*) as days, min(entry_date) as start
      from islands group by island
      order by days desc, start desc limit 1
    )
    select
      coalesce((select json_agg(json_build_object(
        'date', entry_date::text, 'entries', entries, 'mood', mood) order by entry_date)
        from per_day), '[]'::json) as days,
      (select count(*) from month_entries) as entries,
      (select count(*) from per_day) as active_days,
      (select coalesce(sum(written + spoken), 0) from month_entries) as words,
      array(select (select count(*) from month_entries where mood = m)
            from generate_series(1, 5) m order by m) as moods,
      (select days from longest) as run_days,
      (select start::text from longest) as run_start,
      exists(select 1 from entries where user_id = ${userId} ${scope}) as has_entries
  `)
  const row = result.rows[0]
  if (!row) throw new Error('calendar query returned no row')
  return calendarMonthSchema.parse({
    month,
    days: row.days.map((day) => ({
      date: day.date,
      entries: day.entries,
      mood: day.mood === null ? null : Number(day.mood),
    })),
    entries: Number(row.entries),
    activeDays: Number(row.active_days),
    words: Number(row.words),
    moods: row.moods.map(Number),
    longestRun:
      row.run_days === null || row.run_start === null
        ? null
        : { days: Number(row.run_days), start: row.run_start },
    hasEntries: row.has_entries,
  })
}

async function loadYear(
  database: Database,
  userId: string,
  journalId: string | undefined,
  year: number,
): Promise<CalendarYear> {
  const yearStart = `${String(year).padStart(4, '0')}-01-01`
  const result = await database.db.execute<YearRow>(sql`
    select extract(month from entry_date)::int as month, count(*) as entries
    from entries
    where user_id = ${userId} ${journalFilter(journalId)}
      and entry_date >= ${yearStart}::date
      and entry_date < ${yearStart}::date + interval '1 year'
    group by 1
  `)
  const months = Array.from({ length: 12 }, () => 0)
  for (const row of result.rows) months[Number(row.month) - 1] = Number(row.entries)
  return calendarYearSchema.parse({ year, months })
}

export function registerCalendarRoutes(
  app: App,
  { database, now }: { database: Database; now: () => Date },
) {
  const signedIn = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }
  const scopeOf = async (userId: string, journal: string | undefined) =>
    journal === undefined ? undefined : (await ownedJournal(database.db, userId, journal)).id

  app.get('/api/v1/calendar', async (request) => {
    const me = signedIn(request)
    const query = monthQuerySchema.safeParse(request.query)
    if (!query.success) throw new AppError(400, 'invalid_request')
    const journalId = await scopeOf(me.id, query.data.journal)
    return loadMonth(database, me.id, journalId, query.data.month, todayIn(me.timeZone, now()))
  })

  app.get('/api/v1/calendar/year', async (request) => {
    const me = signedIn(request)
    const query = yearQuerySchema.safeParse(request.query)
    if (!query.success) throw new AppError(400, 'invalid_request')
    const journalId = await scopeOf(me.id, query.data.journal)
    return loadYear(database, me.id, journalId, Number(query.data.year))
  })
}
