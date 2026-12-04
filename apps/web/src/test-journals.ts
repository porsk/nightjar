import { vi } from 'vitest'
import { json, me } from './test-utils.tsx'

export const journal = (overrides: object = {}) => ({
  id: 'j1',
  name: 'Personal',
  emoji: '🌿',
  isDefault: true,
  entryCount: 31,
  recordingCount: 7,
  photoCount: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  ...overrides,
})

/** The default journal, Dreams with an emoji, and Work without one. */
export const threeJournals = () => ({
  journals: [
    journal(),
    journal({
      id: 'j2',
      name: 'Dreams',
      emoji: '🌙',
      isDefault: false,
      entryCount: 12,
      recordingCount: 5,
      photoCount: 0,
    }),
    journal({
      id: 'j3',
      name: 'Work',
      emoji: null,
      isDefault: false,
      entryCount: 5,
      recordingCount: 0,
      photoCount: 0,
    }),
  ],
  total: 48,
})

export const oneJournal = () => ({
  journals: [journal({ emoji: null, entryCount: 48 })],
  total: 48,
})

export const journalsRoute = (data = threeJournals()) => ({
  'GET /api/v1/journals': () => json(data),
})

export const signedInIn = (
  currentJournalId: string | null = null,
  language: 'en' | 'hu' = 'en',
) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json({ ...me, uiLanguage: language, currentJournalId }),
})

export const emptyPage = (total: number | null = null) =>
  json({ items: [], nextCursor: null, total })

export const timelineItem = (overrides: object = {}) => ({
  id: 'e1',
  entryDate: '2026-11-26',
  createdAt: '2026-11-26T19:42:00.000Z',
  excerpt: 'A walk by the river',
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  mood: null,
  journalId: 'j1',
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
  ...overrides,
})

export const pageOf = (
  items: object[],
  total: number | null = null,
  nextCursor: string | null = null,
) => json({ items, nextCursor, total })

/** A wide screen: popovers instead of sheets. */
export function wideScreen() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}
