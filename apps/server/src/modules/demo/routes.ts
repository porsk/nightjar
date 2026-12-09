import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  demoGuestRequestSchema,
  demoStatusSchema,
  type DemoStatus,
  type Language,
} from '@nightjar/shared'
import { count, eq, isNull, and } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Database } from '../../database.ts'
import { entries, photos, recordings, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Events } from '../../events.ts'
import type { Logger } from '../../logger.ts'
import type { Metrics } from '../../metrics.ts'
import type { Storage } from '../../storage.ts'
import type { Auth } from '../auth/auth.ts'
import { setCookies, toMe } from '../auth/routes.ts'
import { deleteUser } from '../users/delete-user.ts'
import { addToDay, demoDayFor } from './days.ts'
import { createGuest } from './guests.ts'
import { startGuestSession } from './guest-session.ts'
import { guestLimits, usedOf } from './limits.ts'
import { sampleCounts } from './sample/index.ts'
import type { VerifyTurnstile } from './turnstile.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

export interface DemoOptions {
  turnstileSiteKey: string
  guestsPerDay: number
  transcribeMsPerDay: number
  verifyTurnstile: VerifyTurnstile
}

type BlockedReason = 'bot' | 'ip_limit' | 'full'

const demoPath = '/api/v1/demo'

export function registerDemoRoutes(
  app: App,
  {
    database,
    storage,
    events,
    metrics,
    getAuth,
    queueCloudCleanup,
    now,
    appVersion,
    demo,
  }: {
    database: Database
    storage: Pick<Storage, 'copyIn' | 'removeFolder'>
    events: Pick<Events, 'publishToUser'>
    metrics: Pick<Metrics, 'demoGuestsCreated' | 'demoBlocked'>
    getAuth: () => Auth
    queueCloudCleanup?: (() => Promise<void>) | undefined
    now: () => Date
    appVersion: string
    demo: DemoOptions | undefined
  },
) {
  const { db } = database

  if (!demo) {
    app.route({
      method: ['GET', 'POST'],
      url: `${demoPath}/*`,
      config: { public: true },
      handler: () => {
        throw new AppError(404, 'not_found')
      },
    })
    return
  }
  const options = demo

  /** One bucket per address for new guests, whether they come from the button or from Start over. */
  const guestLimit = app.createRateLimit({ max: 3, timeWindow: '1 hour' })

  const hasAdmin = async () => {
    const [row] = await db
      .select({ total: count() })
      .from(users)
      .where(and(eq(users.isAdmin, true), isNull(users.guestExpiresAt)))
    return (row?.total ?? 0) > 0
  }

  const countBlocked = async (reason: BlockedReason) => {
    metrics.demoBlocked.inc({ reason })
    await addToDay(db, await demoDayFor(db, now()), { blocked: 1 })
  }

  /** Looks without counting: an address is only counted once a guest was made for it. */
  const checkAddress = async (request: FastifyRequest) => {
    const result = await guestLimit(request, { increment: false })
    if (!result.isAllowed && result.isExceeded) {
      await countBlocked('ip_limit')
      throw new AppError(429, 'too_many_attempts')
    }
  }

  const makeGuest = async (
    request: FastifyRequest,
    reply: FastifyReply,
    guest: { language: Language; timeZone: string },
  ) => {
    const user = await createGuest(
      {
        database,
        storage,
        now,
        appVersion,
        guestsPerDay: options.guestsPerDay,
      },
      guest,
    ).catch(async (error: unknown) => {
      if (error instanceof AppError && error.code === 'demo_full') await countBlocked('full')
      throw error
    })
    if (!user.guestExpiresAt) throw new Error('guest has no expiry')
    const cookies = await startGuestSession(getAuth(), user.id, user.guestExpiresAt, now())
    setCookies(reply, cookies, request.protocol === 'https')
    await guestLimit(request)
    metrics.demoGuestsCreated.inc()
    return user
  }

  app.post(`${demoPath}/guests`, { config: { public: true } }, async (request, reply) => {
    const parsed = demoGuestRequestSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    if (!(await hasAdmin())) throw new AppError(404, 'not_found')
    await checkAddress(request)
    if (!(await options.verifyTurnstile(parsed.data.token, request.ip, request.hostname))) {
      await countBlocked('bot')
      throw new AppError(400, 'demo_bot_check_failed')
    }
    const user = await makeGuest(request, reply, parsed.data)
    return reply.code(201).send(toMe(user))
  })

  const guestOnly = (request: FastifyRequest) => {
    const me = request.me
    if (!me) throw new AppError(401, 'unauthorized')
    if (!me.guestExpiresAt) throw new AppError(403, 'forbidden')
    return me
  }

  app.post(`${demoPath}/restart`, async (request, reply) => {
    const me = guestOnly(request)
    const [current] = await db
      .select({ guestLanguage: users.guestLanguage })
      .from(users)
      .where(eq(users.id, me.id))
    if (!current?.guestLanguage) throw new AppError(401, 'unauthorized')
    await checkAddress(request)
    const user = await makeGuest(request, reply, {
      language: current.guestLanguage,
      timeZone: me.timeZone,
    })
    await deleteUser({ database, storage, events, queueCloudCleanup }, me.id)
    return reply.code(201).send(toMe(user))
  })

  app.get(`${demoPath}/status`, async (request): Promise<DemoStatus> => {
    const me = guestOnly(request)
    const [current] = await db
      .select({ guestLanguage: users.guestLanguage })
      .from(users)
      .where(eq(users.id, me.id))
    if (!current?.guestLanguage || !me.guestExpiresAt) throw new AppError(401, 'unauthorized')
    const sample = sampleCounts(current.guestLanguage)

    const [textEntries] = await db
      .select({ total: count() })
      .from(entries)
      .leftJoin(recordings, eq(recordings.entryId, entries.id))
      .where(and(eq(entries.userId, me.id), isNull(recordings.id)))
    const [recordingRows] = await db
      .select({ total: count() })
      .from(recordings)
      .where(eq(recordings.userId, me.id))
    const [photoRows] = await db
      .select({ total: count() })
      .from(photos)
      .where(eq(photos.userId, me.id))

    return demoStatusSchema.parse({
      expiresAt: me.guestExpiresAt,
      limits: {
        maxRecordingMs: guestLimits.maxRecordingMs,
        maxUploadBytes: guestLimits.maxUploadBytes,
        entries: {
          used: usedOf(textEntries?.total ?? 0, sample.textEntries),
          max: guestLimits.entries,
        },
        recordings: {
          used: usedOf(recordingRows?.total ?? 0, sample.recordings),
          max: guestLimits.recordings,
        },
        photos: {
          used: usedOf(photoRows?.total ?? 0, sample.photos),
          max: guestLimits.photos,
        },
      },
      transcriptionPaused: false,
    })
  })
}
