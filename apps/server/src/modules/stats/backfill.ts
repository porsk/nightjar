import { countWords } from '@nightjar/shared/words'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { entries, transcripts } from '../../db/schema.ts'
import type { Logger } from '../../logger.ts'

const batchSize = 500

/**
 * Counts the words of every entry and transcript that has no count yet, entries first, in batches.
 * Safe to run again: it only touches rows without a count, and keeps their `updated_at`.
 * Logs row counts only.
 */
export function createWordCountBackfillHandler({
  database,
  logger,
}: {
  database: Database
  logger: Logger
}) {
  const { db } = database

  const fillEntries = async () => {
    let filled = 0
    for (;;) {
      const rows = await db
        .select({ id: entries.id, text: entries.bodyMd })
        .from(entries)
        .where(isNull(entries.wordCount))
        .orderBy(asc(entries.id))
        .limit(batchSize)
      if (rows.length === 0) return filled
      await db.transaction((tx) =>
        Promise.all(
          rows.map((row) =>
            tx
              .update(entries)
              .set({ wordCount: countWords(row.text), updatedAt: sql`${entries.updatedAt}` })
              .where(and(eq(entries.id, row.id), isNull(entries.wordCount))),
          ),
        ),
      )
      filled += rows.length
    }
  }

  const fillTranscripts = async () => {
    let filled = 0
    for (;;) {
      const rows = await db
        .select({ id: transcripts.id, text: transcripts.text })
        .from(transcripts)
        .where(isNull(transcripts.wordCount))
        .orderBy(asc(transcripts.id))
        .limit(batchSize)
      if (rows.length === 0) return filled
      await db.transaction((tx) =>
        Promise.all(
          rows.map((row) =>
            tx
              .update(transcripts)
              .set({ wordCount: countWords(row.text), updatedAt: sql`${transcripts.updatedAt}` })
              .where(and(eq(transcripts.id, row.id), isNull(transcripts.wordCount))),
          ),
        ),
      )
      filled += rows.length
    }
  }

  return async () => {
    const entryRows = await fillEntries()
    const transcriptRows = await fillTranscripts()
    if (entryRows + transcriptRows > 0) {
      logger.info({ entryRows, transcriptRows }, 'word count backfill finished')
    }
  }
}
