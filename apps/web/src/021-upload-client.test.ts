import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api.ts'
import { FakeXhr, installXhrFake, recording, uploadState } from './test-browser.ts'
import {
  finishUpload,
  maxCompleteRounds,
  retryWaitsSeconds,
  stallMs,
  UploadInterrupted,
  uploadAudio,
} from './upload-client.ts'

type Reply = Response | Error

/** Answers fetch calls from a script: each "METHOD /path" has a list of replies, the last one repeats. */
function scriptedFetch(script: Record<string, Reply[]>) {
  const calls: string[] = []
  const used: Record<string, number> = {}
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${path}`
      calls.push(key)
      const replies = script[key]
      if (!replies) return Promise.reject(new Error(`unexpected request ${key}`))
      const at = Math.min(used[key] ?? 0, replies.length - 1)
      used[key] = (used[key] ?? 0) + 1
      const reply = replies[at]
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply?.clone())
    }),
  )
  return calls
}

const ok = (body: unknown, status = 200) => Response.json(body, { status })
const refused = (status: number, code: string) =>
  Response.json({ error: { code, message: 'x' } }, { status })
const offline = new TypeError('Failed to fetch')

const threeParts = uploadState({ size: 2500, partSize: 1000, partCount: 3 })
const target = { language: 'en' as const, entryDate: '2026-11-26' }
const file = () => new Blob([new Uint8Array(2500)])
const done = uploadState({
  ...threeParts,
  status: 'done',
  recordingId: 'r1',
  entryId: 'e1',
})

const settle = () => vi.advanceTimersByTimeAsync(0)

async function answer(index: number, status = 204) {
  FakeXhr.instances[index]?.respond(
    status,
    status < 300 ? undefined : { error: { code: 'internal_error', message: 'x' } },
  )
  await settle()
}

describe('021-chunked-upload: upload client', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    installXhrFake()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-20: a failed part waits 1, 2, 4, 8, 15, 30, 30 and 30 seconds, then the upload is cut off', async () => {
    expect(retryWaitsSeconds).toEqual([1, 2, 4, 8, 15, 30, 30, 30])
    scriptedFetch({ 'POST /api/v1/uploads': [ok(threeParts, 201)] })
    const attempts: number[] = []
    const result = uploadAudio(file(), target, {
      onRetrying: (attempt) => attempts.push(attempt),
    }).catch((error: unknown) => error)
    await settle()
    expect(FakeXhr.instances).toHaveLength(1)
    await answer(0)
    expect(FakeXhr.instances).toHaveLength(2)

    for (const [index, wait] of retryWaitsSeconds.entries()) {
      await answer(1 + index, 503)
      expect(attempts.at(-1)).toBe(index + 1)
      await vi.advanceTimersByTimeAsync(wait * 1000 - 1)
      expect(FakeXhr.instances, `before wait ${String(wait)} s`).toHaveLength(2 + index)
      await vi.advanceTimersByTimeAsync(1)
      expect(FakeXhr.instances, `after wait ${String(wait)} s`).toHaveLength(3 + index)
    }
    await answer(9, 503)
    const error = await result
    expect(error).toBeInstanceOf(UploadInterrupted)
    expect((error as UploadInterrupted).uploadId).toBe('u1')
    expect(FakeXhr.instances.filter((xhr) => xhr.url.endsWith('/parts/0'))).toHaveLength(1)
  })

  it('AC-20: a part with no progress for 30 seconds counts as a failed try', async () => {
    scriptedFetch({ 'POST /api/v1/uploads': [ok(threeParts, 201)] })
    const attempts: number[] = []
    void uploadAudio(file(), target, { onRetrying: (attempt) => attempts.push(attempt) })
    await settle()
    FakeXhr.instances[0]?.progress(100, 1000)
    await vi.advanceTimersByTimeAsync(stallMs - 1)
    expect(FakeXhr.instances[0]?.aborted).toBe(false)
    FakeXhr.instances[0]?.progress(200, 1000)
    await vi.advanceTimersByTimeAsync(stallMs - 1)
    expect(FakeXhr.instances[0]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeXhr.instances[0]?.aborted).toBe(true)
    expect(attempts).toEqual([1])
    await vi.advanceTimersByTimeAsync(1000)
    expect(FakeXhr.instances).toHaveLength(2)
    expect(FakeXhr.instances[1]?.url).toBe('/api/v1/uploads/u1/parts/0')
  })

  it('AC-20: a part that gets through starts the waits again from 1 second', async () => {
    scriptedFetch({ 'POST /api/v1/uploads': [ok(threeParts, 201)] })
    void uploadAudio(file(), target, {})
    await settle()
    await answer(0, 503)
    await vi.advanceTimersByTimeAsync(1000)
    await answer(1, 503)
    await vi.advanceTimersByTimeAsync(2000)
    await answer(2)
    expect(FakeXhr.instances).toHaveLength(4)
    await answer(3, 429)
    await vi.advanceTimersByTimeAsync(999)
    expect(FakeXhr.instances).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeXhr.instances).toHaveLength(5)
    expect(FakeXhr.instances[4]?.url).toBe('/api/v1/uploads/u1/parts/1')
  })

  it('AC-20: parts go up one at a time, in order, as raw bytes, with progress in bytes', async () => {
    scriptedFetch({
      'POST /api/v1/uploads': [ok(threeParts, 201)],
      'POST /api/v1/uploads/u1/complete': [ok(recording(), 201)],
    })
    const progress: [number, number][] = []
    const result = uploadAudio(file(), target, { onProgress: (a, b) => progress.push([a, b]) })
    await settle()
    expect(FakeXhr.instances).toHaveLength(1)
    expect(FakeXhr.instances[0]?.method).toBe('PUT')
    expect(FakeXhr.instances[0]?.headers['content-type']).toBe('application/octet-stream')
    expect((FakeXhr.instances[0]?.body as Blob).size).toBe(1000)
    FakeXhr.instances[0]?.progress(400, 1000)
    expect(progress.at(-1)).toEqual([400, 2500])
    await answer(0)
    expect(progress.at(-1)).toEqual([1000, 2500])
    await answer(1)
    expect((FakeXhr.instances[2]?.body as Blob).size).toBe(500)
    await answer(2)
    expect(await result).toEqual({ recordingId: 'r1', entryId: 'e1' })
    expect(progress.at(-1)).toEqual([2500, 2500])
  })

  it('AC-20: another 4xx answer ends the upload at once', async () => {
    scriptedFetch({ 'POST /api/v1/uploads': [ok(threeParts, 201)] })
    const result = uploadAudio(file(), target, {}).catch((error: unknown) => error)
    await settle()
    FakeXhr.instances[0]?.respond(400, { error: { code: 'part_size_mismatch', message: 'x' } })
    const error = await result
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('part_size_mismatch')
    expect(FakeXhr.instances).toHaveLength(1)
  })

  it('AC-24: cancelling aborts the part in flight and stops the waits', async () => {
    scriptedFetch({ 'POST /api/v1/uploads': [ok(threeParts, 201)] })
    const controller = new AbortController()
    const result = uploadAudio(file(), target, { signal: controller.signal }).catch(
      (error: unknown) => error,
    )
    await settle()
    controller.abort()
    const error = await result
    expect(error).toBeInstanceOf(DOMException)
    expect(FakeXhr.instances[0]?.aborted).toBe(true)

    const second = new AbortController()
    const waiting = uploadAudio(file(), target, { signal: second.signal }).catch(
      (caught: unknown) => caught,
    )
    await settle()
    await answer(1, 503)
    second.abort()
    expect(await waiting).toBeInstanceOf(DOMException)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeXhr.instances).toHaveLength(2)
  })

  it('AC-21: with an upload id it asks first and sends only the missing parts', async () => {
    const calls = scriptedFetch({
      'GET /api/v1/uploads/u1': [ok({ ...threeParts, received: [0, 1] })],
      'POST /api/v1/uploads/u1/complete': [ok(recording(), 201)],
    })
    const progress: number[] = []
    const result = uploadAudio(file(), target, {
      uploadId: 'u1',
      onProgress: (done) => progress.push(done),
    })
    await settle()
    expect(progress[0]).toBe(2000)
    expect(FakeXhr.instances).toHaveLength(1)
    expect(FakeXhr.instances[0]?.url).toBe('/api/v1/uploads/u1/parts/2')
    await answer(0)
    await result
    expect(calls).toEqual(['GET /api/v1/uploads/u1', 'POST /api/v1/uploads/u1/complete'])
  })

  it('AC-21: a made-up upload id answers 404 and nothing is sent; a finished one resolves', async () => {
    scriptedFetch({ 'GET /api/v1/uploads/u1': [refused(404, 'upload_not_found')] })
    const result = uploadAudio(file(), target, { uploadId: 'u1' }).catch((error: unknown) => error)
    await settle()
    expect(((await result) as ApiError).status).toBe(404)
    expect(FakeXhr.instances).toHaveLength(0)

    scriptedFetch({ 'GET /api/v1/uploads/u1': [ok(done)] })
    const finished = uploadAudio(file(), target, { uploadId: 'u1' })
    await settle()
    expect(await finished).toEqual({ recordingId: 'r1', entryId: 'e1' })
    expect(FakeXhr.instances).toHaveLength(0)
  })

  it('AC-26: a lost complete answer is recovered by asking the upload every 2 seconds', async () => {
    const calls = scriptedFetch({
      'GET /api/v1/uploads/u1': [offline, ok({ ...threeParts, status: 'joining' }), ok(done)],
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [offline],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {})
    await settle()
    await answer(0)
    expect(calls.filter((call) => call.startsWith('GET'))).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1999)
    expect(calls.filter((call) => call.startsWith('GET'))).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.filter((call) => call.startsWith('GET'))).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toEqual({ recordingId: 'r1', entryId: 'e1' })
    expect(calls.filter((call) => call.endsWith('/complete'))).toHaveLength(1)
  })

  it('AC-26: a busy server or a 5xx is waited for, and a failed upload ends with its error', async () => {
    scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [refused(409, 'upload_busy')],
      'GET /api/v1/uploads/u1': [
        ok({ ...threeParts, status: 'failed', error: 'unsupported_audio' }),
      ],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {}).catch(
      (error: unknown) => error,
    )
    await settle()
    await answer(0)
    await vi.advanceTimersByTimeAsync(2000)
    const error = await result
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 415, code: 'unsupported_audio' })
  })

  it('AC-26: a server that went back to receiving gets another complete, after its missing parts', async () => {
    const calls = scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [refused(502, 'x'), ok(recording(), 201)],
      'GET /api/v1/uploads/u1': [ok({ ...threeParts, size: 100, partCount: 1, received: [0] })],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {})
    await settle()
    await answer(0)
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toEqual({ recordingId: 'r1', entryId: 'e1' })
    expect(calls.filter((call) => call.endsWith('/complete'))).toHaveLength(2)
    expect(FakeXhr.instances).toHaveLength(1)
  })

  it('AC-26: parts_missing sends what is missing and completes again', async () => {
    const calls = scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [refused(409, 'parts_missing'), ok(recording(), 201)],
      'GET /api/v1/uploads/u1': [ok({ ...threeParts, size: 100, partCount: 1, received: [] })],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {})
    await settle()
    await answer(0)
    await settle()
    expect(FakeXhr.instances).toHaveLength(2)
    await answer(1)
    expect(await result).toEqual({ recordingId: 'r1', entryId: 'e1' })
    expect(calls.filter((call) => call.endsWith('/complete'))).toHaveLength(2)
  })

  it('AC-26: after 10 minutes of waiting the upload is cut off instead of waiting for ever', async () => {
    scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [offline],
      'GET /api/v1/uploads/u1': [offline],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {}).catch(
      (error: unknown) => error,
    )
    await settle()
    await answer(0)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 2000)
    expect(await result).toBeInstanceOf(UploadInterrupted)
  })

  it('AC-26: a refusal at complete (415) ends the upload with that error', async () => {
    scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [refused(415, 'unsupported_audio')],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {}).catch(
      (error: unknown) => error,
    )
    await settle()
    await answer(0)
    expect(await result).toMatchObject({ status: 415, code: 'unsupported_audio' })
  })

  it('AC-32: a complete that keeps failing with a server error is given up after three rounds', async () => {
    expect(maxCompleteRounds).toBe(3)
    const calls = scriptedFetch({
      'POST /api/v1/uploads': [ok(uploadState({ size: 100, partSize: 1000, partCount: 1 }), 201)],
      'POST /api/v1/uploads/u1/complete': [refused(502, 'x')],
      'GET /api/v1/uploads/u1': [ok({ ...threeParts, size: 100, partCount: 1, received: [0] })],
    })
    const result = uploadAudio(new Blob([new Uint8Array(100)]), target, {}).catch(
      (error: unknown) => error,
    )
    await settle()
    await answer(0)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(2000)
    const error = await result
    expect(error).toBeInstanceOf(UploadInterrupted)
    expect(calls.filter((call) => call.endsWith('/complete'))).toHaveLength(3)
    expect(FakeXhr.instances).toHaveLength(1)
  })

  it('AC-24: cancelling while the upload is being created deletes it and sends nothing', async () => {
    const calls = scriptedFetch({
      'POST /api/v1/uploads': [ok(threeParts, 201)],
      'DELETE /api/v1/uploads/u1': [ok({})],
    })
    const controller = new AbortController()
    const created = vi.fn()
    const result = uploadAudio(file(), target, {
      signal: controller.signal,
      onCreated: created,
    }).catch((error: unknown) => error)
    controller.abort()
    expect(await result).toBeInstanceOf(DOMException)
    await settle()
    expect(created).not.toHaveBeenCalled()
    expect(calls).toContain('DELETE /api/v1/uploads/u1')
    expect(FakeXhr.instances).toHaveLength(0)
  })

  it('AC-21: finishing an upload that has every part completes it without sending parts', async () => {
    const calls = scriptedFetch({
      'GET /api/v1/uploads/u1': [ok({ ...threeParts, received: [0, 1, 2], status: 'joining' })],
      'POST /api/v1/uploads/u1/complete': [refused(409, 'upload_busy'), ok(recording(), 201)],
    })
    void finishUpload('u1')
    await settle()
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls.filter((call) => call.endsWith('/complete'))).toHaveLength(1)
    expect(FakeXhr.instances).toHaveLength(0)

    scriptedFetch({ 'GET /api/v1/uploads/u1': [ok({ ...threeParts, received: [0] })] })
    const partial = finishUpload('u1').catch((error: unknown) => error)
    await settle()
    expect(await partial).toBeInstanceOf(UploadInterrupted)
  })

  it('AC-16: the create call sends sizes, language and day, and never a file name', async () => {
    const calls: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string, init?: RequestInit) => {
        calls.push([path, init?.body])
        return Promise.resolve(ok(done, path.endsWith('/uploads') ? 201 : 200))
      }),
    )
    const named = new File([new Uint8Array(2500)], 'ZQX-PRIVATE-7781.m4a')
    const result = uploadAudio(named, { ...target, journalId: 'j1' }, {})
    await settle()
    await result
    expect(calls[0]).toEqual([
      '/api/v1/uploads',
      JSON.stringify({ size: 2500, language: 'en', entryDate: '2026-11-26', journalId: 'j1' }),
    ])
    expect(JSON.stringify(calls)).not.toContain('ZQX')
  })
})
