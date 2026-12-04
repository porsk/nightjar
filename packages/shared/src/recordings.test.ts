import { describe, expect, it } from 'vitest'
import {
  liveEventSchema,
  createUploadSchema,
  maxUploadBytes,
  uploadPartBytes,
  uploadPartCount,
  uploadPartRange,
  recordingSchema,
  setTranscriptionSchema,
  failureCodeSchema,
  keyTestResultSchema,
  providerSecretsSchema,
  transcriptionAvailabilitySchema,
  transcriptionStatusSchema,
  updateTranscriptSchema,
} from './recordings.ts'

describe('003-voice-entries: shared schemas', () => {
  it('AC-9: the upload limit is 200 MB', () => {
    expect(maxUploadBytes).toBe(200 * 1024 * 1024)
  })

  it('AC-12: live events are either a recording change or a model change', () => {
    expect(
      liveEventSchema.safeParse({
        type: 'recording.updated',
        entryId: 'e1',
        recordingId: 'r1',
        status: 'done',
      }).success,
    ).toBe(true)
    expect(
      liveEventSchema.safeParse({
        type: 'model.updated',
        state: 'downloading',
        downloadedBytes: 10,
        totalBytes: 100,
        activeEngine: 'm1',
        models: [],
        providers: [],
      }).success,
    ).toBe(true)
    expect(liveEventSchema.safeParse({ type: 'other' }).success).toBe(false)
    expect(
      liveEventSchema.safeParse({
        type: 'recording.updated',
        entryId: 'e1',
        recordingId: 'r1',
        status: 'sleeping',
      }).success,
    ).toBe(false)
  })

  it('AC-11: a recording carries its status and an optional transcript', () => {
    const base = {
      id: 'r1',
      entryId: 'e1',
      status: 'pending',
      durationMs: 1000,
      mimeType: 'audio/webm',
      fileName: 'nightjar-2026-11-26-2130.webm',
      language: 'auto',
      failure: null,
      createdAt: '2026-11-26T20:30:00.000Z',
      transcript: null,
    }
    expect(recordingSchema.safeParse(base).success).toBe(true)
    expect(recordingSchema.safeParse({ ...base, language: 'fr' }).success).toBe(false)
  })

  it('AC-17: an edited transcript is text of limited length', () => {
    expect(updateTranscriptSchema.safeParse({ text: 'new words' }).success).toBe(true)
    expect(updateTranscriptSchema.safeParse({ text: 5 }).success).toBe(false)
    expect(updateTranscriptSchema.safeParse({ text: 'x'.repeat(100_001) }).success).toBe(false)
  })

  it('AC-21: the admin endpoints take only an enabled flag and answer with a state', () => {
    expect(setTranscriptionSchema.safeParse({ enabled: true }).success).toBe(true)
    expect(setTranscriptionSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false)
    expect(
      transcriptionStatusSchema.safeParse({
        enabled: true,
        state: 'ready',
        downloadedBytes: 1,
        totalBytes: 1,
        backlogCount: 0,
        activeEngine: 'm1',
        providers: [],
        usage: [],
        models: [
          {
            id: 'm1',
            state: 'downloaded',
            downloadBytes: 1,
            diskBytes: 1,
            downloadedBytes: 0,
            useWhenReady: false,
            error: null,
          },
        ],
      }).success,
    ).toBe(true)
  })
})

describe('010-cloud-transcription: shared schemas', () => {
  it('AC-4: the key body is one trimmed string of 1 to 512 characters and nothing else', () => {
    expect(providerSecretsSchema.parse({ apiKey: '  abc  ' })).toEqual({ apiKey: 'abc' })
    expect(providerSecretsSchema.safeParse({ apiKey: '' }).success).toBe(false)
    expect(providerSecretsSchema.safeParse({ apiKey: '   ' }).success).toBe(false)
    expect(providerSecretsSchema.safeParse({ apiKey: 'x'.repeat(513) }).success).toBe(false)
    expect(providerSecretsSchema.safeParse({ apiKey: 'x'.repeat(512) }).success).toBe(true)
    expect(providerSecretsSchema.safeParse({ apiKey: 'x', extra: 1 }).success).toBe(false)
  })

  it('AC-7: a key test answers ok, invalid_key or unreachable', () => {
    for (const result of ['ok', 'invalid_key', 'unreachable']) {
      expect(keyTestResultSchema.safeParse({ result }).success).toBe(true)
    }
    expect(keyTestResultSchema.safeParse({ result: 'maybe' }).success).toBe(false)
  })

  it('AC-22: the failure codes are the five from the spec and availability names the engine', () => {
    expect(failureCodeSchema.options).toEqual([
      'api_key_invalid',
      'quota_exceeded',
      'provider_unavailable',
      'timeout',
      'audio_rejected',
    ])
    expect(
      transcriptionAvailabilitySchema.safeParse({
        state: 'ready',
        engine: { id: 'soniox', kind: 'cloud' },
      }).success,
    ).toBe(true)
    expect(transcriptionAvailabilitySchema.safeParse({ state: 'ready' }).success).toBe(false)
  })

  it('AC-13: the status can say a key is needed', () => {
    expect(
      transcriptionStatusSchema.safeParse({
        enabled: true,
        state: 'needs_key',
        downloadedBytes: 0,
        totalBytes: 0,
        backlogCount: 0,
        activeEngine: 'soniox',
        models: [],
        providers: [
          {
            id: 'soniox',
            label: 'Soniox',
            configured: false,
            keyError: 'unreadable',
            pricePerHour: { amount: 0.1, currency: 'USD' },
          },
        ],
        usage: [{ engine: 'soniox', audioMs: 0, estimatedCost: 0 }],
      }).success,
    ).toBe(true)
  })
})

describe('021-chunked-upload: shared upload rules', () => {
  it('AC-1: a 150 MiB file has 19 parts of 8 MiB, the last one shorter', () => {
    expect(uploadPartBytes).toBe(8_388_608)
    expect(uploadPartCount(157_286_400, uploadPartBytes)).toBe(19)
    expect(uploadPartRange(18, 157_286_400, uploadPartBytes)).toEqual({
      start: 18 * uploadPartBytes,
      end: 157_286_400,
    })
  })

  it('AC-3: one byte is one part, exactly one part is one part, one byte more is two', () => {
    expect(uploadPartCount(1, 100)).toBe(1)
    expect(uploadPartCount(100, 100)).toBe(1)
    expect(uploadPartCount(101, 100)).toBe(2)
    expect(uploadPartRange(1, 101, 100)).toEqual({ start: 100, end: 101 })
  })

  it('AC-2: the create body needs a whole positive size, a language and exactly one target', () => {
    const entryId = '5f1d2c1e-3b2a-4c9d-8e7f-0a1b2c3d4e5f'
    const ok = { size: 10, language: 'hu', entryDate: '2026-11-26' }
    expect(createUploadSchema.safeParse(ok).success).toBe(true)
    expect(createUploadSchema.safeParse({ size: 10, language: 'en', entryId }).success).toBe(true)
    for (const bad of [
      { ...ok, size: 0 },
      { ...ok, size: -1 },
      { ...ok, size: 1.5 },
      { size: 10, entryDate: '2026-11-26' },
      { ...ok, entryId },
      { size: 10, language: 'en' },
      { size: 10, language: 'en', entryId, journalId: entryId },
    ]) {
      expect(createUploadSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
  })
})
