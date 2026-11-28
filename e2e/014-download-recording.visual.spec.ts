import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAdmin, resetDatabase, seedEntry, seedRecording, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.describe('014-download-recording: the recording menu is accessible and fits the card', () => {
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

      test(`AC-9: the open menu passes axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        await resetDatabase()
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAdmin(headers, language)
        await signInAs(page)
        const { entryId } = await seedEntry({ bodyMd: 'With audio', entryDate: '2026-11-26' })
        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text: 'A transcript', language: 'en' },
        })
        await page.goto(`/entries/${entryId}`)
        await page
          .getByRole('button', {
            name: language === 'hu' ? 'Felvétel műveletei' : 'Recording actions',
          })
          .click()
        await expect(page.getByRole('menuitem', { name: /^(Download|Letöltés)/ })).toBeVisible()
        await checkScreen(page, testInfo, 'recording menu', tag)
      })
    })
  }
})
