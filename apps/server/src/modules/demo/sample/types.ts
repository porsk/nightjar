export type SampleDay =
  | { daysAgo: number }
  | { monthsAgo: number }
  | { yearsAgo: number; monthsAgo?: number; daysAgo?: number }

export type SampleJournalKey = 'default' | 'work' | 'kitchen'

export interface SampleEntry {
  key: string
  day: SampleDay
  /** Local time of day, `HH:MM`. */
  time: string
  journal: SampleJournalKey
  body: string
  mood?: 1 | 2 | 3 | 4 | 5
  favourite?: boolean
  /** A picture in `media/`, without the extension. */
  photo?: string
  /** An answer to a daily question, as the library words it. */
  question?: string
  /** The sentence spoken in the clip, which is the transcript. */
  voice?: { transcript: string }
}

export interface SampleSet {
  language: 'hu' | 'en'
  /** The two journals next to the default one. */
  journals: Record<'work' | 'kitchen', { name: string; emoji: string }>
  entries: SampleEntry[]
}
