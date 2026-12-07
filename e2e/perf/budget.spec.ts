import { expect, test } from '@playwright/test'
import { judge, median, percentile, slackOf } from './support/budget.ts'

test.describe('023-performance: the perf helpers', () => {
  test('the median is the middle value and the percentile rounds up', () => {
    expect(median([300, 100, 200])).toBe(200)
    expect(
      percentile(
        Array.from({ length: 50 }, (_, index) => index + 1),
        0.95,
      ),
    ).toBe(48)
  })

  test('the slack multiplies time budgets only, and never goes below 1', () => {
    expect(slackOf({ NIGHTJAR_PERF_SLACK: '1.5' })).toBe(1.5)
    expect(slackOf({ NIGHTJAR_PERF_SLACK: '0.2' })).toBe(1)
    expect(slackOf({})).toBe(1)
    const time = {
      ac: 'AC-1',
      what: 'x',
      value: 500,
      budget: 400,
      unit: 'ms',
      kind: 'time',
    } as const
    expect(judge(time, {}).ok).toBe(false)
    expect(judge(time, { NIGHTJAR_PERF_SLACK: '1.5' }).ok).toBe(true)
    const exact = { ...time, kind: 'exact', unit: 'requests', value: 2, budget: 1 } as const
    expect(judge(exact, { NIGHTJAR_PERF_SLACK: '1.5' }).ok).toBe(false)
  })

  test('a missed time budget is not blocking when times are only reported, a missed count always is', () => {
    const time = {
      ac: 'AC-1',
      what: 'x',
      value: 500,
      budget: 400,
      unit: 'ms',
      kind: 'time',
    } as const
    expect(judge(time, {}).blocking).toBe(true)
    expect(judge(time, { NIGHTJAR_PERF_TIMES: 'report' }).blocking).toBe(false)
    const exact = { ...time, kind: 'exact', unit: 'requests', value: 2, budget: 1 } as const
    expect(judge(exact, { NIGHTJAR_PERF_TIMES: 'report' }).blocking).toBe(true)
  })
})
