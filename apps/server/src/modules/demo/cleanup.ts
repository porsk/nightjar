import { isNotNull, lt, and } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { users } from '../../db/schema.ts'
import type { Logger } from '../../logger.ts'
import { deleteUser, type DeleteUserDependencies } from '../users/delete-user.ts'

export const demoCleanupIntervalMs = 15 * 60 * 1000

export interface DemoCleanupDependencies extends DeleteUserDependencies {
  database: Database
  logger: Logger
  now: () => Date
  /** Queues the next run. */
  scheduleNext: (startAfter: Date) => Promise<void>
  /** Runs after the expired guests are gone. Releases recordings that waited for the transcription budget. */
  releaseHeldTranscriptions?: (() => Promise<void>) | undefined
}

/** Deletes guests past their expiry with everything they own, then queues the next run. */
export function createDemoCleanupHandler(dependencies: DemoCleanupDependencies) {
  const { database, logger, now, scheduleNext, releaseHeldTranscriptions } = dependencies
  return async () => {
    try {
      const expired = await database.db
        .select({ id: users.id })
        .from(users)
        .where(and(isNotNull(users.guestExpiresAt), lt(users.guestExpiresAt, now())))
      let deleted = 0
      for (const { id } of expired) {
        try {
          await deleteUser(dependencies, id)
          deleted++
        } catch {
          logger.warn('could not delete an expired guest')
        }
      }
      if (deleted > 0) logger.info({ deleted }, 'deleted expired guests')
      await releaseHeldTranscriptions?.()
    } finally {
      await scheduleNext(new Date(now().getTime() + demoCleanupIntervalMs))
    }
  }
}
