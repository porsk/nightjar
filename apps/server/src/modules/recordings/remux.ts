import { open, stat } from 'node:fs/promises'
import { measureDurationMs } from '../../audio/ffmpeg.ts'
import type { Logger } from '../../logger.ts'
import type { Metrics } from '../../metrics.ts'
import type { Storage } from '../../storage.ts'

/** Copies a webm into `output` with its seek index in front. */
export type Remux = (input: string, output: string) => Promise<void>

export interface RemuxDependencies {
  storage: Pick<Storage, 'tempFile'>
  logger: Logger
  metrics: Pick<Metrics, 'audioRemux'>
  remux: Remux
}

/** Temp files of the remux start with this, so a start can sweep what a crash left and nothing else. */
export const remuxPrefix = 'remux-'

/** Stream copy keeps the audio, so the copy is as long as the original, give or take a frame or two. */
export const sameLength = (copyMs: number, originalMs: number) =>
  Math.abs(copyMs - originalMs) <= Math.max(50, originalMs * 0.01)

/**
 * Makes a seekable copy of a webm in the data folder's temp folder, checks that it is as long as the original and
 * writes it to disk. Returns undefined when ffmpeg fails or the copy is wrong, after logging the recording id and
 * nothing else.
 */
export async function remuxToTemp(
  { storage, logger, metrics, remux }: RemuxDependencies,
  source: 'save' | 'backfill',
  input: string,
  recordingId: string,
  durationMs: number,
) {
  const out = await storage.tempFile('webm', remuxPrefix)
  try {
    await remux(input, out.path)
    if (!sameLength(await measureDurationMs(out.path, 'matroska'), durationMs)) {
      throw new Error('the copy has another length')
    }
    const handle = await open(out.path, 'r+')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
    const { size } = await stat(out.path)
    metrics.audioRemux.inc({ source, result: 'ok' })
    return { path: out.path, sizeBytes: size, remove: out.remove }
  } catch {
    await out.remove()
    metrics.audioRemux.inc({ source, result: 'failed' })
    logger.warn(
      { recordingId },
      source === 'save' ? 'recording remux failed' : 'audio backfill failed',
    )
    return undefined
  }
}
