import './zod-config.ts'
import { z } from 'zod'

export const journalNameMaxLength = 40
export const journalEmojiMaxUnits = 32

export const journalNameSchema = z.string().trim().min(1).max(journalNameMaxLength)

const graphemes = (value: string) => [
  ...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(value),
]

/** Exactly one emoji: one grapheme that is an RGI emoji, or one pictographic character with an optional VS16. */
export function isSingleEmoji(value: string): boolean {
  if (value.length === 0 || value.length > journalEmojiMaxUnits) return false
  if (graphemes(value).length !== 1) return false
  return /^\p{RGI_Emoji}$/v.test(value) || /^\p{Extended_Pictographic}️?$/u.test(value)
}

export const journalEmojiSchema = z.string().refine(isSingleEmoji)

export const journalSchema = z.object({
  id: z.string(),
  name: z.string(),
  emoji: z.string().nullable(),
  isDefault: z.boolean(),
  entryCount: z.number().int().nonnegative(),
  recordingCount: z.number().int().nonnegative(),
  photoCount: z.number().int().nonnegative(),
  createdAt: z.string(),
})
export type Journal = z.infer<typeof journalSchema>

export const journalsResponseSchema = z.object({
  journals: z.array(journalSchema),
  total: z.number().int().nonnegative(),
})
export type JournalsResponse = z.infer<typeof journalsResponseSchema>

export const createJournalSchema = z.strictObject({
  name: journalNameSchema,
  emoji: journalEmojiSchema.optional(),
})
export type CreateJournal = z.infer<typeof createJournalSchema>

export const updateJournalSchema = z
  .strictObject({ name: journalNameSchema, emoji: journalEmojiSchema.nullable() })
  .partial()
  .refine((value) => Object.keys(value).length > 0)
export type UpdateJournal = z.infer<typeof updateJournalSchema>

export const deleteJournalSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('move'), targetJournalId: z.uuid() }),
  z.strictObject({ mode: z.literal('delete'), confirmName: z.string() }),
])
export type DeleteJournal = z.infer<typeof deleteJournalSchema>

/** Whether what was typed names the journal, ignoring spaces around it and capitals. */
export const confirmsName = (typed: string, name: string) =>
  typed.trim().toLowerCase() === name.trim().toLowerCase()

/** "az" before a name that starts with a vowel letter, else "a". */
export const huArticle = (name: string) => (/^[aáeéiíoóöőuúüű]/i.test(name.trim()) ? 'az' : 'a')
