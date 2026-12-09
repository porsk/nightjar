import type { SampleDay } from './types.ts'

const pad = (value: number) => String(value).padStart(2, '0')

/** The date a sample day falls on, counted back from `base` (`YYYY-MM-DD`). A short month keeps its last day. */
export function resolveSampleDay(day: SampleDay, base: string): string {
  const [year = 0, month = 1, dayOfMonth = 1] = base.split('-').map(Number)
  const yearsAgo = 'yearsAgo' in day ? day.yearsAgo : 0
  const monthsAgo = 'monthsAgo' in day ? (day.monthsAgo ?? 0) : 0
  const daysAgo = 'daysAgo' in day ? (day.daysAgo ?? 0) : 0
  const date = new Date(Date.UTC(year - yearsAgo, month - 1 - monthsAgo, 1))
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(dayOfMonth, lastDay) - daysAgo)
  return `${String(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/** The moment a wall clock time on a day happens in a time zone. */
export function zonedInstant(date: string, time: string, zone: string): Date {
  const guess = new Date(`${date}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(guess)
  const part = (type: string) => Number(parts.find((candidate) => candidate.type === type)?.value)
  const shown = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  )
  return new Date(guess.getTime() - (shown - guess.getTime()))
}

const aMinute = 60_000

/** When a sample entry was written. An entry from later today is moved to just before `now`. */
export function sampleCreatedAt(date: string, time: string, zone: string, now: Date): Date {
  const instant = zonedInstant(date, time, zone)
  return instant.getTime() < now.getTime() ? instant : new Date(now.getTime() - aMinute)
}
