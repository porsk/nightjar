import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedPhotos, seedRecording, uniqueIp } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const text = 'Swirl the two dry powders together and then squeeze them into a ball'
const durationMs = 5390
const evenTimes = (count: number) =>
  Array.from({ length: count }, (_, index) => [
    Math.floor((index * durationMs) / count),
    Math.floor(((index + 1) * durationMs) / count),
  ]).flat()
const words = text.split(' ')

test.beforeEach(async ({ context, page }) => {
  // headless browsers differ in whether they play at all, so play is a stand-in and the tests move currentTime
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

const audioAt = (page: Page, seconds: number, index = 0) =>
  page.evaluate(
    ([time, which]) => {
      const audio = document.querySelectorAll('audio')[which as number]
      if (!audio) return
      audio.currentTime = time as number
      audio.dispatchEvent(new Event('seeked'))
    },
    [seconds, index],
  )

const seeded = async (body = text, wordTimes: number[] | null = evenTimes(words.length)) => {
  const { entryId } = await seedEntry({ bodyMd: 'Spoken', entryDate: today() })
  await seedRecording({
    entryId,
    status: 'done',
    transcript: { text: body, language: 'en', ...(wordTimes ? { wordTimes } : {}) },
  })
  return entryId
}

test.describe('019-word-playback: word highlight', () => {
  test('AC-12: while playing the word at the current time is marked and the mark moves with the time', async ({
    page,
  }) => {
    await page.goto(`/entries/${await seeded()}`)
    await page.getByRole('button', { name: 'Play' }).click()
    await audioAt(page, 0.1)
    await expect(page.locator('.w-now')).toHaveText('Swirl')
    await audioAt(page, 2.5)
    await expect(page.locator('.w-now')).toHaveCount(1)
    await expect(page.locator('.w-now')).toHaveText(
      words[Math.floor((2.5 * 1000 * words.length) / durationMs)] ?? '',
    )
  })

  test('AC-13: when paused a thin line stays under the word, and it moves with the slider', async ({
    page,
  }) => {
    await page.goto(`/entries/${await seeded()}`)
    await page.getByRole('button', { name: 'Play' }).click()
    await audioAt(page, 1.2)
    await page.getByRole('button', { name: 'Pause' }).click()
    await expect(page.locator('.w-line')).toHaveCount(1)
    await expect(page.locator('.w-now')).toHaveCount(0)
    const before = await page.locator('.w-line').textContent()
    await audioAt(page, 4.5)
    await expect(page.locator('.w-line')).not.toHaveText(before ?? '')
  })

  test('AC-14: tapping a word seeks there, plays, and marks it', async ({ page }) => {
    await page.goto(`/entries/${await seeded()}`)
    await page.getByTestId('transcript').getByText('squeeze', { exact: true }).click()
    const start = (words.indexOf('squeeze') * durationMs) / words.length / 1000
    await expect
      .poll(() => page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0))
      .toBeGreaterThanOrEqual(start - 0.05)
    await expect(page.locator('.w-now, .w-line')).toHaveCount(1)
  })

  test('AC-15: starting a second recording pauses the first, which keeps its line', async ({
    page,
  }) => {
    const entryId = await seeded()
    await seedRecording({
      entryId,
      status: 'done',
      transcript: { text, language: 'en', wordTimes: evenTimes(words.length) },
    })
    await page.goto(`/entries/${entryId}`)
    const players = page.getByRole('button', { name: 'Play' })
    await expect(players).toHaveCount(2)
    await players.first().click()
    await audioAt(page, 1.5, 0)
    await players.last().click()
    await expect
      .poll(() => page.evaluate(() => document.querySelectorAll('audio')[0]?.paused))
      .toBe(true)
    const cards = page.getByTestId('recording-card')
    await expect(cards.first().locator('.w-line')).toHaveCount(1)
    await expect(cards.last().locator('.w-now')).toHaveCount(1)
  })

  test('AC-16: a long transcript follows the word, a wheel scroll stops it and the pill brings it back', async ({
    page,
  }) => {
    test.skip(test.info().project.name.includes('mobile'), 'a mouse wheel needs a desktop browser')
    const long = Array.from({ length: 2000 }, (_, index) => `word${String(index)}`).join(' ')
    const entryId = await seeded(long, evenTimes(2000))
    await seedPhotos(entryId, 1)
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: 'Play' }).click()
    await audioAt(page, 4.0)
    const spoken = page.locator('.w-now')
    await expect(spoken).toBeInViewport()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200)

    // the follow scroll is smooth: let it land before the user scrolls
    await page.waitForTimeout(1500)
    await page.mouse.move(900, 300)
    await page.mouse.wheel(0, -4000)
    const pill = page.getByRole('button', { name: 'Back to playback' })
    await expect(pill).toBeVisible()

    // centred in the reading pane, not in the window
    const [pillBox, paneBox] = await Promise.all([
      pill.boundingBox(),
      page.locator('.read').boundingBox(),
    ])
    expect((pillBox?.x ?? 0) + (pillBox?.width ?? 0) / 2).toBeCloseTo(
      (paneBox?.x ?? 0) + (paneBox?.width ?? 0) / 2,
      0,
    )

    // a modal covers it
    await page.getByRole('button', { name: 'Open photo 1' }).evaluate((tile) => {
      ;(tile as HTMLElement).click()
    })
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(
      await pill.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return top?.closest('.pviewer') !== null
      }),
    ).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to playback' }).click()
    await expect(page.getByRole('button', { name: 'Back to playback' })).toHaveCount(0)
    await expect(page.locator('.w-now')).toBeInViewport()
  })

  test('AC-17: a transcript without times has no word spans and the menu says transcribing again adds them', async ({
    page,
  }) => {
    await page.goto(`/entries/${await seeded(text, null)}`)
    await expect(page.getByTestId('transcript')).toHaveText(text)
    await expect(page.locator('[data-w]')).toHaveCount(0)
    await page.getByRole('button', { name: 'Recording actions' }).click()
    await expect(
      page.getByText('In the new transcript, playback follows the words too.'),
    ).toBeVisible()
  })

  test('AC-18: after editing a word and saving, the new word is marked without a reload', async ({
    page,
  }) => {
    await page.goto(`/entries/${await seeded()}`)
    await page.getByRole('button', { name: 'Edit transcript' }).click()
    await page
      .getByRole('textbox', { name: 'Edit transcript' })
      .fill(text.replace('squeeze', 'SQUEEZED'))
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByTestId('transcript')).toContainText('SQUEEZED')
    await page.getByRole('button', { name: 'Play' }).click()
    const index = words.indexOf('squeeze')
    await audioAt(page, ((index + 0.5) * durationMs) / words.length / 1000)
    await expect(page.locator('.w-now')).toHaveText('SQUEEZED')
  })
})
