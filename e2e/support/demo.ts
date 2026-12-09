import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { adminUsername, password, uniqueIp } from './server.ts'

/** The stand-in for Cloudflare's script: it gives the page the token the e2e server's fake check knows (`pass`) or refuses (`fail`). */
const turnstileStub = (token: 'pass' | 'fail') => `
window.turnstile = {
  render(container, options) {
    setTimeout(() => options.callback('${token}'), 50)
    return 'stub-widget'
  },
  reset() {},
  remove() {},
}
`

/** Answers the Cloudflare script request with the stub, so no test needs the internet. */
export async function routeTurnstile(page: Page, token: 'pass' | 'fail' = 'pass') {
  await page
    .context()
    .route('https://challenges.cloudflare.com/**', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: turnstileStub(token) }),
    )
}

/** The greeting line above the daily question, or the heading when the question is off. */
export const guestGreeting = {
  en: /^Good (morning|afternoon|evening), Guest/,
  hu: /^Jó (reggelt|napot|estét), Vendég/,
}

/** One client address for the whole test, so the 3-guests-per-hour limit counts per test. */
export async function useOwnAddress(page: Page) {
  const address = uniqueIp()
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': address })
  return address
}

/** Makes a guest through the API and leaves its session cookie with the client. */
export async function startGuest(
  api: APIRequestContext,
  language: 'hu' | 'en',
  address: string,
  timeZone = 'Europe/Budapest',
) {
  const response = await api.post('/api/v1/demo/guests', {
    headers: { 'x-forwarded-for': address },
    data: { language, timeZone, token: 'pass' },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as { id: string; username: string }
}

/** Signs the owner in through the API with the given client. */
export async function signInAdmin(api: APIRequestContext) {
  const response = await api.post('/api/v1/auth/sign-in/username', {
    headers: { 'x-forwarded-for': uniqueIp() },
    data: { username: adminUsername, password },
  })
  expect(response.ok()).toBe(true)
}

export interface DemoNumbers {
  today: { guests: number; blocked: number; guestCap: number }
  allTime: { guests: number }
}

/** What the admin Demo tab reads, for a client that is signed in as the owner. */
export async function demoNumbers(api: APIRequestContext) {
  const response = await api.get('/api/v1/admin/demo')
  expect(response.ok()).toBe(true)
  return (await response.json()) as DemoNumbers
}

/** The local calendar day in Budapest, like `2026-12-09`. */
export const budapestToday = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

/**
 * Headless browsers differ in whether audio plays at all, so play is a stand-in and tests move `currentTime`
 * with `audioAt`.
 */
export async function standInForPlayback(page: Page) {
  await page.addInitScript(() => {
    const paused = new WeakMap<object, boolean>()
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      get(this: HTMLMediaElement) {
        return paused.get(this) ?? true
      },
      configurable: true,
    })
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      paused.set(this, false)
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
      paused.set(this, true)
      this.dispatchEvent(new Event('pause'))
    }
  })
}

export const audioAt = (page: Page, seconds: number) =>
  page.evaluate((time) => {
    const audio = document.querySelector('audio')
    if (!audio) return
    audio.currentTime = time
    audio.dispatchEvent(new Event('seeked'))
  }, seconds)
