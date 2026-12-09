import {
  changePasswordSchema,
  meResponseSchema,
  setupRequestSchema,
  setupStatusSchema,
  usernameSchema,
  whatsNewSeenSchema,
  type Me,
} from '@nightjar/shared'
import { compareVersions } from '@nightjar/shared/version'
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import type { Logger } from '../../logger.ts'
import { accounts, instanceSettings, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Events } from '../../events.ts'
import { authBasePath, type Auth } from './auth.ts'
import { hashPassword } from './password.ts'
import { createDefaultJournal } from '../journals/owned.ts'
import { isSetupCode } from './setup-code.ts'
import type { TranscriptionService } from '../transcription/service.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

declare module 'fastify' {
  interface FastifyRequest {
    me: Me | null
  }
}

const apiPrefix = '/api/v1'
const setupLockKey = 7_281_978

declare module 'fastify' {
  interface FastifyContextConfig {
    public?: boolean
  }
}

const publicRoute = { config: { public: true } }
const strictRoute = {
  config: { public: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
}

const passwordRoute = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

const toHeaders = (raw: FastifyRequest['headers']) => {
  const headers = new Headers()
  for (const [name, value] of Object.entries(raw)) {
    if (name === 'content-length' || value === undefined) continue
    for (const single of Array.isArray(value) ? value : [value]) headers.append(name, single)
  }
  return headers
}

export const toMe = (user: {
  id: string
  username?: string | null | undefined
  name: string
  isAdmin?: boolean | null | undefined
  uiLanguage?: string | null | undefined
  entryLanguage?: string | null | undefined
  timeZone?: string | null | undefined
  theme?: string | null | undefined
  currentJournalId?: string | null | undefined
  introSeenAt?: Date | null | undefined
  createdByAdmin?: boolean | null | undefined
  lookbacksEnabled?: boolean | null | undefined
  lastSeenVersion?: string | null | undefined
  dailyPrompt?: boolean | null | undefined
  promptSource?: string | null | undefined
  guestExpiresAt?: Date | null | undefined
}): Me =>
  meResponseSchema.parse({
    id: user.id,
    username: user.username,
    name: user.name,
    isAdmin: user.isAdmin,
    uiLanguage: user.uiLanguage,
    entryLanguage: user.entryLanguage,
    timeZone: user.timeZone,
    theme: user.theme,
    currentJournalId: user.currentJournalId ?? null,
    introSeen: user.introSeenAt !== null && user.introSeenAt !== undefined,
    createdByAdmin: user.createdByAdmin ?? false,
    lookbacks: user.lookbacksEnabled ?? true,
    lastSeenVersion: user.lastSeenVersion,
    dailyPrompt: user.dailyPrompt ?? true,
    promptSource: user.promptSource ?? 'all',
    guestExpiresAt: user.guestExpiresAt?.toISOString() ?? null,
  })

const signInBodySchema = z.object({ username: usernameSchema, password: z.string() })

const authErrorSchema = z.object({ code: z.string(), message: z.string() })

export function setCookies(reply: FastifyReply, cookies: string[], secure: boolean) {
  if (cookies.length === 0) return
  reply.header('set-cookie', secure ? cookies.map((cookie) => `${cookie}; Secure`) : cookies)
}

async function sendAuthResponse(reply: FastifyReply, response: Response, secure: boolean) {
  reply.code(response.status)
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie' && name !== 'content-length') reply.header(name, value)
  }
  setCookies(reply, response.headers.getSetCookie(), secure)
  const text = await response.text()
  if (response.status < 400) return reply.send(text)
  const parsed = authErrorSchema.safeParse(JSON.parse(text || '{}'))
  const code = parsed.success ? parsed.data.code.toLowerCase() : 'bad_request'
  return reply
    .type('application/json')
    .send({ error: { code, message: 'The request was not accepted' } })
}

