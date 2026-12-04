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
  hu: { play: 'Lejátszás', pause: 'Szünet', menu: 'Felvétel műveletei' },
  en: { play: 'Play', pause: 'Pause', menu: 'Recording actions' },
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
      })
    })
  }
})
