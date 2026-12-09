import { randomUUID } from 'node:crypto'
import { join, resolve, sep } from 'node:path'
import { constants } from 'node:zlib'
import compress from '@fastify/compress'
import { appVersion as sharedAppVersion } from '@nightjar/shared/version'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { LogController } from 'fastify'
import { healthResponseSchema, readyResponseSchema } from '@nightjar/shared'
import type { Database } from './database.ts'
import type { Events } from './events.ts'
import { AppError } from './errors.ts'
import type { UploadExpireJobData } from './jobs.ts'
import type { Logger } from './logger.ts'
import type { Metrics } from './metrics.ts'
import type { Auth } from './modules/auth/auth.ts'
import { remuxForSeeking } from './audio/ffmpeg.ts'
import type { Remux } from './modules/recordings/remux.ts'
import { registerAuthRoutes } from './modules/auth/routes.ts'
import { registerSettingsRoutes } from './modules/settings/routes.ts'
import { registerEntryRoutes } from './modules/entries/routes.ts'
import { registerLookbackRoutes } from './modules/lookbacks/routes.ts'
import { registerPromptRoutes } from './modules/prompts/routes.ts'
import { registerEventRoutes } from './modules/events/routes.ts'
import { registerRecordingRoutes } from './modules/recordings/routes.ts'
import { registerUploadRoutes } from './modules/uploads/routes.ts'
import { registerPhotoRoutes } from './modules/photos/routes.ts'
import { registerJournalRoutes } from './modules/journals/routes.ts'
import { registerSearchRoutes } from './modules/search/routes.ts'
import { registerStatsRoutes } from './modules/stats/routes.ts'
import { registerCalendarRoutes } from './modules/calendar/routes.ts'
import { registerUserRoutes } from './modules/users/routes.ts'
import { createGuestGuard } from './modules/demo/guard.ts'
import { registerDemoRoutes, type DemoOptions } from './modules/demo/routes.ts'
import { registerTranscriptionRoutes } from './modules/transcription/routes.ts'
import type { CloudProvider } from './modules/transcription/cloud/provider.ts'
import type { TranscriptionService } from './modules/transcription/service.ts'
import type { Readiness } from './readiness.ts'
import type { Storage } from './storage.ts'

export interface AppDependencies {
  logger: Logger
  readiness: Readiness
  metrics: Metrics
  database: Database
  storage: Storage
  events: Events
  transcription: TranscriptionService
  providers: readonly CloudProvider[]
  /** Largest accepted audio upload in bytes. */
  maxUploadBytes?: number | undefined
  /** Size of one upload part in bytes. */
  uploadPartBytes?: number | undefined
  /** How long a part sender may go quiet before the connection is dropped. */
  uploadPartIdleTimeoutMs?: number | undefined
  uploadPartsPerAddress?: number | undefined
  /** The running version. Tests pass another one. */
  appVersion?: string | undefined
  /** The current time. Tests pass a fixed clock. */
  now?: (() => Date) | undefined
  /** Returns the auth instance, which exists once migrations are done. */
  getAuth: () => Auth
  /** Number of reverse proxies in front of the server. 0 trusts no forwarded headers. */
  trustProxy?: number | undefined
  rateLimitMax?: number | undefined
  /** Asks the worker to delete copies left at cloud providers. */
  queueCloudCleanup?: (() => Promise<void>) | undefined
  /** Queues the job that deletes an unfinished upload. */
  queueUploadExpire?: ((data: UploadExpireJobData, startAfter: Date) => Promise<void>) | undefined
  /** Gives a webm its seek index. Tests replace it to make the step fail. */
  remux?: Remux | undefined
  /** Set on a demo instance. Without it the demo routes answer 404. */
  demo?: DemoOptions | undefined
  webDir?: string | undefined
}

/** The stack without its first lines, which hold the error message. */
const stackFrames = (error: Error) =>
  (error.stack ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trimStart().startsWith('at '))
    .join('\n')

const apiPrefix = '/api/v1'

const turnstileOrigin = 'https://challenges.cloudflare.com'

const assetCacheControl = 'public, max-age=31536000, immutable'

/** Text formats only. Audio, photos and fonts are already compressed, and the event stream must never be buffered. */
const compressibleTypes =
  /^(?:application\/(?:json|javascript|manifest\+json)|text\/(?:html|css|javascript)|image\/svg\+xml)(?:;|$)/i

