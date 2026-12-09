import './zod-config.ts'
import { z } from 'zod'

export const userStatsSchema = z.object({
  memberSince: z.string(),
  lastSignInAt: z.string().nullable(),
  journals: z.number().int(),
  entries: z.number().int(),
  voiceEntries: z.number().int(),
  writtenEntries: z.number().int(),
  recordings: z.number().int(),
  recordingMs: z.number().int(),
  wordsWritten: z.number().int(),
  wordsSpoken: z.number().int(),
})
export type UserStats = z.infer<typeof userStatsSchema>

export const ownStatsSchema = userStatsSchema.extend({
  photos: z.number().int(),
  favourites: z.number().int(),
})
export type OwnStats = z.infer<typeof ownStatsSchema>
