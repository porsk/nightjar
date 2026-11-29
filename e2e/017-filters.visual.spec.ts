import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedJournal, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

test.describe('017-filters: the filter screens are accessible and fit the screen', () => {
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

      test(`AC-22: the sheet, the chips, both empty states and search with filters pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        const hu = language === 'hu'
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)
        const filterButton = page.getByRole('button', { name: hu ? /^Szűrés/ : /^Filter/ })

        const dreams = await seedJournal({ name: hu ? 'Álmok' : 'Dreams', emoji: '🌙' })
        await seedEntry({
          bodyMd: 'The move is on',
          entryDate: today(),
          mood: 4,
          recordingNames: ['a'],
        })
        await seedEntry({
          bodyMd: 'A dream about the move',
          entryDate: today(),
          mood: 5,
          journalId: dreams,
          recordingNames: ['b'],
        })
        await seedEntry({ bodyMd: 'Typed and quiet', entryDate: '2026-03-02', mood: 2 })

        await page.goto('/timeline?fav=1')
        await expect(
          page.getByRole('heading', { name: hu ? 'Még nincs kedvenced' : 'No favourites yet' }),
        ).toBeVisible()
        await shot('filter no favourites')

        await seedEntry({ bodyMd: 'A starred one', entryDate: today(), mood: 5, isFavourite: true })
        await page.goto('/timeline')
        await expect(page.getByRole('link', { name: /A starred one/ })).toBeVisible()
        await filterButton.click()
        await page.getByRole('radio', { name: hu ? 'Ez a hét' : 'This week' }).click()
        await page
          .getByRole('switch', { name: hu ? 'Csak hangfelvétellel' : 'Only with a recording' })
          .click()
        await expect(
          page.getByRole('button', { name: hu ? /bejegyzés mutatása$/ : /^Show \d+ entr/ }),
        ).toBeVisible()
        await shot('filter sheet')
        await page.keyboard.press('Escape')

        await page.goto('/timeline?from=2026-03-01&to=2026-03-31&mood=2,5')
        await expect(page.getByRole('link', { name: /Typed and quiet/ })).toBeVisible()
        await filterButton.click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await shot('filter custom')
        await page.keyboard.press('Escape')

        await page.goto('/timeline?when=week&audio=1')
        await expect(page.getByRole('link', { name: /The move is on/ })).toBeVisible()
        await shot('filter active')
        await page.goto('/timeline?mood=4,5&fav=1')
        await expect(page.getByRole('link', { name: /A starred one/ })).toBeVisible()
        await shot('filter mood')
        await page.goto('/timeline?from=2026-03-01&to=2026-03-15&mood=1&fav=1')
        await expect(
          page.getByRole('heading', { name: hu ? 'Nincs ilyen bejegyzés' : 'No such entries' }),
        ).toBeVisible()
        await shot('filter empty')

        await page.goto('/search?audio=1')
        await page.getByRole('searchbox', { name: hu ? 'Keresés' : 'Search' }).fill('move')
        await expect(page.getByRole('link', { name: /move is on/ })).toBeVisible()
        await shot('filter search')
        await page.goto('/search?fav=1')
        await page.getByRole('searchbox', { name: hu ? 'Keresés' : 'Search' }).fill('move')
        await expect(
          page.getByRole('heading', {
            name: hu ? 'Nincs találat ezekkel a szűrőkkel' : 'No results with these filters',
          }),
        ).toBeVisible()
        await shot('filter search empty')
      })
    })
  }
})
