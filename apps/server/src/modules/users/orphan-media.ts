import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { users } from '../../db/schema.ts'
import type { Logger } from '../../logger.ts'
import type { Storage } from '../../storage.ts'
import { userMediaKey } from './delete-user.ts'

const idSchema = z.uuid()

/** Removes `media/<id>` folders whose user no longer exists, left behind by a crash during a user delete. */
export async function removeOrphanMedia({
  database,
  storage,
  logger,
}: {
  database: Database
  storage: Pick<Storage, 'folders' | 'removeFolder'>
  logger: Logger
}) {
  const folders = (await storage.folders('media')).filter(
    (name) => idSchema.safeParse(name).success,
  )
  if (folders.length === 0) return
  const known = await database.db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, folders))
  const existing = new Set(known.map((row) => row.id))
  const orphans = folders.filter((name) => !existing.has(name))
  for (const name of orphans) await storage.removeFolder(userMediaKey(name))
  if (orphans.length > 0) logger.info({ removed: orphans.length }, 'removed media of deleted users')
}
