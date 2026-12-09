import { PgBoss, type JobWithMetadata } from 'pg-boss'
import type { Logger } from './logger.ts'

export const transcribeQueue = 'transcribe'

export const cleanupQueue = 'cloud-cleanup'

export const uploadExpireQueue = 'upload-expire'

export const audioBackfillQueue = 'audio-backfill'

export const wordCountBackfillQueue = 'word-count-backfill'

export const demoCleanupQueue = 'demo-cleanup'

export interface UploadExpireJobData {
  userId: string
  uploadId: string
}

export type UploadExpireJob = JobWithMetadata<UploadExpireJobData>

/** A job that runs longer than this many seconds per second of audio, or this floor, counts as stuck. */
const expiryPerAudioSecond = 5
export const minExpirySeconds = 1800

/** Seconds a job may run for a recording of this length. */
export const expiryFor = (durationMs: number) =>
  Math.max(minExpirySeconds, Math.ceil((durationMs / 1000) * expiryPerAudioSecond))

export interface TranscribeJobData {
  userId: string
  recordingId: string
  /** The request that queued the job, so its log lines can be followed into the worker. */
  requestId?: string | undefined
  /** Replace the transcript even when the user edited it. */
  replaceEdited?: boolean
}

export type TranscribeJob = JobWithMetadata<TranscribeJobData>

export const cleanupRetryLimit = 3

export type CleanupJob = JobWithMetadata<Record<string, never>>

export interface JobsOptions {
  retryLimit?: number
  retryDelaySeconds?: number
  cleanupRetryDelaySeconds?: number
  pollingIntervalSeconds?: number
}

/** The queue, backed by Postgres. Web code only queues, the worker takes jobs. */
export function createJobs(databaseUrl: string, logger: Logger, options: JobsOptions = {}) {
  const boss = new PgBoss({ connectionString: databaseUrl, max: 4, schedule: false })
  boss.on('error', (error) => {
    logger.error({ errorName: error.name }, 'job system error')
  })

  return {
    boss,
    pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2,

    start: async () => {
      await boss.start()
      await boss.createQueue(transcribeQueue, {
        policy: 'short',
        retryLimit: options.retryLimit ?? 2,
        retryDelay: options.retryDelaySeconds ?? 30,
        expireInSeconds: 6 * 60 * 60,
      })
      await boss.createQueue(cleanupQueue, {
        policy: 'short',
        retryLimit: cleanupRetryLimit,
        retryDelay: options.cleanupRetryDelaySeconds ?? 60,
        retryBackoff: true,
        expireInSeconds: 15 * 60,
      })
      await boss.createQueue(uploadExpireQueue, {
        policy: 'short',
        retryLimit: 3,
        retryDelay: 600,
      })
      await boss.createQueue(audioBackfillQueue, {
        policy: 'short',
        retryLimit: 0,
        expireInSeconds: 6 * 60 * 60,
      })
      await boss.createQueue(wordCountBackfillQueue, {
        policy: 'short',
        retryLimit: 0,
        expireInSeconds: 6 * 60 * 60,
      })
      await boss.createQueue(demoCleanupQueue, {
        policy: 'short',
        retryLimit: 5,
        retryDelay: 60,
        retryBackoff: true,
        expireInSeconds: 15 * 60,
      })
    },

    stop: () => boss.stop({ graceful: true, timeout: 10_000 }),

    /** A recording that is already queued is not queued twice: then there is no new job and this returns null. */
    enqueueTranscription: async (data: TranscribeJobData, durationMs: number) =>
      boss.send(transcribeQueue, data, {
        singletonKey: data.recordingId,
        expireInSeconds: expiryFor(durationMs),
      }),

    /** Deletes copies left at cloud providers. The queue holds at most one waiting job. */
    enqueueCloudCleanup: async () => {
      await boss.send(cleanupQueue, {})
    },

    /** Queued at every start. Two of them never run at once. */
    enqueueAudioBackfill: async () => {
      await boss.send(audioBackfillQueue, {}, { singletonKey: audioBackfillQueue })
    },

    /** Queued at every start. Two of them never run at once. */
    enqueueWordCountBackfill: async () => {
      await boss.send(wordCountBackfillQueue, {}, { singletonKey: wordCountBackfillQueue })
    },

    /** Runs the demo cleanup at `startAfter`. The queue holds at most one waiting run. */
    enqueueDemoCleanup: async (startAfter: Date) => {
      await boss.send(demoCleanupQueue, {}, { startAfter, singletonKey: demoCleanupQueue })
    },

    /** At start: drops a run that was waiting from before the restart, so the cleanup runs right away. */
    startDemoCleanup: async () => {
      await boss.deleteQueuedJobs(demoCleanupQueue)
      await boss.send(demoCleanupQueue, {}, { singletonKey: demoCleanupQueue })
    },

    /** Deletes an unfinished upload at `startAfter`. The delayed job lives in Postgres, so it survives restarts. */
    enqueueUploadExpire: async (data: UploadExpireJobData, startAfter: Date) => {
      await boss.send(uploadExpireQueue, data, {
        startAfter,
        singletonKey: data.uploadId,
      })
    },

    /** Jobs that are waiting to run, per queue. Read from the job table, so it is never behind. */
    queueDepths: async (): Promise<Record<string, number>> => {
      const waiting = await boss.findJobs(transcribeQueue, { queued: true, limit: 1000 })
      return { [transcribeQueue]: waiting.length }
    },

    /** Whether a job for this recording is waiting, being retried or running. */
    hasTranscriptionJob: async (recordingId: string) => {
      const found = await boss.findJobs(transcribeQueue, { key: recordingId })
      return found.some((job) => ['created', 'retry', 'active'].includes(job.state))
    },

    hasQueuedJobs: async () =>
      (await boss.findJobs(transcribeQueue, { queued: true, limit: 1 })).length > 0,
  }
}

export type Jobs = ReturnType<typeof createJobs>
