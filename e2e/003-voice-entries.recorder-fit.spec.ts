import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { account, createAccount, setTodayPrompt, uniqueIp } from './support/server.ts'

const day = '2026-11-26'
const evening = new Date('2026-11-26T20:14:00Z')
const question = 'Mi volt ma a legjobb öt perc?'
const calm = 'Beszélj nyugodtan, nem sietünk.'
const phones = [
  { width: 360, height: 640 },
  { width: 390, height: 760 },
]

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

/** A stand-in microphone and recorder, so the screen is the same in every browser. */
const installFakeMicrophone = (page: Page) =>
  page.addInitScript(() => {
    class FakeRecorder {
      static isTypeSupported = () => true
      state = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      start() {
        this.state = 'recording'
      }
      pause() {
        this.state = 'paused'
      }
      resume() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        this.onstop?.()
      }
    }
    class FakeAudio {
      createAnalyser = () => ({
        fftSize: 1024,
        getByteTimeDomainData: (samples: Uint8Array) => samples.fill(128),
      })
      createMediaStreamSource = () => ({ connect: () => undefined })
      close = () => Promise.resolve()
    }
    Object.assign(window, { MediaRecorder: FakeRecorder, AudioContext: FakeAudio })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop: () => undefined }] }),
      },
    })
  })

const expectFitsScreen = async (page: Page, pauseName = 'Szünet') => {
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('no viewport')
  for (const name of ['Elvetés', 'Leállítás', pauseName]) {
    const box = await page.getByRole('button', { name }).boundingBox()
    expect(box, name).not.toBeNull()
    expect(box?.x ?? -1, name).toBeGreaterThanOrEqual(0)
    expect(box?.y ?? -1, name).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual(viewport.width)
    expect((box?.y ?? 0) + (box?.height ?? 0), name).toBeLessThanOrEqual(viewport.height)
  }
  const overflow = await page.evaluate(() => ({
    scroll: document.scrollingElement?.scrollHeight ?? 0,
    inner: window.innerHeight,
  }))
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.inner)
}

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await installFakeMicrophone(page)
  await createAccount('hu', true, true)
  await setTodayPrompt(account.username, day, 'hu-02')
  await page.clock.setFixedTime(evening)
})

test.describe('003-voice-entries: the recorder fits the phone screen', () => {
  for (const phone of phones) {
    test.describe(`${String(phone.width)}x${String(phone.height)}`, () => {
      test.use({ viewport: phone })

      test(`AC-32: the recorder without a question fits the screen with its controls inside (${String(phone.width)}x${String(phone.height)})`, async ({
        page,
      }) => {
        await signInAs(page)
        await page.goto('/record')
        await expect(page.getByRole('timer', { name: 'Eltelt idő' })).toBeVisible()
        await expect(page.locator('.precq')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Kérdés nélkül' })).toHaveCount(0)
        await expect(page.getByText(calm)).toBeVisible()
        await expectFitsScreen(page)
        await page.getByRole('button', { name: 'Szünet' }).click()
        await expect(page.getByRole('button', { name: 'Folytatás' })).toBeVisible()
        await expectFitsScreen(page, 'Folytatás')
      })

      test(`AC-33: started from the question the recorder shows it in two lines at most and still fits (${String(phone.width)}x${String(phone.height)})`, async ({
        page,
      }) => {
        await signInAs(page)
        await page.getByRole('link', { name: 'Válasz hanggal' }).click()
        const block = page.locator('.precq')
        await expect(block).toContainText(question)
        await expect(block.locator('a, button')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Kérdés nélkül' })).toHaveCount(0)
        await expect(page.getByText(calm)).toHaveCount(0)
        const lines = await block.locator('p').evaluate((element) => {
          const style = getComputedStyle(element)
          return element.getBoundingClientRect().height / Number.parseFloat(style.lineHeight)
        })
        expect(lines).toBeLessThanOrEqual(2.05)
        await expect(page.getByRole('timer', { name: 'Eltelt idő' })).toBeVisible()
        await expectFitsScreen(page)
      })
    })
  }
})
