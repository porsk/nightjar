import { buildApp } from '../../src/app.ts'
import { createDatabase, type Database } from '../../src/database.ts'
import type { UploadExpireJobData } from '../../src/jobs.ts'
import { createLogger } from '../../src/logger.ts'
import { createMetrics } from '../../src/metrics.ts'
import type { Auth } from '../../src/modules/auth/auth.ts'
import { createReadiness } from '../../src/readiness.ts'
import type { Events } from '../../src/events.ts'
import type { DemoOptions } from '../../src/modules/demo/routes.ts'
import type { Remux } from '../../src/modules/recordings/remux.ts'
import type { CloudProvider } from '../../src/modules/transcription/cloud/provider.ts'
import type { TranscriptionService } from '../../src/modules/transcription/service.ts'
import { createStorage, type Storage } from '../../src/storage.ts'
import { captureLogs, type LogCapture } from './log-capture.ts'

/** Stands in where a test does not care about live events and transcription. */
export const inertEvents = {
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  streamsOf: () => 0,
  subscribe: () => () => undefined,
  publishToUser: () => Promise.resolve(),
  publishToAdmins: () => Promise.resolve(),
  publishToEveryone: () => Promise.resolve(),
} satisfies Events

export const inertTranscription = {
  status: () =>
    Promise.resolve({
      enabled: false,
      state: 'off',
      downloadedBytes: 0,
      totalBytes: 0,
      backlogCount: 0,
      activeEngine: 'none',
      models: [],
      providers: [],
      usage: [],
    } as const),
  availability: () =>
    Promise.resolve({ state: 'off', engine: { id: 'none', kind: 'local' } } as const),
  saveSecrets: () => Promise.reject(new Error('inert transcription')),
  removeSecrets: () => Promise.reject(new Error('inert transcription')),
  testKey: () => Promise.reject(new Error('inert transcription')),
  useProvider: () => Promise.reject(new Error('inert transcription')),
  download: () => Promise.reject(new Error('inert transcription')),
  use: () => Promise.reject(new Error('inert transcription')),
  remove: () => Promise.reject(new Error('inert transcription')),
  setEnabled: () => Promise.reject(new Error('inert transcription')),
  initialStatus: () => Promise.resolve('skipped' as const),
  schedule: () => Promise.resolve(),
  transcribeBacklog: () => Promise.resolve(0),
  resume: () => Promise.resolve(),
  releaseHeld: () => Promise.resolve(),
  heldRecordingIds: () => Promise.resolve([]),
  whenIdle: () => Promise.resolve(),
} satisfies TranscriptionService

export async function buildTestApp(
  options: {
    checkDatabase?: () => Promise<void>
    level?: string
    webDir?: string
    database?: Database
    storage?: Storage
    events?: Events
    transcription?: TranscriptionService
    providers?: CloudProvider[]
    maxUploadBytes?: number
    uploadPartBytes?: number
    uploadPartIdleTimeoutMs?: number
    uploadPartsPerAddress?: number
    queueUploadExpire?: (data: UploadExpireJobData, startAfter: Date) => Promise<void>
    capture?: LogCapture
    now?: () => Date
    appVersion?: string
    auth?: Auth
    trustProxy?: number
    rateLimitMax?: number
    queueCloudCleanup?: () => Promise<void>
    remux?: Remux
    demo?: DemoOptions
  } = {},
) {
  const capture = options.capture ?? captureLogs()
  const logger = createLogger({ level: options.level ?? 'debug', stream: capture.stream })
  const readiness = createReadiness(options.checkDatabase ?? (() => Promise.resolve()))
  const metrics = createMetrics()
  const database = options.database ?? createDatabase('postgres://localhost:1/unused', logger)
  const app = await buildApp({
    logger,
    readiness,
    metrics,
    database,
    storage: options.storage ?? createStorage('/unused'),
    events: options.events ?? inertEvents,
    transcription: options.transcription ?? inertTranscription,
    providers: options.providers ?? [],
    maxUploadBytes: options.maxUploadBytes,
    uploadPartBytes: options.uploadPartBytes,
    uploadPartIdleTimeoutMs: options.uploadPartIdleTimeoutMs,
    uploadPartsPerAddress: options.uploadPartsPerAddress,
    queueUploadExpire: options.queueUploadExpire,
    now: options.now,
    appVersion: options.appVersion,
    getAuth: () => {
      if (!options.auth) throw new Error('this test app has no auth')
      return options.auth
    },
    trustProxy: options.trustProxy,
    rateLimitMax: options.rateLimitMax,
    queueCloudCleanup: options.queueCloudCleanup,
    remux: options.remux,
    demo: options.demo,
    webDir: options.webDir,
  })
  return { app, capture, readiness, metrics, logger }
}
