import { expect, test, type Browser } from '@playwright/test'
import { percentile } from './support/budget.ts'
import {
  apiRequests,
  check,
  kb,
  listRequests,
  loadCards,
  medianOf,
  openProbe,
  perfEnv,
  profiles,
  type Probe,
  type Profile,
} from './support/measure.ts'

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'throttling uses the Chrome DevTools Protocol',
)

const env = perfEnv()
const entryLink = (id: string) => `a[href="/entries/${id}"]`

/** Taps the entry and answers how long its transcript took, measured on the page's own clock. */
async function tapToTranscript(probe: Probe, id: string) {
  const { page } = probe
  await page.locator(entryLink(id)).first().scrollIntoViewIfNeeded()
  const from = await probe.reset()
  await page.locator(entryLink(id)).first().click()
  return (await probe.mark('transcript')) - from
}

async function withProbe<T>(
  browser: Browser,
  profile: Profile,
  run: (probe: Probe) => Promise<T>,
  options: { signedIn?: boolean } = {},
) {
  const probe = await openProbe(browser, profile, options)
  try {
    return await run(probe)
  } finally {
    await probe.close()
  }
}

test.describe('023-performance: the app against the real image', () => {
  test('AC-1: the 15-minute entry shows its transcript fast from the timeline, on phone and slow', async ({
    browser,
  }) => {
    for (const [profile, budget] of [
      [profiles.phone, 400],
      [profiles.slow, 700],
    ] as const) {
      const ms = await medianOf(3, () =>
        withProbe(browser, profile, async (probe) => {
          await probe.page.goto(`${env.base}/timeline`)
          await probe.mark('card')
          return tapToTranscript(probe, env.longEntryId)
        }),
      )
      check({
        ac: 'AC-1',
        what: `tap to transcript, ${profile.name}`,
        value: ms,
        budget,
        unit: 'ms',
        kind: 'time',
      })
    }
  })

  test('AC-1: with 330 cards loaded the transcript still shows within 500 ms on the phone', async ({
    browser,
  }) => {
    const ms = await medianOf(3, () =>
      withProbe(browser, profiles.phone, async (probe) => {
        await probe.page.goto(`${env.base}/timeline`)
        await loadCards(probe.page, 330)
        return tapToTranscript(probe, env.longEntryId)
      }),
    )
    check({
      ac: 'AC-1',
      what: 'tap to transcript, 330 cards, phone',
      value: ms,
      budget: 500,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-1: in the desktop split with 330 rows the transcript shows within 500 ms', async ({
    browser,
  }) => {
    const ms = await medianOf(3, () =>
      withProbe(browser, profiles.desktop, async (probe) => {
        await probe.page.goto(`${env.base}/entries/${env.failedEntryId}`)
        await probe.mark('body')
        await loadCards(probe.page, 330)
        return tapToTranscript(probe, env.longEntryId)
      }),
    )
    check({
      ac: 'AC-1',
      what: 'tap to transcript, 330 rows, desktop',
      value: ms,
      budget: 500,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-2: the entry requests start within 50 ms of the tap with 330 cards loaded', async ({
    browser,
  }) => {
    const gap = await withProbe(browser, profiles.phone, async (probe) => {
      await probe.page.goto(`${env.base}/timeline`)
      await loadCards(probe.page, 330)
      await tapToTranscript(probe, env.longEntryId)
      return probe.page.evaluate((id) => {
        const tapAt = (window as unknown as { __tapAt: number }).__tapAt
        const entry = performance
          .getEntriesByType('resource')
          .find((resource) => resource.name.endsWith(`/api/v1/entries/${id}`))
        return (entry?.startTime ?? Number.POSITIVE_INFINITY) - tapAt
      }, env.longEntryId)
    })
    check({
      ac: 'AC-2',
      what: 'tap to the entry request, phone',
      value: gap,
      budget: 50,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-3: going back to 330 cards is quick and has no long task over 200 ms', async ({
    browser,
  }) => {
    const result = await withProbe(browser, profiles.phone, async (probe) => {
      const { page } = probe
      await page.goto(`${env.base}/timeline`)
      await loadCards(page, 330)
      await tapToTranscript(probe, env.longEntryId)
      const from = await probe.reset()
      await page.evaluate(() => {
        history.back()
      })
      const shown = (await probe.mark('card')) - from
      await page.waitForTimeout(1500)
      const tasks = await probe.longTasks(from)
      return { shown, longest: Math.max(0, ...tasks) }
    })
    check({
      ac: 'AC-3',
      what: 'back to the cards, phone',
      value: result.shown,
      budget: 500,
      unit: 'ms',
      kind: 'time',
    })
    check({
      ac: 'AC-3',
      what: 'longest task on the way back',
      value: result.longest,
      budget: 200,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-4: loading the next page at 300 cards has no long task over 100 ms', async ({
    browser,
  }) => {
    const longest = await withProbe(browser, profiles.phone, async (probe) => {
      const { page } = probe
      await page.goto(`${env.base}/timeline`)
      await loadCards(page, 300)
      await page.waitForTimeout(1000)
      const have = await page.locator('a.card').count()
      const from = await probe.reset()
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight)
      })
      await page.waitForFunction(
        (before) => document.querySelectorAll('a.card').length > before,
        have,
        {
          timeout: 30_000,
        },
      )
      await page.waitForTimeout(1500)
      return Math.max(0, ...(await probe.longTasks(from)))
    })
    check({
      ac: 'AC-4',
      what: 'longest task while the next page loads',
      value: longest,
      budget: 100,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-5: with 11 pages loaded, back, a window focus and one live event each cost at most one list request', async ({
    browser,
  }) => {
    await withProbe(browser, profiles.phone, async (probe) => {
      const { page } = probe
      await page.goto(`${env.base}/timeline`)
      await loadCards(page, 330)
      await page.waitForTimeout(1500)

      await tapToTranscript(probe, env.longEntryId)
      await probe.reset()
      await page.evaluate(() => {
        history.back()
      })
      await probe.mark('card')
      await page.waitForTimeout(1500)
      check({
        ac: 'AC-5',
        what: 'list requests going back',
        value: listRequests(probe.requests).length,
        budget: 1,
        unit: 'requests',
        kind: 'exact',
      })

      await probe.reset()
      await page.evaluate(() => {
        window.dispatchEvent(new Event('focus'))
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForTimeout(1500)
      check({
        ac: 'AC-5',
        what: 'list requests on window focus',
        value: listRequests(probe.requests).length,
        budget: 1,
        unit: 'requests',
        kind: 'exact',
      })

      await probe.reset()
      const retried = await fetch(`${env.base}/api/v1/recordings/${env.failedRecordingId}/retry`, {
        method: 'POST',
        headers: { cookie: `${env.cookie.name}=${env.cookie.value}`, origin: env.base },
      })
      expect(retried.status).toBe(200)
      await page.waitForTimeout(2000)
      check({
        ac: 'AC-5',
        what: 'list requests after one live event',
        value: listRequests(probe.requests).length,
        budget: 1,
        unit: 'requests',
        kind: 'exact',
      })
    })
  })

  test('AC-6: a signed-in cold start asks nothing twice and starts data after /me alone', async ({
    browser,
  }) => {
    await withProbe(browser, profiles.phone, async (probe) => {
      await probe.page.goto(`${env.base}/`)
      await probe.mark('greet')
      await probe.page.waitForTimeout(2500)
      const urls = probe.requests.map((req) => req.url)
      const twice = urls.filter((url, index) => urls.indexOf(url) !== index)
      check({
        ac: 'AC-6',
        what: 'URLs requested twice at start',
        value: twice.length,
        budget: 0,
        unit: 'requests',
        kind: 'exact',
      })
      const api = apiRequests(probe.requests).filter((req) => !req.url.endsWith('/events'))
      expect(api[0]?.url).toMatch(/\/api\/v1\/me$/)
      expect(api.some((req) => req.url.endsWith('/api/v1/setup'))).toBe(false)
      const firstData = api.findIndex((req) => /entries\?|journals/.test(req.url))
      check({
        ac: 'AC-6',
        what: 'API requests before the first data request',
        value: firstData,
        budget: 1,
        unit: 'requests',
        kind: 'exact',
      })
    })
  })

  test('AC-7: JSON and scripts are small on the wire and the built files are cached for a year', async ({
    browser,
  }) => {
    await withProbe(browser, profiles.phone, async (probe) => {
      await probe.page.goto(`${env.base}/entries/${env.longEntryId}`)
      await probe.mark('transcript')
      await probe.page.waitForTimeout(1000)
      const recordings = probe.requests.find((req) =>
        req.url.endsWith(`/entries/${env.longEntryId}/recordings`),
      )
      expect(recordings?.encoding).toBe('br')
      check({
        ac: 'AC-7',
        what: 'recordings JSON on the wire',
        value: kb(recordings?.encoded ?? 0),
        budget: 20,
        unit: 'KB',
        kind: 'exact',
      })
      const scripts = probe.requests.filter((req) => /\/assets\/.*\.js$/.test(req.url))
      expect(scripts.length).toBeGreaterThan(0)
      const biggest = Math.max(...scripts.map((req) => req.encoded))
      check({
        ac: 'AC-7',
        what: 'biggest script on the wire',
        value: kb(biggest),
        budget: 220,
        unit: 'KB',
        kind: 'exact',
      })
      for (const asset of probe.requests.filter((req) => req.url.includes('/assets/'))) {
        expect(asset.cacheControl, asset.url).toBe('public, max-age=31536000, immutable')
      }
    })
  })

  test('AC-8: a first visit on the slow profile shows the timeline within 2 s', async ({
    browser,
  }) => {
    const ms = await medianOf(3, () =>
      withProbe(browser, profiles.slow, async (probe) => {
        await probe.page.goto(`${env.base}/timeline`, { waitUntil: 'commit' })
        return probe.mark('card')
      }),
    )
    check({
      ac: 'AC-8',
      what: 'first content, first visit, slow',
      value: ms,
      budget: 2000,
      unit: 'ms',
      kind: 'time',
    })
  })

  test('AC-9: opening the 15-minute entry downloads at most 16 KB of audio before play', async ({
    browser,
  }) => {
    await withProbe(browser, profiles.phone, async (probe) => {
      await probe.page.goto(`${env.base}/entries/${env.longEntryId}`)
      await probe.mark('transcript')
      await probe.page.waitForTimeout(4000)
      const bytes = probe.requests
        .filter((req) => req.url.includes('/audio'))
        .reduce((sum, req) => sum + req.encoded, 0)
      check({
        ac: 'AC-9',
        what: 'audio bytes after open',
        value: kb(bytes),
        budget: 16,
        unit: 'KB',
        kind: 'exact',
      })
    })
  })

  for (const [name, entry] of [
    ['the uploaded file', 'uploadedEntryId'],
    ['the backfilled old file', 'longEntryId'],
  ] as const) {
    test(`AC-10: seeking to 7:30 on ${name} plays within 1.5 s on the slow profile with at most 500 KB`, async ({
      browser,
    }) => {
      const outcome = await withProbe(browser, profiles.slow, async (probe) => {
        const { page } = probe
        await page.goto(`${env.base}/entries/${env[entry]}`)
        await probe.mark('transcript')
        await page.waitForTimeout(1000)
        probe.requests.length = 0
        const ms = await page.evaluate(async (target) => {
          const audio = document.querySelector('audio')
          if (!audio) throw new Error('no audio element')
          audio.muted = true
          const started = performance.now()
          audio.currentTime = target
          await audio.play().catch(() => undefined)
          await new Promise<void>((resolve) => {
            const poll = () => {
              if (audio.currentTime >= target && !audio.paused && audio.readyState >= 3) resolve()
              else setTimeout(poll, 25)
            }
            poll()
            setTimeout(resolve, 20_000)
          })
          return performance.now() - started
        }, 450)
        const bytes = probe.requests
          .filter((req) => req.url.includes('/audio'))
          .reduce((sum, req) => sum + req.encoded, 0)
        return { ms, bytes }
      })
      check({
        ac: 'AC-10',
        what: `seek to 7:30, ${name}`,
        value: outcome.ms,
        budget: 1500,
        unit: 'ms',
        kind: 'time',
      })
      check({
        ac: 'AC-10',
        what: `audio bytes for the seek, ${name}`,
        value: kb(outcome.bytes),
        budget: 500,
        unit: 'KB',
        kind: 'exact',
      })
    })
  }

  test('AC-11: the server answers entries, recordings and search within 100 ms at p95', async () => {
    const cookie = `${env.cookie.name}=${env.cookie.value}`
    const routes: [string, string, string, object?][] = [
      ['entries', 'GET', '/api/v1/entries?limit=30'],
      ['recordings', 'GET', `/api/v1/entries/${env.longEntryId}/recordings`],
      ['search', 'POST', '/api/v1/search', { q: 'kávé' }],
    ]
    for (const [name, method, route, body] of routes) {
      const times: number[] = []
      for (let run = 0; run < 52; run++) {
        const started = performance.now()
        const response = await fetch(`${env.base}${route}`, {
          method,
          headers: {
            cookie,
            origin: env.base,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
        await response.arrayBuffer()
        expect(response.status).toBe(200)
        if (run >= 2) times.push(performance.now() - started)
      }
      check({
        ac: 'AC-11',
        what: `${name} p95 over 50 requests`,
        value: percentile(times, 0.95),
        budget: 100,
        unit: 'ms',
        kind: 'time',
      })
    }
  })

  test.describe('025-user-stats: speed', () => {
    test('AC-15: the stats routes answer within 100 ms at p95', async () => {
      // AC-11 already used most of the 300 requests a minute an address gets, so start a fresh window
      test.setTimeout(150_000)
      await new Promise((resolve) => setTimeout(resolve, 61_000))
      const cookie = `${env.cookie.name}=${env.cookie.value}`
      const me = (await (
        await fetch(`${env.base}/api/v1/me`, { headers: { cookie, origin: env.base } })
      ).json()) as { id: string }
      const routes: [string, string][] = [
        ['me stats', '/api/v1/me/stats'],
        ['admin user stats', `/api/v1/admin/users/${me.id}/stats`],
      ]
      for (const [name, route] of routes) {
        const times: number[] = []
        for (let run = 0; run < 52; run++) {
          const started = performance.now()
          const response = await fetch(`${env.base}${route}`, {
            headers: { cookie, origin: env.base },
          })
          await response.arrayBuffer()
          expect(response.status).toBe(200)
          if (run >= 2) times.push(performance.now() - started)
        }
        check({
          ac: 'AC-15',
          what: `${name} p95 over 50 requests`,
          value: percentile(times, 0.95),
          budget: 100,
          unit: 'ms',
          kind: 'time',
        })
      }
    })
  })

  test.describe('027-lookbacks: speed', () => {
    test('AC-17: the look-backs route answers within 100 ms at p95', async () => {
      // the routes before it used most of the 300 requests a minute an address gets, so start a fresh window
      test.setTimeout(150_000)
      await new Promise((resolve) => setTimeout(resolve, 61_000))
      const cookie = `${env.cookie.name}=${env.cookie.value}`
      const times: number[] = []
      for (let run = 0; run < 52; run++) {
        const started = performance.now()
        const response = await fetch(`${env.base}/api/v1/lookbacks?date=2026-12-05`, {
          headers: { cookie, origin: env.base },
        })
        await response.arrayBuffer()
        expect(response.status).toBe(200)
        if (run >= 2) times.push(performance.now() - started)
      }
      check({
        ac: 'AC-17',
        what: 'look-backs p95 over 50 requests',
        value: percentile(times, 0.95),
        budget: 100,
        unit: 'ms',
        kind: 'time',
      })
    })
  })

  test('AC-12: on the slow profile every screen shows a placeholder or its content, never a blank area', async ({
    browser,
  }) => {
    const screens: [string, string, string][] = [
      ['Ma', '/', '.today .card, .today .hint'],
      ['Idővonal', '/timeline', 'section.timeline a.card'],
      ['entry', `/entries/${env.uploadedEntryId}`, '.entry-date'],
      ['writer', `/entries/${env.uploadedEntryId}/edit`, 'textarea.paper'],
      ['Naplók', '/settings/journals', '.ulist .urow'],
      ['Felhasználók', '/settings/users', '.ulist .urow'],
      ['Átírás', '/settings/transcription', '.group .srow'],
    ]
    for (const [name, route, content] of screens) {
      const blanks = await withProbe(browser, profiles.slow, async (probe) => {
        await probe.page.addInitScript((selector) => {
          const w = window as unknown as { __blank: number }
          w.__blank = 0
          let run = 0
          const start = () => {
            const shell = performance.now()
            setTimeout(
              () => {
                const timer = setInterval(() => {
                  const placeholder = document.querySelector('[aria-busy="true"]')
                  const content = document.querySelector(selector)
                  if (placeholder || content) run = 0
                  else w.__blank = Math.max(w.__blank, (run += 1))
                  if (content) clearInterval(timer)
                }, 100)
                setTimeout(() => {
                  clearInterval(timer)
                }, 12_000)
              },
              200 - (performance.now() - shell),
            )
          }
          new MutationObserver((_records, observer) => {
            if (document.querySelector('.app.shell')) {
              observer.disconnect()
              start()
            }
          }).observe(document, { childList: true, subtree: true })
        }, content)
        await probe.page.goto(`${env.base}${route}`)
        await probe.page.waitForSelector(content, { timeout: 60_000 })
        await probe.page.waitForTimeout(300)
        return probe.page.evaluate(() => (window as unknown as { __blank: number }).__blank)
      })
      check({
        ac: 'AC-12',
        what: `blank samples in a row on ${name}`,
        value: blanks,
        budget: 1,
        unit: 'requests',
        kind: 'exact',
      })
    }
  })
})