export async function buildApp({
  logger,
  readiness,
  metrics,
  database,
  storage,
  events,
  transcription,
  providers,
  maxUploadBytes,
  uploadPartBytes,
  uploadPartIdleTimeoutMs,
  uploadPartsPerAddress,
  now,
  appVersion = sharedAppVersion,
  getAuth,
  trustProxy,
  rateLimitMax,
  queueCloudCleanup,
  queueUploadExpire,
  remux,
  demo,
  webDir,
}: AppDependencies) {
  const app = Fastify({
    loggerInstance: logger,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    trustProxy: (_address: string, hop: number) => hop < (trustProxy ?? 0),
    logController: new LogController({ disableRequestLogging: true }),
  })

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id)
  })

  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0]
    const isApi = path === apiPrefix || path?.startsWith(`${apiPrefix}/`)
    if (isApi && !readiness.isMigrated()) {
      return reply
        .code(503)
        .send({ error: { code: 'starting', message: 'The server is starting, try again shortly' } })
    }
    return undefined
  })

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        styleSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(demo
          ? {
              scriptSrc: ["'self'", turnstileOrigin],
              frameSrc: [turnstileOrigin],
            }
          : {}),
      },
    },
  })
  // A client that hung up has no address any more, and nobody is left to answer.
  app.addHook('onRequest', async (request, reply) => {
    if (!request.ip) return reply.hijack()
  })
  await app.register(rateLimit, {
    max: rateLimitMax ?? 300,
    timeWindow: '1 minute',
    allowList: (request) => !request.url.startsWith('/api/'),
    errorResponseBuilder: () => new AppError(429, 'too_many_attempts'),
  })
  await app.register(compress, {
    // brotli first, and cheap enough to run on every request on a small machine
    encodings: ['br', 'gzip'],
    threshold: 1024,
    customTypes: compressibleTypes,
    brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } },
    zlibOptions: { level: 6 },
  })
  const clock = now ?? (() => new Date())
  registerAuthRoutes(app, {
    database,
    getAuth,
    transcription,
    events,
    now: clock,
    appVersion,
    turnstileSiteKey: demo?.turnstileSiteKey,
  })
  registerDemoRoutes(app, {
    database,
    storage,
    events,
    metrics,
    transcription,
    getAuth,
    queueCloudCleanup,
    now: clock,
    appVersion,
    demo,
  })
  registerSettingsRoutes(app, { database })
  const guestGuard = demo ? createGuestGuard({ database, now: clock }) : undefined
  registerEntryRoutes(app, { database, storage, now: clock, guestGuard })
  registerLookbackRoutes(app, { database })
  registerPromptRoutes(app, { database, now: clock })
  registerRecordingRoutes(app, {
    database,
    storage,
    events,
    transcription,
  })
  registerUploadRoutes(app, {
    database,
    storage,
    events,
    transcription,
    now: clock,
    metrics,
    remux: remux ?? remuxForSeeking,
    maxUploadBytes,
    partBytes: uploadPartBytes,
    partIdleTimeoutMs: uploadPartIdleTimeoutMs,
    partsPerAddress: uploadPartsPerAddress,
    queueUploadExpire,
    guestGuard,
  })
  registerPhotoRoutes(app, { database, storage, metrics, guestGuard })
  registerJournalRoutes(app, { database, storage, queueCloudCleanup })
  registerSearchRoutes(app, { database })
  registerUserRoutes(app, { database, storage, events, queueCloudCleanup, appVersion })
  registerStatsRoutes(app, { database })
  registerCalendarRoutes(app, { database, now: clock })
  registerTranscriptionRoutes(app, { transcription, providers })
  registerEventRoutes(app, { events })

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unmatched'
    metrics.httpDuration
      .labels({ method: request.method, route, status_code: reply.statusCode })
      .observe(reply.elapsedTime / 1000)
    request.log.info(
      {
        method: request.method,
        route,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request completed',
    )
  })

  app.setErrorHandler((error: Error & { code?: string; statusCode?: number }, request, reply) => {
    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500
    const code = statusCode >= 500 ? 'internal_error' : (error.code ?? 'bad_request')
    if (statusCode >= 500) {
      request.log.error(
        { code, statusCode, errorName: error.name, stack: stackFrames(error) },
        'request failed',
      )
    } else {
      request.log.warn({ code, statusCode }, 'request failed')
    }
    return reply.code(statusCode).send({
      error: {
        code,
        message: statusCode >= 500 ? 'Internal server error' : 'The request was not accepted',
      },
    })
  })

  app.setNotFoundHandler((request, reply) => {
    const isApi = request.url.split('?')[0]?.startsWith(`${apiPrefix}/`)
    if (webDir && request.method === 'GET' && !isApi) return reply.sendFile('index.html')
    return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } })
  })

  app.get('/healthz', () => healthResponseSchema.parse({ status: 'ok' }))

  app.get('/readyz', async (_request, reply) => {
    const status = await readiness.status()
    return reply.code(status === 'ok' ? 200 : 503).send(readyResponseSchema.parse({ status }))
  })

  if (webDir) {
    const assetsRoot = join(resolve(webDir), 'assets') + sep
    app.register(fastifyStatic, {
      root: webDir,
      cacheControl: false,
      setHeaders: (reply, path) => {
        // files under /assets/ carry a content hash in their name, everything else is revalidated
        reply.header(
          'cache-control',
          resolve(path).startsWith(assetsRoot) ? assetCacheControl : 'no-cache',
        )
      },
    })
  }

  return app
}
