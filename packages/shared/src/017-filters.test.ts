import { describe, expect, it } from 'vitest'
import { presetRange } from './filters.ts'
import { hasValidRange, timelineQuerySchema } from './index.ts'
import { searchBodySchema } from './search.ts'

describe('017-filters: shared rules', () => {
  it('AC-1: a range needs from not after to, either end may be missing', () => {
    expect(hasValidRange({ from: '2026-11-23', to: '2026-11-29' })).toBe(true)
    expect(hasValidRange({ from: '2026-11-23', to: '2026-11-23' })).toBe(true)
    expect(hasValidRange({ from: '2026-11-23' })).toBe(true)
    expect(hasValidRange({ to: '2026-11-23' })).toBe(true)
    expect(hasValidRange({ from: '2026-11-29', to: '2026-11-23' })).toBe(false)
  })

  it('AC-2: the mood parameter is a comma list of 1 to 5 and is turned into a set of numbers', () => {
    const parse = (mood: string) => timelineQuerySchema.safeParse({ mood })
    expect(parse('4,5').data?.mood).toEqual([4, 5])
    expect(parse('1').data?.mood).toEqual([1])
    expect(parse('4,4,5').data?.mood).toEqual([4, 5])
    for (const bad of ['0', '6', 'a', '', '4,', ',4', '4,x', '1.5', '12']) {
      expect(parse(bad).success, bad).toBe(false)
    }
  })

  it('AC-3: favourite and audio take only 1', () => {
    expect(timelineQuerySchema.parse({ favourite: '1', audio: '1' })).toMatchObject({
      favourite: true,
      audio: true,
    })
    for (const bad of ['0', 'true', '', '2']) {
      expect(timelineQuerySchema.safeParse({ favourite: bad }).success, bad).toBe(false)
      expect(timelineQuerySchema.safeParse({ audio: bad }).success, bad).toBe(false)
    }
  })

  it('AC-6: the search body is strict and takes the same filters as arrays and flags', () => {
    expect(
      searchBodySchema.safeParse({
        q: 'x',
        journalId: 'j',
        from: '2026-11-01',
        to: '2026-11-30',
        mood: [4, 5],
        favourite: true,
        audio: true,
      }).success,
    ).toBe(true)
    for (const bad of [
      { q: 'x', extra: 1 },
      { q: 'x', favourite: false },
      { q: 'x', mood: [] },
    ]) {
      expect(searchBodySchema.safeParse(bad).success).toBe(false)
    }
  })

  it('AC-9: presets count from today in the time zone, weeks run Monday to Sunday', () => {
    const late = new Date('2026-11-29T23:30:00Z')
    expect(presetRange('week', 'Europe/Budapest', late)).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    })
    expect(presetRange('month', 'Europe/Budapest', late)).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    })
    expect(presetRange('year', 'Europe/Budapest', late)).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    })
    const noon = new Date('2026-11-29T12:00:00Z')
    expect(presetRange('week', 'Europe/Budapest', noon)).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
    })
    expect(presetRange('week', 'UTC', late)).toEqual({ from: '2026-11-23', to: '2026-11-29' })
    expect(presetRange('week', 'America/New_York', late)).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
    })
    expect(presetRange('month', 'UTC', new Date('2024-02-10T10:00:00Z'))).toEqual({
      from: '2024-02-01',
      to: '2024-02-29',
    })
    expect(presetRange('week', 'UTC', new Date('2026-12-30T10:00:00Z'))).toEqual({
      from: '2026-12-28',
      to: '2027-01-03',
    })
  })
})
