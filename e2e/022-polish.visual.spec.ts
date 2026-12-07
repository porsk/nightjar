import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedEntry,
  seedPhotos,
  seedTimelineEntry,
  seedJournal,
  uniqueIp,
} from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

/** Holds the answers of the matching requests for `ms`, so a loading state stays on screen. */
const slow = (page: Page, pattern: string, ms = 2500) =>
  page.route(pattern, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.fallback()
  })

test.describe('022-polish: the polished screens are accessible and fit the screen', () => {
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

      test(`AC-14: Ma, the tab bar, the lists and the viewer (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(180_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        const { entryId } = await seedEntry({ bodyMd: 'Fotós nap', entryDate: today() })
        await seedPhotos(entryId, 2)
        await seedJournal({ name: 'Munka', emoji: '💼' })
        await signInAs(page)
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)

        await page.goto('/')
        await expect(page.locator('.greet')).toBeVisible()
        await shot('ma-fixed')
        for (const path of ['/timeline', '/search', '/settings/general']) {
          await page.goto(path)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          await shot(`page-${path.replaceAll('/', '-')}`)
        }
        await page.goto(`/entries/${entryId}`)
        await page.locator('.pt-open').first().click()
        await expect(page.locator('.pviewer')).toBeVisible()
        await shot('viewer')
      })

      test(`AC-14: the loading states and the busy button (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(240_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        const entryId = await seedTimelineEntry({
          bodyMd: 'Kávé a reggelen',
          entryDate: today(),
          createdAt: new Date().toISOString(),
        })
        await signInAs(page)
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)

        await slow(page, '**/api/v1/entries?**')
        await page.goto('/')
        await expect(page.locator('[aria-busy="true"] .card').first()).toBeVisible()
        await shot('skeleton-ma')
        await page.goto('/timeline')
        await expect(page.locator('[aria-busy="true"] .card').first()).toBeVisible()
        await shot('skeleton-timeline')
        await page.unroute('**/api/v1/entries?**')

        await slow(page, `**/api/v1/entries/${entryId}`)
        await page.goto(`/entries/${entryId}`)
        await expect(page.locator('[aria-busy="true"]').first()).toBeVisible()
        await shot('skeleton-entry')
        await page.goto(`/entries/${entryId}/edit`)
        await expect(page.locator('[aria-busy="true"]').first()).toBeVisible()
        await shot('skeleton-writer')
        await page.unroute(`**/api/v1/entries/${entryId}`)

        await slow(page, '**/api/v1/search')
        await page.goto('/search')
        await page.getByRole('searchbox').fill('kávé')
        await expect(page.locator('[aria-busy="true"] .card').first()).toBeVisible({
          timeout: 10_000,
        })
        await shot('skeleton-search')
        await page.unroute('**/api/v1/search')

        await slow(page, '**/api/v1/journals')
        await page.goto('/settings/journals')
        await expect(page.locator('[aria-busy="true"] .skrow').first()).toBeVisible()
        await shot('skeleton-settings')
        await page.unroute('**/api/v1/journals')

        await slow(page, '**/api/v1/me')
        await page.goto('/')
        await expect(page.locator('.start .brand')).toBeVisible({ timeout: 5000 })
        await shot('start')
      })
    })
  }
})
