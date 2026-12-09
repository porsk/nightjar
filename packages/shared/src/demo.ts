import './zod-config.ts'
import { z } from 'zod'

export const demoAdminDaySchema = z.object({ day: z.string(), guests: z.number() })

export const demoAdminSchema = z.object({
  today: z.object({
    date: z.string(),
    guests: z.number(),
    guestCap: z.number(),
    liveGuests: z.number(),
    transcribedMs: z.number(),
    transcribeCapMs: z.number(),
    blocked: z.number(),
  }),
  allTime: z.object({
    guests: z.number(),
    hu: z.number(),
    en: z.number(),
    recordings: z.number(),
    transcribedMs: z.number(),
    textEntries: z.number(),
    photos: z.number(),
  }),
  last90: z.array(demoAdminDaySchema),
})
export type DemoAdmin = z.infer<typeof demoAdminSchema>

export const demoGuestRowSchema = z.object({
  code: z.string(),
  language: z.enum(['hu', 'en']),
  createdAt: z.string(),
  expiresAt: z.string(),
  entries: z.number(),
  recordings: z.number(),
  recordedMs: z.number(),
  photos: z.number(),
})
export type DemoGuestRow = z.infer<typeof demoGuestRowSchema>

export const demoGuestListSchema = z.array(demoGuestRowSchema)
