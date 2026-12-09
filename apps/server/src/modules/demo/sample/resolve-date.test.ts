import { describe, expect, it } from 'vitest'
import { resolveSampleDay, sampleCreatedAt, zonedInstant } from './resolve-date.ts'

describe('030-demo: sample dates', () => {
  it('counts days, months and years back from the base day', () => {
    expect(resolveSampleDay({ daysAgo: 0 }, '2026-12-09')).toBe('2026-12-09')
    expect(resolveSampleDay({ daysAgo: 10 }, '2026-12-09')).toBe('2026-11-29')
    expect(resolveSampleDay({ monthsAgo: 1 }, '2026-12-09')).toBe('2026-11-09')
    expect(resolveSampleDay({ yearsAgo: 1 }, '2026-12-09')).toBe('2025-12-09')
    expect(resolveSampleDay({ yearsAgo: 1, monthsAgo: 3, daysAgo: 2 }, '2026-12-09')).toBe(
      '2025-09-07',
    )
  })

  it('keeps the last day of a shorter month', () => {
    expect(resolveSampleDay({ monthsAgo: 1 }, '2026-03-31')).toBe('2026-02-28')
    expect(resolveSampleDay({ yearsAgo: 1 }, '2028-02-29')).toBe('2027-02-28')
  })

  it('finds the instant of a wall clock time in a time zone', () => {
    expect(zonedInstant('2026-12-09', '08:00', 'Europe/Budapest').toISOString()).toBe(
      '2026-12-09T07:00:00.000Z',
    )
    expect(zonedInstant('2026-07-09', '08:00', 'Europe/Budapest').toISOString()).toBe(
      '2026-07-09T06:00:00.000Z',
    )
    expect(zonedInstant('2026-12-09', '08:00', 'America/New_York').toISOString()).toBe(
      '2026-12-09T13:00:00.000Z',
    )
  })

  it('never puts an entry after now', () => {
    const now = new Date('2026-12-09T06:30:00Z')
    expect(sampleCreatedAt('2026-12-09', '07:50', 'Europe/Budapest', now)).toEqual(
      new Date('2026-12-09T06:29:00Z'),
    )
    expect(sampleCreatedAt('2026-12-09', '05:50', 'Europe/Budapest', now)).toEqual(
      new Date('2026-12-09T04:50:00Z'),
    )
    expect(sampleCreatedAt('2026-12-08', '23:50', 'Europe/Budapest', now)).toEqual(
      new Date('2026-12-08T22:50:00Z'),
    )
  })
})
