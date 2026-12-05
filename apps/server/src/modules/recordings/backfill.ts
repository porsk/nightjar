import { asc, eq } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { recordings } from '../../db/schema.ts'
import type { Storage } from '../../storage.ts'
import { remuxToTemp, type RemuxDependencies } from './remux.ts'

/** Room left on the disk after the copy, so the data folder never fills up completely. */
const spareBytes = 64 * 1024 * 1024

interface Dependencies extends RemuxDependencies {
  database: Database
  storage: Pick<Storage, 'tempFile' | 'adopt' | 'remove' | 'size' | 'localPath' | 'freeBytes'>
}

/**
 * Gives every stored webm without a seek index one, one recording at a time, oldest first.
 * The new file replaces the stored one in a single rename. Nothing here logs a file name or path.
 */
export function createAudioBackfillHandler(dependencies: Dependencies) {
  const { database, storage, logger } = dependencies
  const { db } = database

  const fix = async (row: {
    id: string
    filePath: string
    sizeBytes: number
    durationMs: number
  }) => {
    if ((await storage.size(row.filePath)) === undefined) return 'gone'
    if ((await storage.freeBytes()) < row.sizeBytes + spareBytes) {
      logger.warn({ recordingId: row.id }, 'audio backfill skipped, not enough free disk space')
      return 'skipped'
    }
    const copy = await remuxToTemp(
      dependencies,
      'backfill',
      storage.localPath(row.filePath),
      row.id,
      row.durationMs,
    )
    if (!copy) return 'failed'
    try {
      await storage.adopt(copy.path, row.filePath)
      const [updated] = await db
        .update(recordings)
        .set({ sizeBytes: copy.sizeBytes, seekable: true })
        .where(eq(recordings.id, row.id))
        .returning({ id: recordings.id })
      // deleted while the copy was made: nothing refers to the file any more
      if (!updated) await storage.remove(row.filePath)
      return 'done'
    } catch {
      await copy.remove()
      logger.warn({ recordingId: row.id }, 'audio backfill failed')
      return 'failed'
    }
  }

  return async () => {
    const rows = await db
      .select({
        id: recordings.id,
        filePath: recordings.filePath,
        sizeBytes: recordings.sizeBytes,
        durationMs: recordings.durationMs,
      })
      .from(recordings)
      .where(eq(recordings.seekable, false))
      .orderBy(asc(recordings.createdAt), asc(recordings.id))
    const counts = { done: 0, failed: 0, skipped: 0, gone: 0 }
    for (const row of rows) counts[await fix(row)]++
    if (rows.length > 0) logger.info(counts, 'audio backfill finished')
  }
}
