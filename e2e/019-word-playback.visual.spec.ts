import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedRecording, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const text = 'Swirl the two dry powders together and then squeeze them into a ball'
const words = text.split(' ')
const wordTimes = words.flatMap((_word, index) => [
  Math.floor((index * 5390) / words.length),
  Math.floor(((index + 1) * 5390) / words.length),
])

const labels = {
  hu: {
    play: 'Lejátszás',
    pause: 'Szünet',
    menu: 'Felvétel műveletei',
    edit: 'Átirat szerkesztése',
  },
  en: { play: 'Play', pause: 'Pause', menu: 'Recording actions', edit: 'Edit transcript' },
} as const

test.describe('019-word-playback: the playback screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        timezoneId: 'Europe/Budapest',
        serviceWorkers: 'block',
      })

      test(`AC-21: the marked word, the paused line, the menu note and two recordings pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        // headless browsers differ in whether they play at all: play is a stand-in, the test moves currentTime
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
        await createAccount(language)
        await signInAs(page)
        const label = labels[language]
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)

        const { entryId } = await seedEntry({ bodyMd: 'Spoken', entryDate: today() })
        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text, language: 'en', wordTimes },
        })
        await page.goto(`/entries/${entryId}`)
        await page.getByRole('button', { name: label.play }).click()
        await page.evaluate(() => {
          const audio = document.querySelector('audio')
          if (audio) audio.currentTime = 2.5
        })
        await expect(page.locator('.w-now')).toHaveCount(1)
        await page.getByRole('button', { name: label.pause }).click()
        await expect(page.locator('.w-line')).toHaveCount(1)
        await shot('paused')

        await page.getByRole('button', { name: label.play }).click()
        await page.evaluate(() => {
          const audio = document.querySelector('audio')
          if (audio) {
            audio.pause()
            audio.currentTime = 2.5
            void audio.play()
          }
        })
        await expect(page.locator('.w-now')).toHaveCount(1)
        await shot('hlA')

        const { entryId: old } = await seedEntry({ bodyMd: 'Old', entryDate: today() })
        await seedRecording({ entryId: old, status: 'done', transcript: { text, language: 'en' } })
        await page.goto(`/entries/${old}`)
        await page.getByRole('button', { name: label.menu }).click()
        await expect(page.getByRole('menuitem').first()).toBeVisible()
        await shot('notimings')

        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text, language: 'en', wordTimes },
        })
        await page.goto(`/entries/${entryId}`)
        await expect(page.getByTestId('recording-card')).toHaveCount(2)
        await shot('two')

        // seek: tapping a word shows its time
        await page
          .getByTestId('recording-card')
          .first()
          .getByText('squeeze', { exact: true })
          .click()
        await expect(page.locator('.wbub').first()).toBeVisible()
        await shot('seek')

        // editA: the edit box is open, no marks
        await page.goto(`/entries/${old}`)
        await page.getByRole('button', { name: label.edit }).click()
        await expect(page.getByRole('textbox')).toBeVisible()
        await shot('editA')

        // cloud: a transcript written by a cloud engine
        const { entryId: cloud } = await seedEntry({ bodyMd: 'Cloud', entryDate: today() })
        await seedRecording({
          entryId: cloud,
          status: 'done',
          transcript: { text, language: 'en', wordTimes, model: 'soniox' },
        })
        await page.goto(`/entries/${cloud}`)
        await expect(page.getByTestId('recording-card')).toBeVisible()
        await shot('cloud')

        // follow: a long transcript scrolled by the user while it plays shows the pill
        const long = Array.from({ length: 1500 }, (_, index) => `word${String(index)}`)
        const { entryId: followed } = await seedEntry({ bodyMd: 'Long', entryDate: today() })
        await seedRecording({
          entryId: followed,
          status: 'done',
          transcript: {
            text: long.join(' '),
            language: 'en',
            wordTimes: long.flatMap((_word, index) => [
              Math.floor((index * 5390) / long.length),
              Math.floor(((index + 1) * 5390) / long.length),
            ]),
          },
        })
        await page.goto(`/entries/${followed}`)
        await page.getByRole('button', { name: label.play }).click()
        await page.evaluate(() => {
          const audio = document.querySelector('audio')
          if (!audio) return
          audio.currentTime = 4
          audio.dispatchEvent(new Event('seeked'))
        })
        await expect(page.locator('.w-now')).toBeInViewport()
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200)
        await page.waitForTimeout(1500)
        await page.mouse.move(width === 1280 ? 900 : 200, 300)
        await page.mouse.wheel(0, -6000)
        // the state is what matters here, so make sure the page saw a user scroll
        await page.evaluate(() => window.dispatchEvent(new WheelEvent('wheel')))
        await expect(page.locator('.follow-pill')).toBeVisible()
        await shot('follow')
      })
    })
  }
})
