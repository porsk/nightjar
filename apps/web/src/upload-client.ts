import { errorResponseSchema, type EntryLanguage } from '@nightjar/shared'
import {
  uploadPartRange,
  uploadSchema,
  recordingSchema,
  type Upload,
} from '@nightjar/shared/recordings'
import { ApiError, parse, request } from './api.ts'

/** Seconds to wait before each new try of a part. After the last one the upload is cut off. */
export const retryWaitsSeconds = [1, 2, 4, 8, 15, 30, 30, 30]

/** A part that sends nothing for this long counts as a failed try. */
export const stallMs = 30_000

const pollMs = 2000
const pollGiveUpMs = 10 * 60 * 1000

export interface UploadTarget {
  language: EntryLanguage
  /** Adds to this entry. Without it a new entry is made for `entryDate`. */
  entryId?: string | undefined
  entryDate?: string | undefined
  /** The journal of a new entry. Not allowed with `entryId`. */
  journalId?: string | undefined
  /** The daily question this recording answers. Only with `entryDate`. */
  promptText?: string | undefined
}

export interface UploadAudioOptions {
  /** Bytes that are up, and the size of the file. */
  onProgress?: (done: number, total: number) => void
  /** The number of the try that comes next, or 0 when the connection is back. */
  onRetrying?: (attempt: number) => void
  /** Every part is up and the server is checking the file. */
  onFinishing?: () => void
  /** The server made the upload. */
  onCreated?: (upload: Upload) => void
  signal?: AbortSignal | undefined
  /** Carries on with this upload instead of making a new one. */
  uploadId?: string | undefined
}

/** The tries ran out. What reached the server stays, and the upload can be carried on. */
export class UploadInterrupted extends Error {
  readonly uploadId: string

  constructor(uploadId: string) {
    super('upload interrupted')
    this.uploadId = uploadId
  }
}

const abortError = () => new DOMException('Upload cancelled', 'AbortError')

const failureStatus: Record<string, number> = {
  unsupported_audio: 415,
  recording_too_long: 413,
  entry_not_found: 404,
  journal_not_found: 404,
}

/** Waits, or rejects when the upload is cancelled. */
function sleep(milliseconds: number, signal: AbortSignal | undefined) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const done = () => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    const timer = setTimeout(done, milliseconds)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** A request that cannot reach the server is an `ApiError` with status 0, like a failed part. */
async function call(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: object,
  signal?: AbortSignal,
) {
  if (signal?.aborted) throw abortError()
  try {
    return await request(method, path, body)
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(0, 'network')
  }
}

const uploadPath = (id: string) => `/api/v1/uploads/${id}`

export const fetchUpload = async (id: string, signal?: AbortSignal) =>
  parse(uploadSchema, await call('GET', uploadPath(id), undefined, signal))

/** Asks the server to forget an upload. Failures are ignored: it expires by itself. */
export async function discardUpload(id: string) {
  await call('DELETE', uploadPath(id)).catch(() => undefined)
}

/** One part with XMLHttpRequest, because `fetch` cannot report upload progress or notice a stall. */
function sendPart(
  url: string,
  body: Blob,
  onBytes: (loaded: number) => void,
  signal: AbortSignal | undefined,
) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const xhr = new XMLHttpRequest()
    let settled = false
    let stall: ReturnType<typeof setTimeout> | undefined
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(stall)
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const armStall = () => {
      clearTimeout(stall)
      stall = setTimeout(() => {
        finish(() => {
          reject(new ApiError(0, 'stalled'))
        })
        xhr.abort()
      }, stallMs)
    }
    const onAbort = () => {
      finish(() => {
        reject(abortError())
      })
      xhr.abort()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    xhr.open('PUT', url)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.upload.onprogress = (event) => {
      armStall()
      if (event.lengthComputable) onBytes(event.loaded)
    }
    xhr.onerror = () => {
      finish(() => {
        reject(new ApiError(0, 'network'))
      })
    }
    xhr.onabort = () => {
      finish(() => {
        reject(new ApiError(0, 'network'))
      })
    }
    xhr.onload = () => {
      finish(() => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve()
          return
        }
        let code = 'unknown'
        try {
          const parsed = errorResponseSchema.safeParse(JSON.parse(xhr.responseText))
          if (parsed.success) code = parsed.data.error.code
        } catch {
          // an answer that is not JSON, like a proxy page
        }
        reject(new ApiError(xhr.status, code))
      })
    }
    armStall()
    xhr.send(body)
  })
}

const canTryAgain = (error: unknown) =>
  error instanceof ApiError && (error.status === 0 || error.status === 429 || error.status >= 500)

/**
 * Uploads audio in parts and makes it a recording. Failed parts are tried again by themselves, then
 * the upload is cut off (`UploadInterrupted`) and can be carried on with the same `uploadId`.
 */
