import { expect, test } from '@playwright/test'
import { percentile } from './support/budget.ts'
import { check, perfEnv } from './support/measure.ts'

const env = perfEnv()

test.describe('026-calendar: speed', () => {
  test('AC-6: the calendar routes answer within 100 ms at p95, with and without a journal', async () => {
    // the earlier specs used most of the 300 requests a minute an address gets, so start a fresh window
    test.setTimeout(150_000)
    await new Promise((resolve) => setTimeout(resolve, 61_000))
    const cookie = `${env.cookie.name}=${env.cookie.value}`
    const headers = { cookie, origin: env.base }
    const journals = (await (await fetch(`${env.base}/api/v1/journals`, { headers })).json()) as {
      journals: { id: string; isDefault: boolean }[]
    }
    const other = journals.journals.find((journal) => !journal.isDefault)
    if (!other) throw new Error('the seed has no second journal')
    const now = new Date()
    const month = `${String(now.getUTCFullYear())}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
    const year = String(now.getUTCFullYear())

    const routes: [string, string][] = [
      ['month', `/api/v1/calendar?month=${month}`],
      ['month with a journal', `/api/v1/calendar?month=${month}&journal=${other.id}`],
      ['year', `/api/v1/calendar/year?year=${year}`],
      ['year with a journal', `/api/v1/calendar/year?year=${year}&journal=${other.id}`],
    ]
    for (const [name, route] of routes) {
      const times: number[] = []
      for (let run = 0; run < 52; run++) {
        const started = performance.now()
        const response = await fetch(`${env.base}${route}`, { headers })
        await response.arrayBuffer()
        expect(response.status).toBe(200)
        if (run >= 2) times.push(performance.now() - started)
      }
      check({
        ac: 'AC-6',
        what: `${name} p95 over 50 requests`,
        value: percentile(times, 0.95),
        budget: 100,
        unit: 'ms',
        kind: 'time',
      })
    }
  })
})
