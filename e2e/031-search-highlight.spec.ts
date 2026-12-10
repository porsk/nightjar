import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { fakeTexts } from '../apps/server/src/modules/transcription/fake-transcriber.ts'
import { signInAs } from './support/accounts.ts'
import { e2eServerFiles } from './support/server-files.ts'
import {
  createAccount,
  seedEntry,
  seedPhotos,
  seedRecording,
  serialTag,
  turnTranscriptionOn,
  uniqueIp,
} from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const clip = path.join(import.meta.dirname, 'fixtures', 'en-sample.wav')
const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const filler = Array.from({ length: 24 }, (_, line) => `Sor ${String(line)}, semmi különös.`).join(
  '\n\n',
)

const transcript = 'Swirl the two dry powders together and then squeeze them into a ball'
const words = transcript.split(' ')
const durationMs = 5390
const wordTimes = words.flatMap((_word, index) => [
  Math.floor((index * durationMs) / words.length),
  Math.floor(((index + 1) * durationMs) / words.length),
])

test.beforeEach(async ({ context, page }) => {
  // headless browsers differ in whether they play at all, so play is a stand-in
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
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
})

const marks = (page: Page) => page.locator('mark[data-hit]')
const chip = (page: Page) => page.getByRole('button', { name: 'Clear highlight' })

async function searchAndOpen(page: Page, query: string) {
  await page.goto('/search')
  await page.getByRole('searchbox', { name: 'Search' }).fill(query)
  const card = page.locator('a.hit').first()
  await expect(card).toBeVisible()
  await card.click()
  await expect(page.locator('h1.entry-date')).toBeVisible()
}

