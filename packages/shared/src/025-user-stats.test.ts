import { describe, expect, it } from 'vitest'
import { ownStatsSchema, userStatsSchema } from './stats.ts'
import { countWords } from './words.ts'

describe('025-user-stats: word counting and stats shapes', () => {
  it.each([
    ['', 0],
    ['  ', 0],
    ['Ma reggel korán keltem.', 4],
    ['Duna-parton 2026-ban ő is ott volt', 6],
    ['# Cím\n\n- **jó** nap – tényleg', 4],
    ['https://example.com/a?b=1 link', 2],
    ['Went to the park, then home.', 6],
    ['… - # ** –', 0],
    ['ő', 1],
  ])('AC-1: counts %j as %i words', (text, expected) => {
    expect(countWords(text)).toBe(expected)
  })

  it('AC-1: the examples of the spec', () => {
    expect([
      countWords(''),
      countWords('  '),
      countWords('Ma reggel korán keltem.'),
      countWords('Duna-parton 2026-ban ő is ott volt'),
      countWords('# Cím\n\n- **jó** nap – tényleg'),
      countWords('https://example.com/a?b=1 link'),
    ]).toEqual([0, 0, 4, 6, 4, 2])
  })

  it('AC-5: the stats shapes ignore extra fields and the own stats add photos and favourites', () => {
    const stats = {
      memberSince: 'x',
      lastSignInAt: null,
      journals: 1,
      entries: 2,
      voiceEntries: 1,
      writtenEntries: 1,
      recordings: 1,
      recordingMs: 10,
      wordsWritten: 3,
      wordsSpoken: 4,
    }
    expect(userStatsSchema.safeParse(stats).success).toBe(true)
    expect(userStatsSchema.safeParse({ ...stats, photos: 1 }).success).toBe(true)
    expect(ownStatsSchema.safeParse({ ...stats, photos: 1, favourites: 2 }).success).toBe(true)
    expect(ownStatsSchema.safeParse(stats).success).toBe(false)
  })
})
