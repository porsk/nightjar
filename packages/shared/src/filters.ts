import { todayIn } from './index.ts'

export type DatePreset = 'week' | 'month' | 'year'

const pad = (value: number) => String(value).padStart(2, '0')

const asDay = (date: Date) =>
  `${String(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`

/** The first and last day of a preset, counted from today in the given time zone. Weeks run Monday to Sunday. */
export function presetRange(
  preset: DatePreset,
  timeZone: string,
  now: Date,
): { from: string; to: string } {
  const [year = 0, month = 1, day = 1] = todayIn(timeZone, now).split('-').map(Number)
  if (preset === 'year') return { from: `${String(year)}-01-01`, to: `${String(year)}-12-31` }
  if (preset === 'month') {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return {
      from: `${String(year)}-${pad(month)}-01`,
      to: `${String(year)}-${pad(month)}-${pad(last)}`,
    }
  }
  const today = new Date(Date.UTC(year, month - 1, day))
  const sinceMonday = (today.getUTCDay() + 6) % 7
  const monday = new Date(Date.UTC(year, month - 1, day - sinceMonday))
  const sunday = new Date(Date.UTC(year, month - 1, day - sinceMonday + 6))
  return { from: asDay(monday), to: asDay(sunday) }
}
