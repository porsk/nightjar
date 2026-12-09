import {
  audioBackfillQueue,
  cleanupQueue,
  demoCleanupQueue,
  transcribeQueue,
  uploadExpireQueue,
  wordCountBackfillQueue,
  type CleanupJob,
  type Jobs,
  type TranscribeJob,
  type UploadExpireJob,
} from './jobs.ts'
import type { Logger } from './logger.ts'
import type { Metrics } from './metrics.ts'

interface Dependencies {
  logger: Logger
  jobs: Jobs
  metrics: Metrics
  transcribe: (job: TranscribeJob) => Promise<void>
  cleanup: (job: CleanupJob) => Promise<void>
  expireUpload: (job: UploadExpireJob) => Promise<void>
  audioBackfill: () => Promise<void>
  wordCountBackfill: () => Promise<void>
  /** Only on a demo instance. */
  demoCleanup?: (() => Promise<void>) | undefined
}

/** Entry point for background jobs. Runs in the same process as the web server for now. */
export async function startWorker({
  logger,
  jobs,
  metrics,
  transcribe,
  cleanup,
  expireUpload,
  audioBackfill,
  wordCountBackfill,
  demoCleanup,
}: Dependencies) {
  await jobs.start()
  metrics.setQueueDepthSource(jobs.queueDepths)
  await jobs.boss.work<TranscribeJob['data']>(
    transcribeQueue,
    { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
    async ([job]) => {
      if (job) await transcribe(job as TranscribeJob)
    },
  )
  await jobs.boss.work<CleanupJob['data']>(
    cleanupQueue,
    { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
    async ([job]) => {
      if (job) await cleanup(job as CleanupJob)
    },
  )
  await jobs.boss.work<UploadExpireJob['data']>(
    uploadExpireQueue,
    { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
    async ([job]) => {
      if (job) await expireUpload(job as UploadExpireJob)
    },
  )
  await jobs.boss.work(
    audioBackfillQueue,
    { batchSize: 1, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
    async () => {
      await audioBackfill()
    },
  )
  await jobs.boss.work(
    wordCountBackfillQueue,
    { batchSize: 1, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
    async () => {
      await wordCountBackfill()
    },
  )
  if (demoCleanup) {
    await jobs.boss.work(
      demoCleanupQueue,
      { batchSize: 1, pollingIntervalSeconds: jobs.pollingIntervalSeconds },
      async () => {
        await demoCleanup()
      },
    )
    await jobs.startDemoCleanup()
  }
  await jobs.enqueueCloudCleanup()
  await jobs.enqueueAudioBackfill()
  await jobs.enqueueWordCountBackfill()
  logger.info('worker started')
  return { stop: () => jobs.stop() }
}
