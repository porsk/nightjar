import { describe, expect, it } from 'vitest'
import { createEntrySchema, moodSchema, timelineItemSchema, updateEntrySchema } from './index.ts'

describe('013-mood: shared schemas', () => {
  it('AC-1: a mood is a whole number from 1 to 5', () => {
    for (const mood of [1, 2, 3, 4, 5]) expect(moodSchema.safeParse(mood).success).toBe(true)
    for (const mood of [0, 6, 2.5, '4', -1, null, true]) {
      expect(moodSchema.safeParse(mood).success, String(mood)).toBe(false)
    }
  })

  it('AC-1: an update may carry only a mood, and null clears it', () => {
    expect(updateEntrySchema.safeParse({ mood: 3 }).success).toBe(true)
    expect(updateEntrySchema.safeParse({ mood: null }).success).toBe(true)
    expect(updateEntrySchema.safeParse({ mood: 0 }).success).toBe(false)
  })

  it('AC-2: a new entry may carry a mood or none', () => {
    expect(createEntrySchema.parse({ bodyMd: 'x', mood: 4 }).mood).toBe(4)
    expect(createEntrySchema.parse({ bodyMd: 'x' }).mood).toBeUndefined()
  })

  it('AC-12: a timeline item always has a mood field, which may be null', () => {
    const item = {
      id: '1',
      entryDate: '2026-11-26',
      createdAt: '2026-11-26T20:00:00.000Z',
      excerpt: null,
      hasRecordings: false,
      totalDurationMs: 0,
      badge: null,
      journalId: 'j1',
      isFavourite: false,
      photoCount: 0,
      firstPhotoId: null,
    }
    expect(timelineItemSchema.safeParse({ ...item, mood: null }).success).toBe(true)
    expect(timelineItemSchema.safeParse({ ...item, mood: 5 }).success).toBe(true)
    expect(timelineItemSchema.safeParse(item).success).toBe(false)
  })
})
