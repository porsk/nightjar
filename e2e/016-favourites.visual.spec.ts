import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedJournal, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

test.describe('016-favourites: the star screens are accessible and fit the screen', () => {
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

      test(`AC-8: a starred entry, a plain entry and the timeline with stars pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        const star = language === 'hu' ? 'Kedvenc' : 'Favourite'
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)

        const { entryId: plain } = await seedEntry({
          bodyMd: 'A plain entry without a star',
          entryDate: today(),
          mood: 3,
        })
        await page.goto(`/entries/${plain}`)
        await expect(page.getByRole('button', { name: star })).toHaveAttribute(
          'aria-pressed',
          'false',
        )
        await shot('star plain')

        const { entryId: starred } = await seedEntry({
          bodyMd:
            'A favourite entry with a long first line that wraps on a narrow screen and keeps going',
          entryDate: today(),
          mood: 4,
          isFavourite: true,
        })
        await page.goto(`/entries/${starred}`)
        await expect(page.getByRole('button', { name: star })).toHaveAttribute(
          'aria-pressed',
          'true',
        )
        await shot('star entry')

        const dreams = await seedJournal({
          name: language === 'hu' ? 'Álmok' : 'Dreams',
          emoji: '🌙',
        })
        await seedEntry({
          bodyMd: 'A starred dream',
          entryDate: today(),
          journalId: dreams,
          isFavourite: true,
        })
        await page.goto('/timeline')
        await expect(page.getByRole('link', { name: /A starred dream/ })).toBeVisible()
        await shot('star timeline')
      })
    })
  }
})
