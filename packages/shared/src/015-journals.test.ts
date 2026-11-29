import { describe, expect, it } from 'vitest'
import {
  confirmsName,
  createJournalSchema,
  deleteJournalSchema,
  huArticle,
  isSingleEmoji,
  journalNameSchema,
  updateJournalSchema,
} from './journals.ts'

describe('015-journals: shared rules', () => {
  it('AC-5: a journal name is trimmed and 1 to 40 characters', () => {
    expect(journalNameSchema.parse(' Álmok ')).toBe('Álmok')
    expect(journalNameSchema.safeParse('x'.repeat(40)).success).toBe(true)
    for (const bad of ['', '   ', 'x'.repeat(41), 7, null]) {
      expect(journalNameSchema.safeParse(bad).success, String(bad)).toBe(false)
    }
  })

  it('AC-6: exactly one emoji is accepted, anything else is not', () => {
    for (const good of ['🦉', '❤️', '❤', '👩‍👩‍👧', '🇭🇺', '1️⃣', '✈️', '🧘']) {
      expect(isSingleEmoji(good), good).toBe(true)
    }
    for (const bad of ['', 'ab', '1', '🦉🦉', '🦉a', ' ', 'x'.repeat(33), '🦉 ', 'é']) {
      expect(isSingleEmoji(bad), JSON.stringify(bad)).toBe(false)
    }
    expect(isSingleEmoji('🦉'.repeat(17))).toBe(false)
  })

  it('AC-23: the form and the server share the emoji check, create and update schemas use it', () => {
    expect(createJournalSchema.safeParse({ name: 'x', emoji: '🦉' }).success).toBe(true)
    expect(createJournalSchema.safeParse({ name: 'x', emoji: 'ab' }).success).toBe(false)
    expect(updateJournalSchema.safeParse({ emoji: null }).success).toBe(true)
    expect(updateJournalSchema.safeParse({}).success).toBe(false)
    expect(updateJournalSchema.safeParse({ name: 'x', other: 1 }).success).toBe(false)
  })

  it('AC-12: the delete body is one of two shapes, and the typed name matches in any case', () => {
    const target = '0b6c7e2a-1111-4222-8333-444455556666'
    expect(deleteJournalSchema.safeParse({ mode: 'move', targetJournalId: target }).success).toBe(
      true,
    )
    expect(deleteJournalSchema.safeParse({ mode: 'delete', confirmName: 'x' }).success).toBe(true)
    expect(deleteJournalSchema.safeParse({ mode: 'move', targetJournalId: 'x' }).success).toBe(
      false,
    )
    expect(deleteJournalSchema.safeParse({ mode: 'delete' }).success).toBe(false)
    expect(confirmsName(' álmok ', 'Álmok')).toBe(true)
    expect(confirmsName('Álm', 'Álmok')).toBe(false)
  })

  it('AC-19: Hungarian names get "az" before a vowel letter and "a" before anything else', () => {
    for (const name of ['Álmok', 'Ötletek', 'ősz', 'Utazások', 'Éjjel', 'Irodalom', 'Egy']) {
      expect(huArticle(name), name).toBe('az')
    }
    for (const name of ['Munka', 'Személyes', 'Dolgok', '2026', '🌙 Hold', 'Yoga']) {
      expect(huArticle(name), name).toBe('a')
    }
  })
})
