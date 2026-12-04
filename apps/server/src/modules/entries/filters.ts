import type { EntryFilters } from '@nightjar/shared'
import { eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm'
import { entries, photos, recordings } from '../../db/schema.ts'

export const hasFilters = (filters: EntryFilters) =>
  filters.from !== undefined ||
  filters.to !== undefined ||
  filters.mood !== undefined ||
  filters.favourite !== undefined ||
  filters.audio !== undefined ||
  filters.photo !== undefined

/** Keeps only the filter fields that are set, whatever else the input carries. */
export const pickFilters = ({
  from,
  to,
  mood,
  favourite,
  audio,
  photo,
}: EntryFilters): EntryFilters => ({
  ...(from === undefined ? {} : { from }),
  ...(to === undefined ? {} : { to }),
  ...(mood === undefined ? {} : { mood }),
  ...(favourite === undefined ? {} : { favourite }),
  ...(audio === undefined ? {} : { audio }),
  ...(photo === undefined ? {} : { photo }),
})

/** The conditions of a journal and the filters, for the timeline and for search alike. */
export function filterConditions(filters: EntryFilters, journalId?: string): SQL[] {
  const conditions: SQL[] = []
  if (journalId !== undefined) conditions.push(eq(entries.journalId, journalId))
  if (filters.from !== undefined) conditions.push(gte(entries.entryDate, filters.from))
  if (filters.to !== undefined) conditions.push(lte(entries.entryDate, filters.to))
  if (filters.mood !== undefined) conditions.push(inArray(entries.mood, filters.mood))
  if (filters.favourite) conditions.push(eq(entries.isFavourite, true))
  if (filters.audio) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM ${recordings}
      WHERE ${recordings.entryId} = ${entries.id} AND ${recordings.userId} = ${entries.userId}
    )`)
  }
  if (filters.photo) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM ${photos}
      WHERE ${photos.entryId} = ${entries.id}
    )`)
  }
  return conditions
}
