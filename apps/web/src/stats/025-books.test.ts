import i18n from 'i18next'
import { describe, expect, it } from 'vitest'
import {
  audioToGo,
  bookProgress,
  booksFor,
  roundAudioMinutes,
  roundBookWords,
  wordsToGo,
} from './books.ts'
import { formatCount, formatMinutes, formatWhen, wholeMinutes } from './format.ts'
import '../i18n/index.ts'

describe('025-user-stats: book progress', () => {
  const words = booksFor('hu', 'words')
  const sound = booksFor('hu', 'audioMinutes')

  it.each([
    [1200, [], 'Toldi', 10],
    [5850, [], 'Toldi', 53],
    [48_000, ['Toldi', 'A kis herceg', 'A Pál utcai fiúk'], 'Harry Potter és a bölcsek köve', 62],
    [
      368_200,
      [
        'Toldi',
        'A kis herceg',
        'A Pál utcai fiúk',
        'Harry Potter és a bölcsek köve',
        'A hobbit',
        'Egri csillagok',
      ],
      'A Gyűrűk Ura',
      76,
    ],
  ])('AC-9: %i words pass %j and head for %s at %i percent', (total, passed, next, percent) => {
    const result = bookProgress(total, words)
    expect(result.passed.map((book) => book.title)).toEqual(passed)
    expect(result.next?.book.title).toBe(next)
    expect(result.next?.percent).toBe(percent)
    expect(result.pastAll).toBeNull()
  })

  it('AC-9: past the whole list the star line has the multiple of the longest book', () => {
    const result = bookProgress(600_000, words)
    expect(result.passed).toHaveLength(7)
    expect(result.next).toBeNull()
    expect(result.pastAll?.book.title).toBe('A Gyűrűk Ura')
    expect(result.pastAll?.times).toBeCloseTo(1.247, 3)
  })

  it('AC-9: sound totals in minutes', () => {
    const small = bookProgress(38, sound)
    expect(small.next?.book.title).toBe('A kis herceg')
    expect(small.next?.percent).toBe(31)
    const big = bookProgress(2480, sound)
    expect(big.passed.map((book) => book.title)).toEqual([
      'A kis herceg',
      'Harry Potter és a bölcsek köve',
      'A hobbit',
      'Egri csillagok',
    ])
    expect(big.next?.book.title).toBe('A Gyűrűk Ura')
    expect(big.next?.percent).toBe(63)
  })

  it('AC-9: a total equal to a book length counts it as passed, and 99.9 percent never shows 100', () => {
    expect(bookProgress(11_000, words).passed.map((book) => book.title)).toEqual(['Toldi'])
    expect(bookProgress(10_999, words).next?.percent).toBe(99)
  })

  it('AC-9: sizes and what is left are rounded as the spec says', () => {
    expect(roundBookWords(41_700)).toBe(42_000)
    expect(roundAudioMinutes(505)).toBe(505)
    expect(roundAudioMinutes(507)).toBe(505)
    expect(wordsToGo(9800)).toBe(9800)
    expect(wordsToGo(5150)).toBe(5200)
    expect(wordsToGo(30)).toBe(100)
    expect(audioToGo(1420)).toEqual({ hours: 24 })
    expect(audioToGo(82)).toEqual({ minutes: 80 })
    expect(audioToGo(120)).toEqual({ hours: 2 })
    expect(audioToGo(1)).toEqual({ minutes: 5 })
  })

  it('AC-9: the English list has world classics only, and each list is sorted shortest first', () => {
    const english = booksFor('en', 'words').map((book) => book.title)
    expect(english).toEqual([
      'The Little Prince',
      "Alice's Adventures in Wonderland",
      "Harry Potter and the Philosopher's Stone",
      'The Hobbit',
      'Pride and Prejudice',
      'The Lord of the Rings',
    ])
    expect(bookProgress(1200, booksFor('en', 'words')).next?.percent).toBe(7)
    for (const language of ['hu', 'en'] as const) {
      for (const measure of ['words', 'audioMinutes'] as const) {
        const lengths = booksFor(language, measure).map((book) => book.length)
        expect(lengths).toEqual([...lengths].sort((a, b) => a - b))
      }
    }
  })

  it('AC-9: the lengths match docs/research/stats-comparisons.md', () => {
    expect(words.map((book) => book.length)).toEqual([
      11_000, 16_000, 41_700, 77_000, 95_000, 131_700, 481_000,
    ])
    expect(sound.map((book) => book.length)).toEqual([120, 505, 625, 1050, 3900])
    expect(booksFor('en', 'audioMinutes').map((book) => book.length)).toEqual([120, 505, 625, 3900])
  })
})

describe('025-user-stats: formats', () => {
  const t = i18n.getFixedT('hu')
  const tEn = i18n.getFixedT('en')

  it('AC-8: durations are whole minutes, short and long, in both languages', () => {
    expect(wholeMinutes(2480 * 60_000)).toBe(2480)
    expect(wholeMinutes(10_000)).toBe(1)
    expect(wholeMinutes(0)).toBe(0)
    expect(formatMinutes(2480, 'short', t)).toBe('41 ó 20 p')
    expect(formatMinutes(38, 'short', t)).toBe('38 perc')
    expect(formatMinutes(120, 'short', t)).toBe('2 ó')
    expect(formatMinutes(2480, 'long', t)).toBe('41 óra 20 perc')
    expect(formatMinutes(2480, 'short', tEn)).toBe('41 h 20 min')
    expect(formatMinutes(38, 'long', tEn)).toBe('38 min')
  })

  it('AC-8: four-digit numbers are grouped in Hungarian too', () => {
    expect(formatCount(4700, 'hu').replace(/\s/g, ' ')).toBe('4 700')
    expect(formatCount(58_400, 'en')).toBe('58,400')
  })

  const now = new Date('2026-12-06T12:00:00.000Z')
  const when = (iso: string | null, timeZone = 'Europe/Budapest') =>
    formatWhen(iso, now, 'hu', timeZone, t)

  it('AC-12: today, yesterday, earlier this year, an earlier year and never', () => {
    expect(when('2026-12-06T07:12:00.000Z')).toBe('ma, 8:12')
    expect(when('2026-12-05T20:40:00.000Z')).toBe('tegnap, 21:40')
    expect(when('2026-10-30T10:00:00.000Z')).toBe('október 30.')
    expect(when('2025-10-30T10:00:00.000Z')).toBe('2025. október 30.')
    expect(when(null)).toBe('Még nem lépett be')
  })

  it('AC-12: the same in English', () => {
    const en = (iso: string | null) => formatWhen(iso, now, 'en', 'Europe/Budapest', tEn)
    expect(en('2026-12-06T07:12:00.000Z').replace(/\s/g, ' ')).toBe('today, 8:12 AM')
    expect(en('2026-12-05T20:40:00.000Z').replace(/\s/g, ' ')).toBe('yesterday, 9:40 PM')
    expect(en('2026-10-30T10:00:00.000Z')).toBe('October 30')
    expect(en('2025-10-30T10:00:00.000Z')).toBe('October 30, 2025')
    expect(en(null)).toBe("Hasn't signed in yet")
  })

  it('AC-12: today and yesterday follow the viewer time zone, not UTC', () => {
    expect(when('2026-12-05T23:30:00.000Z')).toBe('ma, 0:30')
    expect(when('2026-12-05T23:30:00.000Z', 'America/New_York')).toBe('tegnap, 18:30')
  })
})
