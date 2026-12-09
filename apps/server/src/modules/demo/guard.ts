import type { Language } from '@nightjar/shared'
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { entries, photos, recordings, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import { addToDay, demoDayFor } from './days.ts'
import { guestLimits, usedOf } from './limits.ts'
import { sampleCounts } from './sample/index.ts'

type Reader = Pick<Database['db'], 'select'>
type Transaction = Parameters<Parameters<Database['db']['transaction']>[0]>[0]

export type GuestKind = 'entry' | 'recording' | 'photo'

export interface GuestUsage {
  entries: number
  recordings: number
  photos: number
}

interface Caller {
  id: string
  guestExpiresAt?: string | null | undefined
}

const limitCodes = {
  entry: 'demo_entry_limit',
  recording: 'demo_recording_limit',
  photo: 'demo_photo_limit',
} as const

const usageKeys = { entry: 'entries', recording: 'recordings', photo: 'photos' } as const

const dayCounters = {
  entry: { textEntries: 1 },
  recording: { recordings: 1 },
  photo: { photos: 1 },
} as const

/** How many entries (without a recording), recordings and photos a guest made on top of the sample journal. */
export async function guestUsage(
  db: Reader,
  userId: string,
  language: Language,
): Promise<GuestUsage> {
  const sample = sampleCounts(language)
  const [textEntries] = await db
    .select({ total: count() })
    .from(entries)
    .leftJoin(recordings, eq(recordings.entryId, entries.id))
    .where(and(eq(entries.userId, userId), isNull(recordings.id)))
  const [recordingRows] = await db
    .select({ total: count() })
    .from(recordings)
    .where(eq(recordings.userId, userId))
  const [photoRows] = await db
    .select({ total: count() })
    .from(photos)
    .where(eq(photos.userId, userId))
  return {
    entries: usedOf(textEntries?.total ?? 0, sample.textEntries),
    recordings: usedOf(recordingRows?.total ?? 0, sample.recordings),
    photos: usedOf(photoRows?.total ?? 0, sample.photos),
  }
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
    if (used[usageKeys[kind]] >= guestLimits[usageKeys[kind]]) {
      throw new AppError(403, limitCodes[kind])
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

    /** A guest's own recording length may not pass the limit. Others are not checked here. */
    assertRecordingLength: (caller: Caller, durationMs: number) => {
      if (caller.guestExpiresAt && durationMs > guestLimits.maxRecordingMs) {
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
