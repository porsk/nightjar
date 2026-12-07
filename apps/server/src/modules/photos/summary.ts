import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { photos } from '../../db/schema.ts'

export interface PhotoSummary {
  photoCount: number
  firstPhotoId: string | null
}

export const noPhotos: PhotoSummary = { photoCount: 0, firstPhotoId: null }

/** The statement behind {@link photosOf}: one grouped row per entry that has photos. */
export function photoSummaryStatement({ db }: Database, userId: string, entryIds: string[]) {
  return db
    .select({
      entryId: photos.entryId,
      photoCount: sql<number>`count(*)::int`,
      firstPhotoId: sql<string>`(array_agg(${photos.id} order by ${photos.createdAt}, ${photos.id}))[1]`,
    })
    .from(photos)
    .where(and(eq(photos.userId, userId), inArray(photos.entryId, entryIds)))
    .groupBy(photos.entryId)
}

/** Photo count and first photo of each entry, in one query for the whole page. */
export async function photosOf(database: Database, userId: string, entryIds: string[]) {
  const byEntry = new Map<string, PhotoSummary>()
  if (entryIds.length === 0) return byEntry
  for (const row of await photoSummaryStatement(database, userId, entryIds)) {
    byEntry.set(row.entryId, { photoCount: row.photoCount, firstPhotoId: row.firstPhotoId })
  }
  return byEntry
}
