import { todayIn } from '@nightjar/shared'
import { describe, expect, it } from 'vitest'
import { defaultDay, monthCells, readCalendarUrl, runWhen } from './calendar.ts'

const params = (query: string) => new URLSearchParams(query)

describe('026-calendar: month helpers', () => {
  it('AC-8: February 2026 has 6 blanks and 28 days, March 2026 has 6 blanks, 31 days and 6 rows, February 2028 has 1 blank and 29 days', () => {
    const february = monthCells('2026-02')
    expect([february.blanks, february.days.length]).toEqual([6, 28])
    const march = monthCells('2026-03')
    expect([march.blanks, march.days.length, march.rows]).toEqual([6, 31, 6])
    const leap = monthCells('2028-02')
    expect([leap.blanks, leap.days.length]).toEqual([1, 29])
    expect(monthCells('2026-11').days.at(-1)).toBe('2026-11-30')
  })

  it('AC-13: the picked day is today in this month, else the latest day with an entry, else the 1st', () => {
    const days = [
      { date: '2026-10-03', entries: 1, mood: null },
      { date: '2026-10-17', entries: 2, mood: 3 as const },
    ]
    expect(defaultDay('2026-11', '2026-11-26', undefined)).toBe('2026-11-26')
    expect(defaultDay('2026-10', '2026-11-26', days)).toBe('2026-10-17')
    expect(defaultDay('2026-09', '2026-11-26', [])).toBe('2026-09-01')
    expect(defaultDay('2026-10', '2026-11-26', undefined)).toBeUndefined()
  })

  it('AC-11: a run began early in the month up to the 10th, in the middle up to the 20th, then late', () => {
    expect(runWhen('2026-09-01')).toBe('early')
  })

  it('AC-12: the 10th is early, the 11th and 20th are mid, the 21st is late', () => {
    expect([10, 11, 20, 21].map((day) => runWhen(`2026-09-${String(day)}`))).toEqual([
      'early',
      'mid',
      'mid',
      'late',
    ])
  })

  it('AC-7: a missing, malformed or future month or day falls back to today', () => {
    const today = '2026-11-26'
    expect(readCalendarUrl(params('view=calendar'), today)).toEqual({
      month: '2026-11',
      day: undefined,
    })
    for (const bad of ['month=2026-13', 'month=abc', 'month=2026-1', 'month=2027-01']) {
      expect(readCalendarUrl(params(`view=calendar&${bad}`), today).month, bad).toBe('2026-11')
    }
    expect(readCalendarUrl(params('month=2026-10&day=2026-10-17'), today)).toEqual({
      month: '2026-10',
      day: '2026-10-17',
    })
    for (const bad of ['day=2026-11-27', 'day=nope', 'day=2026-02-30', 'day=2026-10-17']) {
      expect(readCalendarUrl(params(`month=2026-11&${bad}`), today).day, bad).toBeUndefined()
    }
  })

  it('AC-18: today comes from the saved time zone', () => {
    const now = new Date('2026-11-30T11:30:00Z')
    expect(todayIn('Pacific/Auckland', now)).toBe('2026-12-01')
    expect(todayIn('Europe/Budapest', now)).toBe('2026-11-30')
    expect(todayIn('America/Los_Angeles', new Date('2027-01-01T05:00:00Z'))).toBe('2026-12-31')
  })
})
