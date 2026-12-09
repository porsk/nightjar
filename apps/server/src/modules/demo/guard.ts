import type { Language } from '@nightjar/shared'
import { count, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { entries, photos, recordings, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import { addToDay, demoDayFor } from './days.ts'
import { guestLimits, usedOf } from './limits.ts'
import { sampleClipInfo, sampleCounts } from './sample/index.ts'

type Reader = Pick<Database['db'], 'select'>
type Transaction = Parameters<Parameters<Database['db']['transaction']>[0]>[0]

export type GuestKind = 'entry' | 'recording' | 'recordingEntry' | 'photo'

export interface GuestUsage {
  entries: number
  recordings: number
  photos: number
  recordedMs: number
}

export interface GuestRef {
  id: string
  language: Language
}

interface Caller {
  id: string
  guestExpiresAt?: string | null | undefined
}

/** What each kind of addition uses up. A recording without an entry makes an entry too. */
const spends = {
  entry: ['entries'],
  recording: ['recordings'],
  recordingEntry: ['entries', 'recordings'],
  photo: ['photos'],
} as const

const limitCodes = {
  entries: 'demo_entry_limit',
  recordings: 'demo_recording_limit',
  photos: 'demo_photo_limit',
} as const

const dayCounters = {
  entry: { textEntries: 1 },
  recording: { recordings: 1 },
  recordingEntry: { recordings: 1 },
  photo: { photos: 1 },
} as const

const recordingSlackMs = 1000

const perUser = <T extends { userId: string }>(rows: T[]) =>
  new Map(rows.map((row) => [row.userId, row]))

/**
 * What guests made on top of the sample journal: their rows minus the ones the sample set brought.
 * Entries count every kind. Reads for all given guests in three grouped queries.
 */
export async function guestUsages(
  db: Reader,
  guests: GuestRef[],
): Promise<Map<string, GuestUsage>> {
  const result = new Map<string, GuestUsage>()
  if (guests.length === 0) return result
  const ids = guests.map((guest) => guest.id)
  const entryRows = perUser(
    await db
      .select({ userId: entries.userId, total: count() })
      .from(entries)
      .where(inArray(entries.userId, ids))
      .groupBy(entries.userId),
  )
  const recordingRows = perUser(
    await db
      .select({
        userId: recordings.userId,
        total: count(),
        ms: sql<number>`coalesce(sum(${recordings.durationMs}), 0)::bigint`.mapWith(Number),
      })
      .from(recordings)
      .where(inArray(recordings.userId, ids))
      .groupBy(recordings.userId),
  )
  const photoRows = perUser(
    await db
      .select({ userId: photos.userId, total: count() })
      .from(photos)
      .where(inArray(photos.userId, ids))
      .groupBy(photos.userId),
  )
  for (const guest of guests) {
    const sample = sampleCounts(guest.language)
    result.set(guest.id, {
      entries: usedOf(entryRows.get(guest.id)?.total ?? 0, sample.entries),
      recordings: usedOf(recordingRows.get(guest.id)?.total ?? 0, sample.recordings),
      photos: usedOf(photoRows.get(guest.id)?.total ?? 0, sample.photos),
      recordedMs: usedOf(
        recordingRows.get(guest.id)?.ms ?? 0,
        sample.recordings * sampleClipInfo(guest.language).durationMs,
      ),
    })
  }
  return result
}

export async function guestUsage(
  db: Reader,
  userId: string,
  language: Language,
): Promise<GuestUsage> {
  const usage = (await guestUsages(db, [{ id: userId, language }])).get(userId)
  if (!usage) throw new Error('guest usage was not read')
  return usage
}

/** Per-guest limits and the daily counters. Callers that are not guests pass through untouched. */
export function createGuestGuard({ database, now }: { database: Database; now: () => Date }) {
  const { db } = database

  const languageOf = async (reader: Reader, userId: string) => {
    const [row] = await reader
      .select({ guestLanguage: users.guestLanguage })
      .from(users)
      .where(eq(users.id, userId))
    return row?.guestLanguage ?? undefined
  }

  const assertRoom = async (reader: Reader, caller: Caller, kind: GuestKind) => {
    const language = await languageOf(reader, caller.id)
    if (!language) return
    const used = await guestUsage(reader, caller.id, language)
    for (const key of spends[kind]) {
      if (used[key] >= guestLimits[key]) throw new AppError(403, limitCodes[key])
    }
  }

  return {
    /** Throws the limit error when a guest has no room left for one more of this kind. */
    check: async (caller: Caller, kind: GuestKind) => {
      if (!caller.guestExpiresAt) return
      await assertRoom(db, caller, kind)
    },

    /**
     * Inside the transaction that adds the row: checks the limit again and counts the event for the day.
     * Guests are handled one at a time, so two requests cannot both take the last place.
     */
    admit: async (tx: Transaction, caller: Caller, kind: GuestKind) => {
      if (!caller.guestExpiresAt) return
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${caller.id}, 0))`)
      await assertRoom(tx, caller, kind)
      await addToDay(tx, await demoDayFor(tx, now()), dayCounters[kind])
    },

    /**
     * A guest's own recording length may not pass the limit, plus a second of slack for the
     * recorder's stop delay. Others are not checked here.
     */
    assertRecordingLength: (caller: Caller, durationMs: number) => {
      if (caller.guestExpiresAt && durationMs > guestLimits.maxRecordingMs + recordingSlackMs) {
        throw new AppError(413, 'recording_too_long')
      }
    },

    assertUploadSize: (caller: Caller, sizeBytes: number) => {
      if (caller.guestExpiresAt && sizeBytes > guestLimits.maxUploadBytes) {
        throw new AppError(413, 'file_too_large')
      }
    },
  }
}

export type GuestGuard = ReturnType<typeof createGuestGuard>
