import { entryDateSchema } from '@nightjar/shared'
import type { CalendarDay } from '@nightjar/shared/calendar'
import { daysIn, firstColumn } from './dates.ts'

const pad = (value: number) => String(value).padStart(2, '0')

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/

export const isMonth = (value: string | null): value is string =>
  value !== null && monthPattern.test(value)

const isDay = (value: string | null): value is string =>
  value !== null && entryDateSchema.safeParse(value).success

/** The blank cells before the 1st (Monday first) and the days of a `YYYY-MM` month. */
export function monthCells(month: string) {
  const blanks = firstColumn(month) - 1
  const days = Array.from({ length: daysIn(month) }, (_, index) => `${month}-${pad(index + 1)}`)
  return { blanks, days, rows: Math.ceil((blanks + days.length) / 7) }
}

/** What the page URL holds for the calendar: a month, and a day when one was picked. */
export interface CalendarUrl {
  month: string
  day: string | undefined
}

/** Reads the URL; a missing, broken or future month or day is dropped. */
export function readCalendarUrl(params: URLSearchParams, today: string): CalendarUrl {
  const wantedMonth = params.get('month')
  const month =
    isMonth(wantedMonth) && wantedMonth <= today.slice(0, 7) ? wantedMonth : today.slice(0, 7)
  const wantedDay = params.get('day')
  const day =
    isDay(wantedDay) && wantedDay <= today && wantedDay.startsWith(month) ? wantedDay : undefined
  return { month, day }
}

/** The day to show when none was picked: today, else the latest day with an entry, else the 1st. Unknown until the month has loaded. */
export function defaultDay(month: string, today: string, days: CalendarDay[] | undefined) {
  if (month === today.slice(0, 7)) return today
  if (!days) return undefined
  return days.at(-1)?.date ?? `${month}-01`
}

/** Where in the month a run began: the first ten days, the second ten, the rest. */
export function runWhen(start: string): 'early' | 'mid' | 'late' {
  const day = Number(start.slice(8, 10))
  return day <= 10 ? 'early' : day <= 20 ? 'mid' : 'late'
}
