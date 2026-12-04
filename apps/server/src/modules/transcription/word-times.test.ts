import { describe, expect, it } from 'vitest'
import { createFakeTranscriber } from './fake-transcriber.ts'
import { piecesFromUtterances } from './cloud/gladia.ts'
import { piecesFromTokens } from './cloud/soniox.ts'
import {
  estimateWordTimes,
  evenWordTimes,
  realignWordTimes,
  storableWordTimes,
  timesFromPieces,
} from './word-times.ts'

const pairs = (times: number[] | null) =>
  times
    ? Array.from({ length: times.length / 2 }, (_, i) => [times[i * 2], times[i * 2 + 1]])
    : null

const holdsRules = (times: number[], words: number, duration: number) => {
  expect(times).toHaveLength(words * 2)
  for (let i = 0; i < words; i++) {
    const start = times[i * 2] ?? -1
    const end = times[i * 2 + 1] ?? -1
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeLessThanOrEqual(duration)
    expect(start).toBeLessThanOrEqual(end)
    if (i > 0) expect(start).toBeGreaterThanOrEqual(times[i * 2 - 2] ?? 0)
  }
}

describe('019-word-playback: word times', () => {
  it('AC-1: the fake transcriber spreads the words over the audio, or returns null or the given array', async () => {
    const signal = new AbortController().signal
    const audio = {
      path: 'x',
      extension: 'wav' as const,
      durationMs: 10_000,
      recordingId: 'r',
      userId: 'u',
    }
    const make = (options = {}) =>
      createFakeTranscriber(options).factory('model').transcribe(audio, 'en', signal)
    const result = await make()
    holdsRules(result.wordTimes ?? [], result.text.split(' ').length, 10_000)
    expect((await make({ wordTimes: null })).wordTimes).toBeNull()
    expect((await make({ wordTimes: [1, 2] })).wordTimes).toEqual([1, 2])
  })

  it('AC-2: Soniox sub-word tokens give each word the start of its first token and the end of its last', () => {
    const pieces = piecesFromTokens([
      { text: ' Ma', start_ms: 0, end_ms: 100 },
      { text: ' reg', start_ms: 200, end_ms: 300 },
      { text: 'gel', start_ms: 300, end_ms: 450 },
      { text: ' ko', start_ms: 500, end_ms: 600 },
      { text: 'rán', start_ms: 600, end_ms: 700 },
      { text: ' kel', start_ms: 800, end_ms: 900 },
      { text: 'tem.', start_ms: 900, end_ms: 1000 },
    ])
    expect(pairs(timesFromPieces('Ma reggel korán keltem.', pieces, 1000))).toEqual([
      [0, 100],
      [200, 450],
      [500, 700],
      [800, 1000],
    ])
  })

  it('AC-2: a token without times is skipped and its word still gets a time between its neighbours', () => {
    const pieces = piecesFromTokens([
      { text: ' Ma', start_ms: 0, end_ms: 100 },
      { text: ' reggel' },
      { text: ' korán', start_ms: 900, end_ms: 1000 },
    ])
    const times = timesFromPieces('Ma reggel korán', pieces, 1000)
    expect(pairs(times)?.[0]).toEqual([0, 100])
    expect(pairs(times)?.[2]).toEqual([900, 1000])
    const middle = pairs(times)?.[1] ?? []
    expect(middle[0]).toBeGreaterThanOrEqual(100)
    expect(middle[1]).toBeLessThanOrEqual(900)
  })

  it('AC-3: Gladia words in seconds become milliseconds', () => {
    const pieces = piecesFromUtterances([
      {
        words: [
          { word: 'Ma', start: 0.12, end: 0.3 },
          { word: 'reggel', start: 0.4, end: 0.9 },
        ],
      },
    ])
    expect(pairs(timesFromPieces('Ma reggel', pieces, 1000))).toEqual([
      [120, 300],
      [400, 900],
    ])
  })

  it('AC-4: long clips share each segment among its words, short clips cut the pauses out', () => {
    const long = estimateWordTimes({
      text: 'Ma reggel korán keltem.',
      durationMs: 7000,
      whole: false,
      parts: [
        { startMs: 0, endMs: 2000, text: 'Ma reggel' },
        { startMs: 3000, endMs: 6000, text: 'korán keltem.' },
      ],
    })
    const [ma, reggel, koran, keltem] = pairs(long) ?? []
    expect(ma?.[0]).toBeGreaterThanOrEqual(0)
    expect(reggel?.[1]).toBeLessThanOrEqual(2000)
    expect((reggel?.[1] ?? 0) - (reggel?.[0] ?? 0)).toBeGreaterThan((ma?.[1] ?? 0) - (ma?.[0] ?? 0))
    expect(koran?.[0]).toBeGreaterThanOrEqual(3000)
    expect(keltem?.[1]).toBeLessThanOrEqual(6000)

    const spans = [
      { startMs: 0, endMs: 2000, text: '' },
      { startMs: 3000, endMs: 6000, text: '' },
    ]
    const short = estimateWordTimes({
      text: 'Ma reggel korán keltem a lakásban',
      durationMs: 7000,
      whole: true,
      parts: spans,
    })
    for (const [start] of pairs(short) ?? []) {
      expect((start ?? 0) >= 2000 && (start ?? 0) < 3000).toBe(false)
    }
    holdsRules(short ?? [], 6, 7000)

    const none = estimateWordTimes({ text: 'egy ketto', durationMs: 4000, whole: true, parts: [] })
    expect(pairs(none)?.[0]?.[0]).toBe(0)
    expect(pairs(none)?.[1]?.[1]).toBe(4000)
  })

  it('AC-5: text that differs from the vendor pieces still gives every word a time, no pieces give null', () => {
    const pieces = piecesFromTokens([
      { text: ' Ma', start_ms: 0, end_ms: 100 },
      { text: ' reggel,', start_ms: 100, end_ms: 400 },
      { text: ' korán', start_ms: 400, end_ms: 700 },
    ])
    for (const text of ['Ma  reggel, korán', 'Ma reggel. korán keltem még', 'Ma reggel']) {
      const times = timesFromPieces(text, pieces, 1000)
      holdsRules(storableWordTimes(text, times, 1000) ?? [], text.split(/\s+/).length, 1000)
    }
    expect(timesFromPieces('Ma reggel', [], 1000)).toBeNull()
    expect(timesFromPieces('Ma reggel', piecesFromTokens([{ text: 'Ma reggel' }]), 1000)).toBeNull()
  })

  it('AC-6: 50,001 words store null and 50,000 words keep 100,000 numbers', () => {
    const words = (count: number) => Array.from({ length: count }, () => 'a').join(' ')
    expect(
      storableWordTimes(words(50_001), evenWordTimes(words(50_001), 60_000), 60_000),
    ).toBeNull()
    expect(
      storableWordTimes(words(50_000), evenWordTimes(words(50_000), 60_000), 60_000),
    ).toHaveLength(100_000)
    expect(storableWordTimes('', [], 1000)).toBeNull()
  })

  it('AC-9: re-aligning keeps unchanged words, shares a replaced span and fills an insertion gap', () => {
    const old = 'Ma reggel korán keltem a lakásban'
    const times = [0, 100, 200, 400, 500, 700, 800, 1000, 1100, 1150, 1200, 1500]
    const next = realignWordTimes(old, times, 'Ma reggel nagyon korán keltem a Duna-parton', 2000)
    const result = pairs(next) ?? []
    expect(result).toHaveLength(7)
    expect(result[0]).toEqual([0, 100])
    expect(result[1]).toEqual([200, 400])
    expect(result[3]).toEqual([500, 700])
    expect(result[4]).toEqual([800, 1000])
    expect(result[5]).toEqual([1100, 1150])
    expect(result[2]?.[0]).toBeGreaterThanOrEqual(400)
    expect(result[2]?.[1]).toBeLessThanOrEqual(500)
    expect(result[6]).toEqual([1200, 1500])
  })

  it('AC-10: no old times stay null, an empty text is null, a huge change is null', () => {
    expect(realignWordTimes('a b', null, 'a c', 1000)).toBeNull()
    expect(realignWordTimes('a b', [0, 1, 2, 3], '   ', 1000)).toBeNull()
    const before = Array.from({ length: 2500 }, (_, i) => `w${String(i)}`).join(' ')
    const after = Array.from({ length: 2500 }, (_, i) => `x${String(i)}`).join(' ')
    expect(realignWordTimes(before, evenWordTimes(before, 100_000), after, 100_000)).toBeNull()
  })
})