export function uploadAudio(
  blob: Blob,
  target: UploadTarget,
  options: UploadAudioOptions = {},
): Promise<{ recordingId: string; entryId: string }> {
  return transfer(blob, target, options)
}

/** Finishes an upload whose parts are all on the server, for a page that was reloaded while it was joining. */
export function finishUpload(
  uploadId: string,
  options: Omit<UploadAudioOptions, 'uploadId' | 'onCreated'> = {},
): Promise<{ recordingId: string; entryId: string }> {
  return transfer(undefined, { language: 'en' }, { ...options, uploadId })
}

/** How many times complete may end in a server error and a `receiving` upload before the upload is cut off. */
export const maxCompleteRounds = 3

async function transfer(
  blob: Blob | undefined,
  target: UploadTarget,
  options: UploadAudioOptions,
): Promise<{ recordingId: string; entryId: string }> {
  const { signal, onProgress, onRetrying, onFinishing } = options
  let upload: Upload
  if (options.uploadId) {
    try {
      upload = await fetchUpload(options.uploadId, signal)
    } catch (error) {
      if (canTryAgain(error)) throw new UploadInterrupted(options.uploadId)
      throw error
    }
  } else if (blob) {
    upload = parse(
      uploadSchema,
      await call(
        'POST',
        '/api/v1/uploads',
        {
          size: blob.size,
          language: target.language,
          ...(target.entryId ? { entryId: target.entryId } : {}),
          ...(target.entryDate ? { entryDate: target.entryDate } : {}),
          ...(target.journalId ? { journalId: target.journalId } : {}),
          ...(target.promptText ? { promptText: target.promptText } : {}),
        },
        signal,
      ),
    )
    if (signal?.aborted) {
      void discardUpload(upload.id)
      throw abortError()
    }
    options.onCreated?.(upload)
  } else {
    throw new Error('nothing to upload')
  }
  const id = upload.id

  const settled = (current: Upload) => {
    if (current.status === 'done') {
      if (!current.recordingId || !current.entryId) throw new ApiError(404, 'recording_not_found')
      return { recordingId: current.recordingId, entryId: current.entryId }
    }
    if (current.status === 'failed') {
      const code = current.error ?? 'unknown'
      throw new ApiError(failureStatus[code] ?? 500, code)
    }
    return undefined
  }
  const finished = settled(upload)
  if (finished) return finished

  const lengthOf = (n: number) => {
    const range = uploadPartRange(n, upload.size, upload.partSize)
    return range.end - range.start
  }

  const sendMissing = async (current: Upload) => {
    const have = new Set(current.received)
    let done = current.received.reduce((sum, n) => sum + lengthOf(n), 0)
    onProgress?.(done, upload.size)
    for (let n = 0; n < upload.partCount; n++) {
      if (have.has(n)) continue
      if (!blob) throw new UploadInterrupted(id)
      const range = uploadPartRange(n, upload.size, upload.partSize)
      for (let attempt = 0; ; attempt++) {
        try {
          await sendPart(
            `${uploadPath(id)}/parts/${String(n)}`,
            blob.slice(range.start, range.end),
            (loaded) => onProgress?.(done + loaded, upload.size),
            signal,
          )
          break
        } catch (error) {
          if (!canTryAgain(error)) throw error
          const wait = retryWaitsSeconds[attempt]
          if (wait === undefined) throw new UploadInterrupted(id)
          onRetrying?.(attempt + 1)
          await sleep(wait * 1000, signal)
        }
      }
      onRetrying?.(0)
      done += range.end - range.start
      onProgress?.(done, upload.size)
    }
  }

  /** Asks about the upload every 2 seconds until it is done, failed or ready for another complete. */
  const waitForServer = async () => {
    const deadline = Date.now() + pollGiveUpMs
    while (Date.now() < deadline) {
      await sleep(pollMs, signal)
      let current: Upload
      try {
        current = await fetchUpload(id, signal)
      } catch (error) {
        if (canTryAgain(error)) continue
        throw error
      }
      const result = settled(current)
      if (result) return result
      if (current.status === 'receiving') return current
    }
    throw new UploadInterrupted(id)
  }

  let current = upload
  let failedRounds = 0
  for (;;) {
    await sendMissing(current)
    onFinishing?.()
    try {
      const recording = parse(
        recordingSchema,
        await call('POST', `${uploadPath(id)}/complete`, undefined, signal),
      )
      return { recordingId: recording.id, entryId: recording.entryId }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.status === 409 && error.code === 'parts_missing') {
        current = await fetchUpload(id, signal)
        continue
      }
      if (error.status === 409 && error.code === 'upload_busy') {
        // another complete is joining the parts: wait for it
      } else if (!canTryAgain(error)) {
        throw error
      }
    }
    const result = await waitForServer()
    if (!('received' in result)) return result
    if (++failedRounds >= maxCompleteRounds) throw new UploadInterrupted(id)
    current = result
  }
}
