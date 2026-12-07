import { z } from 'zod'
import { entryDateSchema, timelineItemSchema } from './index.ts'

export const lookbackSchema = z.strictObject({
  unit: z.enum(['month', 'year']),
  count: z.number().int().min(1),
  date: entryDateSchema,
  /** The first entry of that day: earliest created_at, then id. */
  entry: timelineItemSchema,
  /** The other entries of that day in the same scope. */
  more: z.number().int().min(0),
})
export type Lookback = z.infer<typeof lookbackSchema>

export const lookbacksResponseSchema = z.strictObject({ lookbacks: z.array(lookbackSchema) })
export type LookbacksResponse = z.infer<typeof lookbacksResponseSchema>

export const lookbacksQuerySchema = z.strictObject({
  date: entryDateSchema,
  journal: z.string().optional(),
})

export interface LookbackDay {
  unit: 'month' | 'year'
  count: number
  date: string
}

const pad = (value: number, length: number) => String(value).padStart(length, '0')

/** The day as `YYYY-MM-DD`, or null when that month has no such day. */
function exactDay(year: number, month: number, day: number): string | null {
  const probe = new Date(Date.UTC(2000, month - 1, day))
  probe.setUTCFullYear(year)
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/**
 * The days Ma looks back on: the same day number a month ago, then the same month and day
 * 1, 2, … years ago while the year is not before the first entry's. Days a month lacks are skipped.
 */
export function lookbackDays(today: string, firstEntryDate: string | null): LookbackDay[] {
  if (firstEntryDate === null) return []
  const [year, month, day] = today.split('-').map(Number) as [number, number, number]
  const firstYear = Number(firstEntryDate.slice(0, 4))
  const days: LookbackDay[] = []
  const monthAgo = month === 1 ? exactDay(year - 1, 12, day) : exactDay(year, month - 1, day)
  if (monthAgo !== null) days.push({ unit: 'month', count: 1, date: monthAgo })
  for (let count = 1; year - count >= firstYear; count++) {
    const date = exactDay(year - count, month, day)
    if (date !== null) days.push({ unit: 'year', count, date })
  }
  return days
}
