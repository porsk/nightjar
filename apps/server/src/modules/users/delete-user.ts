import { eq } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { users } from '../../db/schema.ts'
import type { Events } from '../../events.ts'
import type { Storage } from '../../storage.ts'

type Transaction = Parameters<Parameters<Database['db']['transaction']>[0]>[0]

export const userMediaKey = (userId: string) => `media/${userId}`

export interface DeleteUserDependencies {
  database: Database
  storage: Pick<Storage, 'removeFolder'>
  events: Pick<Events, 'publishToUser'>
  queueCloudCleanup?: (() => Promise<void>) | undefined
}

/** Deletes the user row. Everything the user owns goes with it through the foreign keys. */
export const deleteUserRow = async (tx: Transaction, id: string) => {
  await tx.delete(users).where(eq(users.id, id))
}

/** The work after the row is gone: tell the user's open pages, ask for the cloud copies to go, remove the files. */
export async function finishUserDelete(
  { storage, events, queueCloudCleanup }: Omit<DeleteUserDependencies, 'database'>,
  id: string,
  { announce = true }: { announce?: boolean } = {},
) {
  try {
    if (announce) await events.publishToUser(id, { type: 'account.changed' })
    await queueCloudCleanup?.()
  } finally {
    await storage.removeFolder(userMediaKey(id))
  }
}

/**
 * Deletes a user with its rows, files, open pages and cloud copies.
 * `announce: false` skips telling the open pages, for a caller that answers them itself.
 */
export async function deleteUser(
  dependencies: DeleteUserDependencies,
  id: string,
  options: { announce?: boolean } = {},
) {
  await dependencies.database.db.transaction((tx) => deleteUserRow(tx, id))
  await finishUserDelete(dependencies, id, options)
}
