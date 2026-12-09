import './zod-config.ts'
import { z } from 'zod'
import { entryDateSchema, moodSchema } from './index.ts'

export const calendarDaySchema = z.object({
  date: entryDateSchema,
  entries: z.number().int().positive(),
  mood: moodSchema.nullable(),
})
export type CalendarDay = z.infer<typeof calendarDaySchema>

export const calendarMonthSchema = z.object({
  month: z.string(),
  days: z.array(calendarDaySchema),
  entries: z.number().int(),
  activeDays: z.number().int(),
  words: z.number().int(),
  moods: z.array(z.number().int()).length(5),
  longestRun: z.object({ days: z.number().int(), start: entryDateSchema }).nullable(),
  hasEntries: z.boolean(),
})
export type CalendarMonth = z.infer<typeof calendarMonthSchema>

export const calendarYearSchema = z.object({
  year: z.number().int(),
  months: z.array(z.number().int()).length(12),
})
export type CalendarYear = z.infer<typeof calendarYearSchema>
