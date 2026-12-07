import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedEntry,
  seedRecording,
  seedTimelineEntry,
  uniqueIp,
} from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.describe('013-mood: the mood screens are accessible and fit the screen', () => {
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

      test(`AC-16: write, after a recording, entry, empty entry and timeline pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        const hu = language === 'hu'
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAccount(language)
        await signInAs(page)

        await page.goto('/write')
        await page.getByRole('radio', { name: hu ? 'Jó' : 'Good' }).click({ force: true })
        await page
          .getByLabel(hu ? 'A bejegyzés szövege' : 'Entry text')
          .fill('A run along the river')
        await expect(page.getByRole('radio', { name: hu ? 'Nagyszerű' : 'Great' })).toBeVisible()
        await checkScreen(page, testInfo, 'face write', tag)

        const { entryId } = await seedEntry({ bodyMd: 'A long entry', entryDate: '2026-11-25' })
        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text: 'A transcript', language: 'en' },
        })
        await page.goto(`/entries/${entryId}`)
        // let the app finish its own navigation before the history state is set by hand
        await expect(page.getByTestId('entry-body')).toBeVisible()
        await page.evaluate(() => {
          const current = window.history.state as { key?: string; idx?: number } | null
          window.history.replaceState(
            { usr: { askMood: true }, key: current?.key ?? 'default', idx: current?.idx ?? 0 },
            '',
          )
        })
        await page.reload()
        await expect(
          page.getByRole('region', { name: hu ? 'Hogy érzed magad?' : 'How are you feeling?' }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'face after', tag)

        await page.getByRole('button', { name: hu ? 'Most nem' : 'Not now' }).click()
        await expect(
          page.getByRole('button', { name: hu ? 'Hangulat hozzáadása' : 'Add a mood' }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'face empty', tag)

        await page.getByRole('button', { name: hu ? 'Hangulat hozzáadása' : 'Add a mood' }).click()
        await page.getByRole('radio', { name: hu ? 'Jó' : 'Good' }).click({ force: true })
        await expect(
          page.getByRole('button', { name: hu ? 'Hangulat: Jó. Módosítás' : 'Mood: Good. Change' }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'face entry', tag)

        for (const [index, mood] of [1, 2, 3, 4, 5, undefined].entries()) {
          await seedTimelineEntry({
            bodyMd: `Mood entry ${String(index)}`,
            entryDate: '2026-11-24',
            createdAt: `2026-11-24T0${String(index)}:00:00Z`,
            ...(mood === undefined ? {} : { mood }),
          })
        }
        await page.goto('/timeline')
        await expect(page.getByRole('link', { name: /Mood entry 4/ })).toBeVisible()
        await checkScreen(page, testInfo, 'face timeline', tag)
      })
    })
  }
})
