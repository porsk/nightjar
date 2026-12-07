import { isTimeZone, settingsPatchSchema } from '@nightjar/shared'
import { eq } from 'drizzle-orm'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { FastifyInstance } from 'fastify'
import type { Database } from '../../database.ts'
import type { Logger } from '../../logger.ts'
import { users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import { ownedJournal } from '../journals/owned.ts'
import { toMe } from '../auth/routes.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

export function registerSettingsRoutes(app: App, { database }: { database: Database }) {
  const { db } = database

  app.patch('/api/v1/me/settings', async (request) => {
    const me = request.me
    if (!me) throw new AppError(401, 'unauthorized')
    const parsed = settingsPatchSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const { lookbacks, ...patch } = parsed.data
    const { timeZone } = patch
    if (timeZone !== undefined && !isTimeZone(timeZone)) {
      throw new AppError(400, 'invalid_time_zone')
    }
    if (parsed.data.currentJournalId) {
      await ownedJournal(db, me.id, parsed.data.currentJournalId)
    }
    const [updated] = await db
      .update(users)
      .set({
        ...patch,
        ...(lookbacks === undefined ? {} : { lookbacksEnabled: lookbacks }),
        ...(patch.promptSource === undefined || patch.promptSource === me.promptSource
          ? {}
          : { promptRef: null }),
      })
      .where(eq(users.id, me.id))
      .returning()
    if (!updated) throw new AppError(401, 'unauthorized')
    return toMe(updated)
  })
}
