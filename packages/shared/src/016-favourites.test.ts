import { describe, expect, it } from 'vitest'
import { createEntrySchema, entryResponseSchema, updateEntrySchema } from './index.ts'

describe('016-favourites: shared schemas', () => {
  it('AC-1: an update takes isFavourite as a boolean and nothing else in its place', () => {
    expect(updateEntrySchema.safeParse({ isFavourite: true }).success).toBe(true)
    expect(updateEntrySchema.safeParse({ isFavourite: false }).success).toBe(true)
    for (const bad of ['yes', 1, 0, null, 'true']) {
      expect(updateEntrySchema.safeParse({ isFavourite: bad }).success, String(bad)).toBe(false)
    }
  })

  it('AC-2: creating an entry with isFavourite is invalid, and the response always has the flag', () => {
    expect(createEntrySchema.safeParse({ bodyMd: 'x', isFavourite: true }).success).toBe(false)
    expect(createEntrySchema.safeParse({ bodyMd: 'x' }).success).toBe(true)
    const response = {
      id: 'a',
      entryDate: '2026-11-26',
      bodyMd: '',
      mood: null,
      journalId: 'j',
      promptText: null,
      createdAt: 'x',
      updatedAt: 'x',
    }
    expect(entryResponseSchema.safeParse(response).success).toBe(false)
    expect(entryResponseSchema.safeParse({ ...response, isFavourite: false }).success).toBe(true)
  })
})
