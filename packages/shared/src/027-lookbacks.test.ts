import { describe, expect, it } from 'vitest'
import { lookbackDays, type LookbackDay } from './lookbacks.ts'

const month = (date: string): LookbackDay => ({ unit: 'month', count: 1, date })
const year = (count: number, date: string): LookbackDay => ({ unit: 'year', count, date })

describe('027-lookbacks: the date rule', () => {
  it.each<[string, string, string, LookbackDay[]]>([
    [
      'two years of history',
      '2026-11-26',
      '2024-03-01',
      [month('2026-10-26'), year(1, '2025-11-26'), year(2, '2024-11-26')],
    ],
    ['first entry this year', '2026-11-26', '2026-02-10', [month('2026-10-26')]],
    [
      'January goes to December of the year before',
      '2027-01-10',
      '2025-06-01',
      [month('2026-12-10'), year(1, '2026-01-10'), year(2, '2025-01-10')],
    ],
    ['31 March has no month card', '2027-03-31', '2026-01-01', [year(1, '2026-03-31')]],
    ['29 March after a common February', '2027-03-29', '2026-01-01', [year(1, '2026-03-29')]],
    [
      '29 March after a leap February',
      '2028-03-29',
      '2027-01-01',
      [month('2028-02-29'), year(1, '2027-03-29')],
    ],
    [
      '29 February comes back only on leap days',
      '2028-02-29',
      '2023-05-01',
      [month('2028-01-29'), year(4, '2024-02-29')],
    ],
    ['31 May has no April 31', '2026-05-31', '2025-01-01', [year(1, '2025-05-31')]],
  ])('AC-1: %s', (_name, today, first, expected) => {
    expect(lookbackDays(today, first)).toEqual(expected)
  })

  it('AC-1: no entries at all gives an empty list', () => {
    expect(lookbackDays('2026-11-26', null)).toEqual([])
  })
})