test.describe('031-search-highlight: the opened entry', () => {
  test('AC-1: the match is marked with its accents, the chip shows the words, and the first mark is in view', async ({
    page,
  }) => {
    await seedEntry({
      bodyMd: `${filler}\n\nA költözésről még sokat kell beszélni.`,
      entryDate: today(),
    })
    await searchAndOpen(page, 'koltoz')
    await expect(marks(page)).toHaveText(['költöz'])
    await expect(page.getByText('Highlight: koltoz')).toBeVisible()
    await expect(marks(page).first()).toBeInViewport({ ratio: 1 })
  })

  test('AC-2: a hit only in a transcript is marked and scrolled into view', async ({ page }) => {
    const { entryId } = await seedEntry({ bodyMd: filler, entryDate: today() })
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text: transcript, language: 'en', wordTimes },
    })
    await searchAndOpen(page, 'squeeze')
    await expect(page.getByTestId('transcript').locator('.w mark[data-hit]')).toHaveText('squeeze')
    await expect(marks(page).first()).toBeInViewport({ ratio: 1 })
  })

  test('AC-2: the first mark is in view even when the photos arrive late', async ({ page }) => {
    const { entryId } = await seedEntry({ bodyMd: filler, entryDate: today() })
    await seedPhotos(entryId, 2)
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text: transcript, language: 'en', wordTimes },
    })
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text: 'lorem ipsum dolor '.repeat(400), language: 'en' },
    })
    await page.route(
      (url) => /\/entries\/[^/]+\/photos$/.test(url.pathname),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.continue()
      },
    )
    await searchAndOpen(page, 'squeeze')
    await expect(page.getByTestId('transcript').locator('.w mark[data-hit]')).toHaveText('squeeze')
    await expect(page.getByRole('button', { name: 'Open photo 2' })).toBeVisible()
    await expect(marks(page).first()).toBeInViewport({ ratio: 1 })
    await page.waitForTimeout(1000)
    const box = await marks(page).first().boundingBox()
    const height = page.viewportSize()?.height ?? 0
    expect(Math.abs((box?.y ?? 0) - height / 2)).toBeLessThan(40)
  })

  test(
    'AC-2: a word the fake transcriber wrote is marked after opening the result',
    { tag: serialTag },
    async ({ page }) => {
      await turnTranscriptionOn()
      await page.getByRole('link', { name: 'Upload an audio file' }).click()
      await page.locator('input[type="file"]').setInputFiles(clip)
      await page.getByRole('radio', { name: 'Automatic' }).check({ force: true })
      await page.getByRole('button', { name: 'Upload' }).click()
      await expect(page.getByTestId('transcript')).toHaveText(fakeTexts.hu, { timeout: 20_000 })

      await searchAndOpen(page, 'probaszoveg')
      await expect(marks(page)).toHaveText(['próbaszöveg'])
      await expect(marks(page).first()).toBeInViewport({ ratio: 1 })
    },
  )

  test('AC-3: the text and two transcripts are all marked and the text mark is scrolled to', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({
      bodyMd: `${filler}\n\nA drága ball itt van.`,
      entryDate: today(),
    })
    for (let index = 0; index < 2; index += 1) {
      await seedRecording({
        entryId,
        status: 'done',
        transcript: { text: transcript, language: 'en', wordTimes },
      })
    }
    await searchAndOpen(page, 'ball')
    await expect(marks(page)).toHaveCount(3)
    await expect(page.getByTestId('entry-body').locator('mark[data-hit]')).toHaveText('ball')
    await expect(page.getByTestId('entry-body').locator('mark[data-hit]')).toBeInViewport({
      ratio: 1,
    })
  })

  test('AC-4: every word of the query is marked', async ({ page }) => {
    await seedEntry({ bodyMd: 'Elmentem a városba, aztán költöztem.', entryDate: today() })
    await searchAndOpen(page, 'varos koltoz')
    await expect(marks(page)).toHaveText(['város', 'költöz'])
    await expect(page.getByText('Highlight: varos koltoz')).toBeVisible()
  })

  test('AC-5: tapping a marked transcript word plays from that word', async ({ page }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Spoken', entryDate: today() })
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text: transcript, language: 'en', wordTimes },
    })
    await searchAndOpen(page, 'squeeze')
    await page.locator('mark[data-hit]').click()
    const start = (words.indexOf('squeeze') * durationMs) / words.length / 1000
    await expect
      .poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0))
      .toBeGreaterThanOrEqual(start - 0.05)
    await expect(page.locator('.w-now, .w-line')).toHaveCount(1)
    await expect(page.locator('.w-now mark[data-hit], .w-line mark[data-hit]')).toHaveText(
      'squeeze',
    )
  })

  test('AC-6: the cross removes the marks and the chip, and Back then Forward does not bring them back', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'A költözés napja', entryDate: today() })
    await searchAndOpen(page, 'koltoz')
    await expect(marks(page)).toHaveCount(1)
    await chip(page).click()
    await expect(marks(page)).toHaveCount(0)
    await expect(chip(page)).toHaveCount(0)
    await expect(page.getByTestId('entry-body')).toHaveText('A költözés napja')

    await page.goBack()
    await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible()
    await page.goForward()
    await expect(page.getByTestId('entry-body')).toBeVisible()
    await expect(marks(page)).toHaveCount(0)
    await expect(chip(page)).toHaveCount(0)
  })

  test('AC-7: an entry opened from the timeline or by its address has no marks and no chip', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'A költözés napja', entryDate: today() })
    await page.goto('/timeline')
    await page.getByText('A költözés napja').first().click()
    await expect(page.getByTestId('entry-body')).toBeVisible()
    await expect(marks(page)).toHaveCount(0)
    await expect(chip(page)).toHaveCount(0)
    await page.goto(`/entries/${entryId}`)
    await expect(page.getByTestId('entry-body')).toBeVisible()
    await expect(marks(page)).toHaveCount(0)
    await expect(chip(page)).toHaveCount(0)
  })

  test('AC-8: marks inside bold, a link and a list leave them working', async ({ page }) => {
    await seedEntry({
      bodyMd: '**költözés** és [költözés](https://example.test/x)\n\n- első költözés\n- második',
      entryDate: today(),
    })
    await searchAndOpen(page, 'koltoz')
    const body = page.getByTestId('entry-body')
    await expect(body.locator('strong mark[data-hit]')).toHaveCount(1)
    await expect(body.locator('a[href="https://example.test/x"] mark[data-hit]')).toHaveCount(1)
    await expect(body.locator('li')).toHaveCount(2)
    await expect(marks(page)).toHaveCount(3)
  })

  test('AC-9: editing the transcript or the text shows no marks, and none come back after saving', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'A költözés napja', entryDate: today() })
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text: 'a költözés hangja', language: 'en' },
    })
    await searchAndOpen(page, 'koltoz')
    await expect(marks(page)).toHaveCount(2)
    await page.getByRole('button', { name: 'Edit transcript' }).click()
    await expect(marks(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('transcript')).toHaveText('a költözés hangja')
    await expect(marks(page)).toHaveCount(0)
    await expect(chip(page)).toHaveCount(0)

    await searchAndOpen(page, 'koltoz')
    await expect(marks(page)).toHaveCount(2)
    await page.getByRole('link', { name: 'Edit' }).first().click()
    await expect(page.getByLabel('Entry text')).toBeVisible()
    await expect(marks(page)).toHaveCount(0)
    await page.goBack()
    await expect(page.getByTestId('entry-body')).toBeVisible()
    await expect(marks(page)).toHaveCount(0)
  })

  test('AC-10: the words are in no address, storage, request address or server log', async ({
    page,
  }) => {
    const word = 'zqxprivate7781'
    await seedEntry({ bodyMd: `Egy ${word} szó`, entryDate: today() })
    const addresses: string[] = []
    page.on('request', (request) => addresses.push(request.url()))
    await searchAndOpen(page, word)
    await expect(marks(page)).toHaveText([word])
    expect(page.url()).not.toContain(word)
    const stored = await page.evaluate(() =>
      JSON.stringify([
        Object.entries(localStorage),
        Object.entries(sessionStorage),
        document.cookie,
      ]),
    )
    expect(stored).not.toContain(word)
    expect(addresses.filter((address) => address.includes(word))).toEqual([])
    expect(readFileSync(e2eServerFiles.log, 'utf8')).not.toContain(word)
  })
})
