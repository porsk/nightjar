import { hasValidRange } from '@nightjar/shared'
import { searchBodySchema, searchResponseSchema } from '@nightjar/shared/search'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { FastifyInstance } from 'fastify'
import type { Database } from '../../database.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { pickFilters } from '../entries/filters.ts'
import { ownedJournal } from '../journals/owned.ts'
import { searchEntries } from './query.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

export function registerSearchRoutes(app: App, { database }: { database: Database }) {
  app.post('/api/v1/search', async (request) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    const parsed = searchBodySchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    if (!hasValidRange(parsed.data)) throw new AppError(400, 'invalid_range')
    const { q, journalId } = parsed.data
    const journal =
      journalId === undefined
        ? undefined
        : (await ownedJournal(database.db, request.me.id, journalId)).id
    return searchResponseSchema.parse(
      await searchEntries(database, request.me.id, q, {
        journalId: journal,
        filters: pickFilters(parsed.data),
      }),
    )
  })
}
