import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import type { Database } from '../../database.ts'
import type { Logger } from '../../logger.ts'
import { createWordCountBackfillHandler } from './backfill.ts'
import { registerStatsRoutes } from './routes.ts'

const userId = '0b0e3b3e-5a53-4f6f-9d5c-6d1f3c1b2a11'

const statsRow = {
  member_since: new Date('2026-01-05T10:00:00Z'),
  last_sign_in_at: '2026-12-01T08:12:00Z',
  journals: '2',
  entries: '5',
  favourites: '1',
  words_written: '120',
  voice_entries: '3',
  recordings: '4',
  recording_ms: '300000',
  photos: '2',
  words_spoken: '900',
}

async function buildApp(rows: unknown[], me?: { id: string; isAdmin: boolean }) {
  const app = Fastify()
  app.decorateRequest('me', null)
  app.addHook('onRequest', (request, _reply, done) => {
    ;(request as unknown as { me?: unknown }).me = me
    done()
  })
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _request, reply) => {
    void reply.status(error.statusCode ?? 500).send({ code: error.code })
  })
  const execute = vi.fn(() => Promise.resolve({ rows }))
  registerStatsRoutes(app as never, { database: { db: { execute } } as unknown as Database })
  await app.ready()
  return app
}

describe('025-user-stats: stats routes', () => {
  it('AC-5: the own stats come back as numbers with the dates as ISO strings', async () => {
    const app = await buildApp([statsRow], { id: userId, isAdmin: false })
    const response = await app.inject('/api/v1/me/stats')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      memberSince: '2026-01-05T10:00:00.000Z',
      lastSignInAt: '2026-12-01T08:12:00.000Z',
      journals: 2,
      entries: 5,
      voiceEntries: 3,
      writtenEntries: 2,
      recordings: 4,
      recordingMs: 300000,
      wordsWritten: 120,
      wordsSpoken: 900,
      photos: 2,
      favourites: 1,
    })
  })

  it('AC-5: a user who never signed in has a null last sign-in', async () => {
    const app = await buildApp([{ ...statsRow, last_sign_in_at: null }], {
      id: userId,
      isAdmin: false,
    })
    const response = await app.inject('/api/v1/me/stats')
    expect(response.json<{ lastSignInAt: unknown }>().lastSignInAt).toBeNull()
  })

  it('AC-5: no session gives 401, and a session whose user row is gone gives 401', async () => {
    const anonymous = await buildApp([statsRow])
    expect((await anonymous.inject('/api/v1/me/stats')).statusCode).toBe(401)
    const gone = await buildApp([], { id: userId, isAdmin: false })
    expect((await gone.inject('/api/v1/me/stats')).statusCode).toBe(401)
  })

  it('AC-6: an admin gets another user, without the own-only fields', async () => {
    const app = await buildApp([statsRow], { id: 'admin', isAdmin: true })
    const response = await app.inject(`/api/v1/admin/users/${userId}/stats`)
    expect(response.statusCode).toBe(200)
    expect(response.json()).not.toHaveProperty('photos')
    expect(response.json()).not.toHaveProperty('favourites')
    expect(response.json<{ entries: number }>().entries).toBe(5)
  })

  it('AC-6: 401 without a session, 403 for a basic user, 404 for a bad or unknown id', async () => {
    const anonymous = await buildApp([statsRow])
    expect((await anonymous.inject(`/api/v1/admin/users/${userId}/stats`)).statusCode).toBe(401)
    const basic = await buildApp([statsRow], { id: userId, isAdmin: false })
    expect((await basic.inject(`/api/v1/admin/users/${userId}/stats`)).statusCode).toBe(403)
    const admin = await buildApp([statsRow], { id: 'admin', isAdmin: true })
    expect((await admin.inject('/api/v1/admin/users/not-an-id/stats')).statusCode).toBe(404)
    const empty = await buildApp([], { id: 'admin', isAdmin: true })
    expect((await empty.inject(`/api/v1/admin/users/${userId}/stats`)).statusCode).toBe(404)
  })
})

type Batch = { id: string; text: string }[]

function fakeDatabase(entryBatches: Batch[], transcriptBatches: Batch[]) {
  const updates: string[] = []
  const queues = [entryBatches, transcriptBatches]
  let queueIndex = 0
  const select = vi.fn(() => {
    const chain = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => {
        const batch = queues[queueIndex]?.shift() ?? []
        if (batch.length === 0) queueIndex++
        return Promise.resolve(batch)
      },
    }
    return chain
  })
  const tx = {
    update: () => ({
      set: () => ({
        where: () => {
          updates.push('row')
          return Promise.resolve()
        },
      }),
    }),
  }
  const transaction = vi.fn(async (run: (t: typeof tx) => Promise<unknown>) => run(tx))
  const database = { db: { select, transaction } } as unknown as Database
  return { database, updates, transaction }
}

const makeLogger = () => {
  const info = vi.fn()
  return { logger: { info } as unknown as Logger, info }
}

describe('025-user-stats: word count backfill', () => {
  it('AC-2: entries then transcripts are counted in batches and the counts are logged', async () => {
    const { database, updates, transaction } = fakeDatabase(
      [[{ id: 'a', text: 'egy ket' }], [{ id: 'b', text: 'harom' }]],
      [[{ id: 'c', text: 'negy' }]],
    )
    const { logger, info } = makeLogger()
    await createWordCountBackfillHandler({ database, logger })()
    expect(updates).toHaveLength(3)
    expect(transaction).toHaveBeenCalledTimes(3)
    expect(info).toHaveBeenCalledWith(
      { entryRows: 2, transcriptRows: 1 },
      'word count backfill finished',
    )
  })

  it('AC-2: with nothing to count it does nothing and logs nothing', async () => {
    const { database, updates } = fakeDatabase([], [])
    const { logger, info } = makeLogger()
    await createWordCountBackfillHandler({ database, logger })()
    expect(updates).toHaveLength(0)
    expect(info).not.toHaveBeenCalled()
  })
})
