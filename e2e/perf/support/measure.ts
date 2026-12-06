import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Browser, type CDPSession, type Page } from '@playwright/test'
import { median, record, resultsDir, type Outcome } from './budget.ts'

export interface PerfEnv {
  base: string
  cookie: { name: string; value: string }
  longEntryId: string
  longRecordingId: string
  uploadedEntryId: string
  uploadedRecordingId: string
  /** An entry whose recording is `failed`, so a retry publishes a live event. */
  failedEntryId: string
  failedRecordingId: string
}

export const perfEnv = (): PerfEnv =>
  JSON.parse(readFileSync(path.join(resultsDir, 'env.json'), 'utf8')) as PerfEnv

export interface Profile {
  name: string
  cpu: number
  latency: number
  /** Bytes per second, -1 for no limit. */
  down: number
  viewport: { width: number; height: number }
  mobile: boolean
}

export const profiles = {
  phone: {
    name: 'phone',
    cpu: 4,
    latency: 100,
    down: -1,
    viewport: { width: 412, height: 915 },
    mobile: true,
  },
  slow: {
    name: 'slow',
    cpu: 6,
    latency: 200,
    down: 500_000,
    viewport: { width: 412, height: 915 },
    mobile: true,
  },
  desktop: {
    name: 'desktop',
    cpu: 2,
    latency: 0,
    down: -1,
    viewport: { width: 1280, height: 800 },
    mobile: false,
  },
} satisfies Record<string, Profile>

export interface Req {
  url: string
  method: string
  start: number
  status?: number
  encoding?: string
  cacheControl?: string
  encoded: number
  end?: number
}

const watch = () => {
  const w = window as unknown as Record<string, unknown>
  w['__marks'] = {}
  w['__long'] = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries())
      (w['__long'] as number[][]).push([entry.startTime, entry.duration])
  }).observe({ type: 'longtask', buffered: true })
  const selectors: Record<string, string> = {
    card: 'a[href^="/entries/"]',
    body: '[data-testid="entry-body"]',
    transcript: '[data-testid="transcript"]',
    greet: '.greet',
  }
  const seen = () => {
    const marks = w['__marks'] as Record<string, number>
    for (const [name, selector] of Object.entries(selectors)) {
      if (marks[name] === undefined && document.querySelector(selector))
        marks[name] = performance.now()
    }
  }
  new MutationObserver(seen).observe(document, { childList: true, subtree: true })
  document.addEventListener(
    'click',
    () => {
      w['__tapAt'] = performance.now()
    },
    true,
  )
}

export interface Probe {
  page: Page
  cdp: CDPSession
  requests: Req[]
  close: () => Promise<void>
  /** Forgets the requests, marks and long tasks so far. Returns the page clock now. */
  reset: () => Promise<number>
  mark: (name: string) => Promise<number>
  longTasks: (since: number) => Promise<number[]>
}

/** A page in its own browser context with the profile's throttling, a request log, marks and long tasks. */
export async function openProbe(
  browser: Browser,
  profile: Profile,
  options: { signedIn?: boolean; language?: string } = {},
): Promise<Probe> {
  const env = perfEnv()
  const context = await browser.newContext({
    viewport: profile.viewport,
    isMobile: profile.mobile,
    hasTouch: profile.mobile,
    serviceWorkers: 'block',
    locale: options.language ?? 'hu-HU',
    timezoneId: 'Europe/Budapest',
  })
  if (options.signedIn !== false) {
    const { hostname } = new URL(env.base)
    await context.addCookies([
      {
        name: env.cookie.name,
        value: env.cookie.value,
        domain: hostname,
        path: '/',
        httpOnly: true,
      },
    ])
  }
  const page = await context.newPage()
  await page.addInitScript(watch)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu })
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latency,
    downloadThroughput: profile.down,
    uploadThroughput: -1,
  })
  const requests: Req[] = []
  const byId = new Map<string, Req>()
  cdp.on('Network.requestWillBeSent', (event) => {
    const req: Req = {
      url: event.request.url,
      method: event.request.method,
      start: event.timestamp,
      encoded: 0,
    }
    byId.set(event.requestId, req)
    requests.push(req)
  })
  cdp.on('Network.responseReceived', (event) => {
    const req = byId.get(event.requestId)
    if (!req) return
    req.status = event.response.status
    req.encoding = event.response.headers['content-encoding'] ?? ''
    req.cacheControl = event.response.headers['cache-control'] ?? ''
  })
  cdp.on('Network.loadingFinished', (event) => {
    const req = byId.get(event.requestId)
    if (req) {
      req.encoded = event.encodedDataLength
      req.end = event.timestamp
    }
  })
  cdp.on('Network.dataReceived', (event) => {
    const req = byId.get(event.requestId)
    if (req && req.end === undefined) req.encoded += event.encodedDataLength
  })
  return {
    page,
    cdp,
    requests,
    close: () => context.close(),
    reset: async () => {
      requests.length = 0
      return page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>
        w['__marks'] = {}
        w['__long'] = []
        return performance.now()
      })
    },
    mark: async (name) => {
      await page.waitForFunction(
        (key) =>
          (window as unknown as { __marks: Record<string, number> }).__marks[key] !== undefined,
        name,
        { timeout: 90_000 },
      )
      return page.evaluate(
        (key) => (window as unknown as { __marks: Record<string, number> }).__marks[key] ?? -1,
        name,
      )
    },
    longTasks: (since) =>
      page.evaluate(
        (from) =>
          (window as unknown as { __long: number[][] }).__long
            .filter(([start]) => (start ?? 0) >= from)
            .map(([, duration]) => duration ?? 0),
        since,
      ),
  }
}

/** Scrolls until the timeline holds at least this many cards. Not measured. */
export async function loadCards(page: Page, count: number) {
  await page.waitForSelector('a.card, a.row')
  for (let round = 0; round < 80; round++) {
    const have = await page.locator('a.card, a.row').count()
    if (have >= count) return have
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight)
      for (const list of document.querySelectorAll('.list')) list.scrollTo(0, list.scrollHeight)
      document.querySelector('.timeline > div:last-child, .list > div:last-child')?.scrollIntoView()
    })
    await page
      .waitForFunction(
        (before) => document.querySelectorAll('a.card, a.row').length > before,
        have,
        { timeout: 30_000 },
      )
      .catch(() => undefined)
  }
  return page.locator('a.card, a.row').count()
}

/** Runs a measurement three times and keeps the median. */
export async function medianOf(runs: number, measure: () => Promise<number>) {
  const values: number[] = []
  for (let run = 0; run < runs; run++) values.push(await measure())
  return median(values)
}

/** Records the outcome and fails the test when it is blocking. */
export function check(entry: Omit<Outcome, 'ok'>) {
  const outcome = record(entry)
  console.log(
    `${outcome.ac} ${outcome.what}: ${String(Math.round(outcome.value))} ${outcome.unit} (budget ${String(Math.round(outcome.budget))})${outcome.ok ? '' : ' MISSED'}`,
  )
  expect(
    outcome.blocking,
    `${outcome.ac} ${outcome.what}: ${String(outcome.value)} ${outcome.unit} over ${String(outcome.budget)}`,
  ).toBe(false)
}

export const kb = (bytes: number) => bytes / 1024

export const apiRequests = (requests: Req[]) =>
  requests.filter((req) => req.url.includes('/api/v1/'))
export const listRequests = (requests: Req[]) =>
  requests.filter((req) => /\/api\/v1\/entries\?/.test(req.url))
