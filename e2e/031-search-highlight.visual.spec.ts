import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedRecording, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const text =
  'Ma reggel korán keltem, és megint eszembe jutott a költözés. Szerintem készen állok rá.'
const words = text.split(' ')
const wordTimes = words.flatMap((_word, index) => [index * 400, index * 400 + 380])

test.describe('031-search-highlight: the highlighted entry is accessible and fits the screen', () => {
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

      test(`AC-12: marks and the chip pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        const { entryId } = await seedEntry({
          bodyMd:
            'A **költözés** sok munka.\n\n- doboz a költözéshez\n- [térkép](https://example.test)',
          entryDate: today(),
        })
        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text, language: 'hu', wordTimes },
        })
        await signInAs(page)
        await page.goto('/search')
        await page
          .getByRole('searchbox', { name: language === 'hu' ? 'Keresés' : 'Search' })
          .fill('koltoz')
        await page.locator('a.hit').first().click()
        await expect(page.locator('mark[data-hit]').first()).toBeVisible()
        await expect(
          page.getByText(language === 'hu' ? 'Kiemelés: koltoz' : 'Highlight: koltoz'),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'highlighted entry', tag)

        await page
          .getByRole('button', { name: language === 'hu' ? 'Kiemelés törlése' : 'Clear highlight' })
          .click()
        await expect(page.locator('mark[data-hit]')).toHaveCount(0)
      })
    })
  }
})
