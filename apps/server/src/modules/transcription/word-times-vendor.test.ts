import { describe, expect, it } from 'vitest'
import { evenWordTimes, joinParts, realignWordTimes, timesFromPieces } from './word-times.ts'

describe('019-word-playback: vendor words matched to ours', () => {
  const count = 640
  const plain = Array.from({ length: count }, (_, index) => `szó${String(index)}`)
  const pieceOf = (word: string, index: number) => ({
    text: word,
    startMs: index * 100,
    endMs: index * 100 + 80,
    wordStart: true,
  })

  it('AC-5: commas in the text that the vendor words lack do not shift the words after them', () => {
    const text = plain.map((word, index) => (index % 7 === 3 ? `${word},` : word)).join(' ')
    const times = timesFromPieces(text, plain.map(pieceOf), count * 100)
    expect(times).toHaveLength(count * 2)
    for (const index of [0, 3, 10, 300, 639]) {
      expect(times?.[index * 2]).toBe(index * 100)
      expect(times?.[index * 2 + 1]).toBe(index * 100 + 80)
    }
  })

  it('AC-5: commas the vendor words carry that the text lacks do not shift the words after them', () => {
    const vendor = plain.map((word, index) => (index % 5 === 1 ? `${word},` : word)).map(pieceOf)
    const times = timesFromPieces(plain.join(' '), vendor, count * 100)
    for (const index of [0, 1, 6, 300, 639]) {
      expect(times?.[index * 2]).toBe(index * 100)
    }
  })

  it('AC-5: a word the vendor spelled differently only loses its own time', () => {
    const vendor = plain.map((word, index) => (index === 200 ? 'other' : word)).map(pieceOf)
    const times = timesFromPieces(plain.join(' '), vendor, count * 100)
    expect(times?.[199 * 2]).toBe(19_900)
    expect(times?.[201 * 2]).toBe(20_100)
    expect(times?.[200 * 2]).toBeGreaterThanOrEqual(19_980)
    expect(times?.[200 * 2]).toBeLessThanOrEqual(20_100)
  })

  it('AC-3: a part without pieces makes the whole transcript untimed, with all parts timed it is shifted', () => {
    const piece = (text: string, startMs: number) => [
      { text, startMs, endMs: startMs + 50, wordStart: true },
    ]
    const timedBoth = joinParts(
      [
        { text: 'alpha', startMs: 0, pieces: piece('alpha', 0) },
        { text: 'beta', startMs: 4000, pieces: piece('beta', 10) },
      ],
      8000,
    )
    expect(timedBoth.wordTimes).toEqual([0, 50, 4010, 4060])
    const untimed = joinParts(
      [
        { text: 'alpha', startMs: 0, pieces: piece('alpha', 0) },
        { text: 'beta', startMs: 4000, pieces: [] },
      ],
      8000,
    )
    expect(untimed).toEqual({ text: 'alpha beta', wordTimes: null })
  })
})

describe('019-word-playback: re-alignment cutoff', () => {
  const words = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}${String(index)}`).join(' ')

  it(
    'AC-10: 1,900 replaced words keep times and 2,100 replaced words give null',
    { timeout: 60_000 },
    () => {
      const before = words('a', 2200)
      const times = evenWordTimes(before, 300_000)
      const replace = (count: number) =>
        `${words('b', count)} ${before.split(' ').slice(count).join(' ')}`
      expect(realignWordTimes(before, times, replace(1900), 300_000, 60_000)).not.toBeNull()
      expect(realignWordTimes(before, times, replace(2100), 300_000, 60_000)).toBeNull()
    },
  )
})
