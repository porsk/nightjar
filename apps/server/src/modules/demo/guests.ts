import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { todayIn, type Language } from '@nightjar/shared'
import { countWords } from '@nightjar/shared/words'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import {
  demoDays,
  entries,
  journals,
  photos,
  recordings,
  transcripts,
  users,
} from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import { photoKey, photoThumbKey, recordingKey, type Storage } from '../../storage.ts'
import { createDefaultJournal, defaultJournalId } from '../journals/owned.ts'
import { userMediaKey } from '../users/delete-user.ts'
import { addToDay, demoDayFor } from './days.ts'
import {
  resolveSampleDay,
  sampleClipFile,
  sampleClipInfo,
  sampleCreatedAt,
  sampleMediaDir,
  samplePhotoInfo,
  sampleSetFor,
} from './sample/index.ts'

const demoLockKey = 7_281_980
const guestLifetimeMs = 24 * 60 * 60 * 1000

export interface GuestDependencies {
  database: Database
  storage: Pick<Storage, 'copyIn' | 'removeFolder'>
  now: () => Date
  appVersion: string
  guestsPerDay: number
}

export interface NewGuest {
  language: Language
  timeZone: string
}

/** Sample files get ids first, so they can be copied before the rows that point at them are committed. */
function planFiles(userId: string, language: Language) {
  const set = sampleSetFor(language)
  const photoIds = new Map<string, string>()
  const recordingIds = new Map<string, string>()
  const copies: { source: string; key: string }[] = []
  for (const entry of set.entries) {
    if (entry.photo) {
      const id = randomUUID()
      photoIds.set(entry.key, id)
      copies.push(
        { source: join(sampleMediaDir, `${entry.photo}.jpg`), key: photoKey(userId, id) },
        {
          source: join(sampleMediaDir, `${entry.photo}.thumb.webp`),
          key: photoThumbKey(userId, id),
        },
      )
    }
    if (entry.voice) {
      const id = randomUUID()
      recordingIds.set(entry.key, id)
      copies.push({ source: sampleClipFile(language), key: recordingKey(userId, id, 'wav') })
    }
  }
  return { photoIds, recordingIds, copies }
}

/**
 * Makes a guest with its own copy of the sample journal, in one transaction. The files are copied first and
 * removed again if anything fails. `demo_full` when today's guests already reached the cap.
 */
export async function createGuest(
  { database, storage, now, appVersion, guestsPerDay }: GuestDependencies,
  { language, timeZone }: NewGuest,
) {
  const { db } = database
  const set = sampleSetFor(language)
  const userId = randomUUID()
  const createdAt = now()
  const expiresAt = new Date(createdAt.getTime() + guestLifetimeMs)
  const files = planFiles(userId, language)
  const clip = sampleClipInfo(language)

  const guestsToday = async (reader: Pick<Database['db'], 'select'>, day: string) => {
    const [row] = await reader
      .select({ guests: demoDays.guests })
      .from(demoDays)
      .where(eq(demoDays.day, day))
    return row?.guests ?? 0
  }
  if ((await guestsToday(db, await demoDayFor(db, createdAt))) >= guestsPerDay) {
    throw new AppError(429, 'demo_full')
  }

  try {
    for (const { source, key } of files.copies) await storage.copyIn(source, key)
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${demoLockKey})`)
      const day = await demoDayFor(tx, createdAt)
      if ((await guestsToday(tx, day)) >= guestsPerDay) throw new AppError(429, 'demo_full')

      const [user] = await tx
        .insert(users)
        .values({
          id: userId,
          username: `guest-${randomBytes(4).toString('hex')}`,
          name: language === 'hu' ? 'Vendég' : 'Guest',
          uiLanguage: language,
          entryLanguage: language,
          timeZone,
          introSeenAt: createdAt,
          lastSeenVersion: appVersion,
          guestExpiresAt: expiresAt,
          guestLanguage: language,
        })
        .returning()
      if (!user) throw new Error('guest was not created')

      await createDefaultJournal(tx, userId, language)
      const [work, kitchen] = await tx
        .insert(journals)
        .values([
          { userId, ...set.journals.work },
          { userId, ...set.journals.kitchen },
        ])
        .returning({ id: journals.id, name: journals.name })
      if (!work || !kitchen) throw new Error('sample journals were not created')
      const journalIds = {
        default: await defaultJournalId(tx, userId),
        work: work.id,
        kitchen: kitchen.id,
      }

      const today = todayIn(timeZone, createdAt)
      const rows = set.entries.map((sample) => {
        const entryDate = resolveSampleDay(sample.day, today)
        return {
          sample,
          id: randomUUID(),
          entryDate,
          at: sampleCreatedAt(entryDate, sample.time, timeZone, createdAt),
        }
      })
      await tx.insert(entries).values(
        rows.map(({ sample, id, entryDate, at }) => ({
          id,
          userId,
          journalId: journalIds[sample.journal],
          entryDate,
          bodyMd: sample.body,
          wordCount: countWords(sample.body),
          mood: sample.mood ?? null,
          isFavourite: sample.favourite ?? false,
          promptText: sample.question ?? null,
          createdAt: at,
          updatedAt: at,
        })),
      )

      const photoRows = rows.flatMap(({ sample, id, at }) => {
        const photoId = files.photoIds.get(sample.key)
        if (!sample.photo || !photoId) return []
        return [
          { id: photoId, userId, entryId: id, ...samplePhotoInfo(sample.photo), createdAt: at },
        ]
      })
      if (photoRows.length > 0) await tx.insert(photos).values(photoRows)

      for (const { sample, id, at } of rows) {
        const recordingId = files.recordingIds.get(sample.key)
        if (!sample.voice || !recordingId) continue
        await tx.insert(recordings).values({
          id: recordingId,
          userId,
          entryId: id,
          filePath: recordingKey(userId, recordingId, 'wav'),
          mimeType: 'audio/wav',
          sizeBytes: clip.sizeBytes,
          durationMs: clip.durationMs,
          language,
          status: 'done',
          createdAt: at,
          updatedAt: at,
        })
        await tx.insert(transcripts).values({
          userId,
          recordingId,
          model: 'sample',
          language,
          text: sample.voice.transcript,
          wordTimes: clip.wordTimes,
          wordCount: countWords(sample.voice.transcript),
          transcribedAt: at,
          createdAt: at,
          updatedAt: at,
        })
      }

      await addToDay(tx, day, {
        guests: 1,
        ...(language === 'hu' ? { guestsHu: 1 } : { guestsEn: 1 }),
      })
      return user
    })
  } catch (error) {
    await storage.removeFolder(userMediaKey(userId))
    throw error
  }
}
