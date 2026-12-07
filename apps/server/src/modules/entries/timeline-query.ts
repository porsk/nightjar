import type { EntryFilters, TimelineItem, TimelinePage } from '@nightjar/shared'
import { and, asc, count, desc, eq, gt, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { entries, recordings, transcripts } from '../../db/schema.ts'
import { noPhotos, photosOf, type PhotoSummary } from '../photos/summary.ts'
import { filterConditions, hasFilters } from './filters.ts'
import { badgeFor, buildExcerpt, encodeCursor, type TimelinePosition } from './timeline.ts'

const transcriptPreviewLength = 400
const maxEntriesPerDay = 1000
export const bodyPreviewLength = 2000

type Db = Database['db']

interface Recordings {
  statuses: string[]
  totalDurationMs: number
  firstTranscript: string | null
}

export async function recordingsOf(db: Db, userId: string, entryIds: string[]) {
  const byEntry = new Map<string, Recordings>()
  if (entryIds.length === 0) return byEntry
  const rows = await db
    .select({
      entryId: recordings.entryId,
      status: recordings.status,
      durationMs: recordings.durationMs,
      text: sql<string | null>`left(${transcripts.text}, ${transcriptPreviewLength})`,
    })
    .from(recordings)
    .leftJoin(transcripts, eq(transcripts.recordingId, recordings.id))
    .where(and(eq(recordings.userId, userId), inArray(recordings.entryId, entryIds)))
    .orderBy(asc(recordings.createdAt), asc(recordings.id))
  for (const row of rows) {
    const entry = byEntry.get(row.entryId) ?? {
      statuses: [],
      totalDurationMs: 0,
      firstTranscript: null,
    }
    entry.statuses.push(row.status)
    entry.totalDurationMs += row.durationMs
    if (row.status === 'done' && row.text && entry.firstTranscript === null) {
      entry.firstTranscript = row.text
    }
    byEntry.set(row.entryId, entry)
  }
  return byEntry
}

export interface ItemRow {
  id: string
  entryDate: string
  createdAt: Date
  mood: number | null
  journalId: string
  isFavourite: boolean
  bodyMd: string
}

/** The timeline item of one entry row, from its recordings and photos. */
export function toTimelineItem(
  row: ItemRow,
  own: Recordings | undefined,
  photoSummary: PhotoSummary | undefined,
): TimelineItem {
  return {
    id: row.id,
    entryDate: row.entryDate,
    createdAt: row.createdAt.toISOString(),
    excerpt: buildExcerpt(row.bodyMd, own?.firstTranscript ?? null),
    hasRecordings: own !== undefined,
    totalDurationMs: own?.totalDurationMs ?? 0,
    badge: badgeFor(own?.statuses ?? []),
    mood: row.mood,
    journalId: row.journalId,
    isFavourite: row.isFavourite,
    ...(photoSummary ?? noPhotos),
  }
}

const newestFirst = [desc(entries.entryDate), desc(entries.createdAt), asc(entries.id)]

const after = ({ entryDate, createdAt, id }: TimelinePosition): SQL | undefined =>
  and(
    lte(entries.entryDate, entryDate),
    or(
      lt(entries.entryDate, entryDate),
      and(
        eq(entries.entryDate, entryDate),
        or(
          lt(entries.createdAt, sql`${createdAt}::timestamptz`),
          and(eq(entries.createdAt, sql`${createdAt}::timestamptz`), gt(entries.id, id)),
        ),
      ),
    ),
  )

export interface TimelineQuery {
  before: TimelinePosition | undefined
  date: string | undefined
  limit: number
  journalId?: string | undefined
  filters?: EntryFilters | undefined
}

const conditionsOf = (userId: string, query: TimelineQuery) => [
  eq(entries.userId, userId),
  query.date ? eq(entries.entryDate, query.date) : undefined,
  ...filterConditions(query.filters ?? {}, query.journalId),
]

/** The statement for the rows of one page, one more than the page holds so the caller can tell if there is a next. */
export function pageStatement({ db }: Database, userId: string, query: TimelineQuery) {
  return db
    .select({
      id: entries.id,
      entryDate: entries.entryDate,
      createdAt: entries.createdAt,
      mood: entries.mood,
      journalId: entries.journalId,
      isFavourite: entries.isFavourite,
      bodyMd: sql<string>`left(${entries.bodyMd}, ${bodyPreviewLength})`,
      createdAtText: sql<string>`${entries.createdAt}::text`,
    })
    .from(entries)
    .where(and(...conditionsOf(userId, query), query.before ? after(query.before) : undefined))
    .orderBy(...newestFirst)
    .limit(query.date ? maxEntriesPerDay : query.limit + 1)
}

/** The statement that counts the entries a filtered page matches. */
export function countStatement({ db }: Database, userId: string, query: TimelineQuery) {
  return db
    .select({ total: count() })
    .from(entries)
    .where(and(...conditionsOf(userId, query)))
}

/** One page of the signed-in user's entries, newest day first, or every entry of one day. */
export async function listEntries(
  database: Database,
  userId: string,
  query: TimelineQuery,
): Promise<TimelinePage> {
  const { db } = database
  const rows = await pageStatement(database, userId, query)

  const pageRows = query.date ? rows : rows.slice(0, query.limit)
  const last = pageRows.at(-1)
  const hasMore = !query.date && rows.length > query.limit
  const pageIds = pageRows.map((row) => row.id)
  const details = await recordingsOf(db, userId, pageIds)
  const photoSummaries = await photosOf(database, userId, pageIds)
  const items = pageRows.map((row) =>
    toTimelineItem(row, details.get(row.id), photoSummaries.get(row.id)),
  )
  const total = hasFilters(query.filters ?? {})
    ? ((await countStatement(database, userId, query))[0]?.total ?? 0)
    : null
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeCursor({ entryDate: last.entryDate, createdAt: last.createdAtText, id: last.id })
        : null,
    total,
  }
}