export function registerAuthRoutes(
  app: App,
  {
    database,
    getAuth,
    transcription,
    events,
    now,
    appVersion,
    turnstileSiteKey,
  }: {
    database: Database
    getAuth: () => Auth
    transcription: Pick<TranscriptionService, 'resume'>
    events: Pick<Events, 'publishToUser'>
    now: () => Date
    appVersion: string
    /** Set on a demo instance. */
    turnstileSiteKey?: string | undefined
  },
) {
  const { db } = database

  app.decorateRequest('me', null)

  const accountExists = async () => {
    const [row] = await db
      .select({ total: count() })
      .from(users)
      .where(isNull(users.guestExpiresAt))
    return (row?.total ?? 0) > 0
  }

  const callAuth = (request: FastifyRequest) => {
    const init: RequestInit = { method: request.method, headers: toHeaders(request.headers) }
    if (request.method !== 'GET' && request.body !== undefined) {
      init.body = JSON.stringify(request.body)
    }
    const url = `${request.protocol}://${request.host}${request.url}`
    return getAuth().handler(new Request(url, init))
  }

  const forward = async (request: FastifyRequest, reply: FastifyReply) =>
    sendAuthResponse(reply, await callAuth(request), request.protocol === 'https')

  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0] ?? ''
    if (!path.startsWith(`${apiPrefix}/`)) return
    if (request.routeOptions.config.public) return
    const { headers, response: session } = await getAuth().api.getSession({
      headers: toHeaders(request.headers),
      returnHeaders: true,
    })
    if (!session) throw new AppError(401, 'unauthorized')
    setCookies(reply, headers.getSetCookie(), request.protocol === 'https')
    const guestExpiresAt = session.user.guestExpiresAt
    if (guestExpiresAt && new Date(guestExpiresAt).getTime() <= now().getTime()) {
      throw new AppError(401, 'unauthorized')
    }
    request.me = toMe(session.user)
  })

  app.get(`${apiPrefix}/setup`, publicRoute, async () =>
    setupStatusSchema.parse({
      needed: !(await accountExists()),
      demo: turnstileSiteKey === undefined ? null : { turnstileSiteKey },
    }),
  )

  app.post(`${apiPrefix}/setup`, strictRoute, async (request, reply) => {
    if (await accountExists()) throw new AppError(409, 'setup_done')
    const { setupCode: given } = z
      .object({ setupCode: z.string() })
      .catch({ setupCode: '' })
      .parse(request.body)
    if (!(await isSetupCode(database, given))) throw new AppError(403, 'invalid_setup_code')
    const parsed = setupRequestSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const input = parsed.data

    const authInstance = getAuth()
    const password = await hashPassword(input.password)
    const user = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${setupLockKey})`)
      const [existing] = await tx
        .select({ total: count() })
        .from(users)
        .where(isNull(users.guestExpiresAt))
      if (existing?.total !== 0) throw new AppError(409, 'setup_done')
      const [created] = await tx
        .insert(users)
        .values({
          username: input.username,
          name: input.name,
          isAdmin: true,
          uiLanguage: input.uiLanguage,
          entryLanguage: input.uiLanguage,
          timeZone: input.timeZone,
          lastSeenVersion: appVersion,
        })
        .returning()
      if (!created) throw new Error('user was not created')
      await tx
        .insert(accounts)
        .values({ userId: created.id, accountId: created.id, providerId: 'credential', password })
      await createDefaultJournal(tx, created.id, input.uiLanguage)
      await tx
        .update(instanceSettings)
        .set({ transcriptionEnabled: input.transcriptionEnabled, setupCodeHash: null })
        .where(eq(instanceSettings.id, 1))
      return created
    })

    const signedIn = await authInstance.api.signInUsername({
      body: { username: input.username, password: input.password },
      headers: toHeaders(request.headers),
      asResponse: true,
    })
    if (!signedIn.ok) throw new Error('sign-in after setup failed')
    await db.update(users).set({ lastSignInAt: now() }).where(eq(users.id, user.id))
    setCookies(reply, signedIn.headers.getSetCookie(), request.protocol === 'https')
    if (input.transcriptionEnabled) await transcription.resume()
    return reply.code(201).send(toMe(user))
  })

  app.post(`${authBasePath}/sign-in/username`, strictRoute, async (request, reply) => {
    const credentials = signInBodySchema.safeParse(request.body)
    if (!credentials.success) throw new AppError(401, 'invalid_username_or_password')
    request.body = credentials.data
    const response = await callAuth(request)
    if (response.ok) {
      await db
        .update(users)
        .set({ lastSignInAt: now() })
        .where(eq(users.username, credentials.data.username))
    }
    return sendAuthResponse(reply, response, request.protocol === 'https')
  })

  app.get(`${authBasePath}/get-session`, forward)
  app.post(`${authBasePath}/sign-out`, forward)
  app.all(`${authBasePath}/sign-up/*`, publicRoute, () => {
    throw new AppError(403, 'signup_disabled')
  })

  app.get(`${apiPrefix}/me`, (request) => request.me)

  app.post(`${apiPrefix}/me/intro/seen`, async (request, reply) => {
    const me = request.me
    if (!me) throw new AppError(401, 'unauthorized')
    await db
      .update(users)
      .set({ introSeenAt: sql`now()` })
      .where(and(eq(users.id, me.id), isNull(users.introSeenAt)))
    return reply.code(204).send()
  })

  app.post(`${apiPrefix}/me/whats-new/seen`, async (request, reply) => {
    const me = request.me
    if (!me) throw new AppError(401, 'unauthorized')
    const parsed = whatsNewSeenSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const seen =
      compareVersions(parsed.data.version, appVersion) > 0 ? appVersion : parsed.data.version
    await db
      .update(users)
      .set({ lastSeenVersion: seen })
      .where(
        and(
          eq(users.id, me.id),
          sql`string_to_array(${users.lastSeenVersion}, '.')::int[] < string_to_array(${seen}, '.')::int[]`,
        ),
      )
    return reply.code(204).send()
  })

  app.post(`${apiPrefix}/me/password`, passwordRoute, async (request, reply) => {
    const me = request.me
    if (!me) throw new AppError(401, 'unauthorized')
    if (me.guestExpiresAt) throw new AppError(403, 'demo_guest')
    const parsed = changePasswordSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const response = await getAuth().api.changePassword({
      body: { ...parsed.data, revokeOtherSessions: true },
      headers: toHeaders(request.headers),
      asResponse: true,
    })
    if (response.status === 400) throw new AppError(400, 'wrong_current_password')
    if (!response.ok) throw new Error('password change failed')
    setCookies(reply, response.headers.getSetCookie(), request.protocol === 'https')
    // answer first, so the browser holds its new session cookie before its stream closes
    await reply.code(204).send()
    await events.publishToUser(me.id, { type: 'account.changed' })
    return reply
  })
}
