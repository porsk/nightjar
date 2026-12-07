import type { Language } from '@nightjar/shared'

export type Measure = 'words' | 'audioMinutes'

interface Book {
  title: string
  words?: number
  audioMinutes?: number
}

/** Titles and approximate lengths only, never any text from the books. Sources: docs/research/stats-comparisons.md. */
const bookLists: Record<Language, Book[]> = {
  hu: [
    { title: 'Toldi', words: 11_000 },
    { title: 'A kis herceg', words: 16_000, audioMinutes: 120 },
    { title: 'A Pál utcai fiúk', words: 41_700 },
    { title: 'Harry Potter és a bölcsek köve', words: 77_000, audioMinutes: 505 },
    { title: 'A hobbit', words: 95_000, audioMinutes: 625 },
    { title: 'Egri csillagok', words: 131_700, audioMinutes: 1050 },
    { title: 'A Gyűrűk Ura', words: 481_000, audioMinutes: 3900 },
  ],
  en: [
    { title: 'The Little Prince', words: 16_000, audioMinutes: 120 },
    { title: "Alice's Adventures in Wonderland", words: 26_500 },
    { title: "Harry Potter and the Philosopher's Stone", words: 77_000, audioMinutes: 505 },
    { title: 'The Hobbit', words: 95_000, audioMinutes: 625 },
    { title: 'Pride and Prejudice', words: 122_000 },
    { title: 'The Lord of the Rings', words: 481_000, audioMinutes: 3900 },
  ],
}

export interface Measured {
  title: string
  length: number
}

/** The books of the UI language that have this measure, shortest first. */
export function booksFor(language: Language, measure: Measure): Measured[] {
  return bookLists[language]
    .flatMap((book) => {
      const length = book[measure]
      return length === undefined ? [] : [{ title: book.title, length }]
    })
    .sort((a, b) => a.length - b.length)
}

export interface BookProgress {
  passed: Measured[]
  next: { book: Measured; percent: number; remaining: number } | null
  /** Set once the whole list is behind you: how many times the longest book fits. */
  pastAll: { book: Measured; times: number } | null
}

/** Where a total stands on a list sorted shortest first. A total equal to a book's length passes it. */
export function bookProgress(total: number, books: Measured[]): BookProgress {
  const passed = books.filter((book) => book.length <= total)
  const book = books.find((candidate) => candidate.length > total)
  if (book) {
    return {
      passed,
      next: {
        book,
        percent: Math.floor((total / book.length) * 100),
        remaining: book.length - total,
      },
      pastAll: null,
    }
  }
  const longest = books[books.length - 1]
  return {
    passed,
    next: null,
    pastAll: longest ? { book: longest, times: total / longest.length } : null,
  }
}

export const roundBookWords = (words: number) => Math.round(words / 1000) * 1000

export const roundAudioMinutes = (minutes: number) => Math.round(minutes / 5) * 5

/** Words still to go, to the nearest 100 and never under 100. */
export const wordsToGo = (words: number) => Math.max(100, Math.round(words / 100) * 100)

/** Minutes still to go: whole hours from two hours up, otherwise 5-minute steps and never under 5. */
export const audioToGo = (minutes: number) => {
  const steps = Math.max(5, Math.round(minutes / 5) * 5)
  return steps >= 120 ? { hours: Math.round(minutes / 60) } : { minutes: steps }
}
