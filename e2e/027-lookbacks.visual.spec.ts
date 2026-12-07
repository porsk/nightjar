import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedJournal,
  seedPhotos,
  seedTimelineEntry,
  uniqueIp,
} from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const evening = new Date('2026-11-26T20:14:00Z')

type Mode = 'real' | 'month only' | 'slow' | 'failing'

/** Seeds the fixture lbA: three distances, and a day with two entries two years ago. */
async function seedLbA(dreams: string) {
  const month = await seedTimelineEntry({
    bodyMd: 'Első nap az új irodában.',
    entryDate: '2026-10-26',
    createdAt: '2026-10-26T07:30:00Z',
    mood: 3,
  })
  await seedPhotos(month, 2)
  await seedTimelineEntry({
    bodyMd: 'Megvettük a vonatjegyeket',
    entryDate: '2025-11-26',
    createdAt: '2025-11-26T20:05:00Z',
    mood: 4,
    recordings: [{ status: 'done', durationMs: 72_000, transcript: 'Megvettük a vonatjegyeket' }],
  })
  await seedTimelineEntry({
    bodyMd: 'Álmomban a nagyapám kertjében',
    entryDate: '2024-11-26',
    createdAt: '2024-11-26T06:10:00Z',
    journalId: dreams,
  })
  await seedTimelineEntry({
    bodyMd: 'Leesett az első hó.',
    entryDate: '2024-11-26',
    createdAt: '2024-11-26T18:40:00Z',
    mood: 5,
    recordings: [{ status: 'done', durationMs: 45_000, transcript: 'Leesett az első hó.' }],
  })
}

/** The real look-backs route, held back, cut down to one card, or failing. */
async function routeLookbacks(page: Page) {
  const state = { mode: 'real' as Mode, release: () => {} }
  const held = new Promise<void>((resolve) => {
    state.release = resolve
  })
  await page.route('**/api/v1/lookbacks?**', async (route) => {
    if (state.mode === 'failing') {
      await route.fulfill({
        status: 500,
        json: { error: { code: 'internal_error', message: 'x' } },
      })
      return
    }
    if (state.mode === 'slow') await held
    const response = await route.fetch()
    const body = (await response.json()) as { lookbacks: unknown[] }
    await route.fulfill({
      response,
      json: state.mode === 'month only' ? { lookbacks: body.lookbacks.slice(0, 1) } : body,
    })
  })
  return state
}

const box = async (locator: ReturnType<Page['locator']>) => {
  const found = await locator.boundingBox()
  if (!found) throw new Error('element has no box')
  return found
}

test.describe('027-lookbacks: the screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        serviceWorkers: 'block',
        timezoneId: 'Europe/Budapest',
      })

      test(`AC-16: Ma with look-backs, one card, loading, error and the switch pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        const hu = language === 'hu'
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAccount(language)
        const dreams = await seedJournal({ name: 'Álmok' })
        await seedLbA(dreams)
        await page.clock.setFixedTime(evening)
        await signInAs(page)
        await page.request.patch('/api/v1/me/settings', {
          headers,
          data: { timeZone: 'Europe/Budapest' },
        })
        const server = await routeLookbacks(page)
        const region = page.getByRole('region', { name: hu ? 'Ezen a napon' : 'On this day' })
        const cards = region.getByRole('article')
        const todayHeading = page.getByRole('heading', {
          name: hu ? 'Mai bejegyzések' : "Today's entries",
        })

        await page.goto('/')
        await expect(cards).toHaveCount(3)
        await expect(region).toContainText('Álmok')
        await checkScreen(page, testInfo, 'lookbacks all journals', tag)

        const more = region.getByRole('link', {
          name: hu ? '+1 további bejegyzés aznapról' : '+1 more from that day',
        })
        expect((await box(more)).height).toBeGreaterThanOrEqual(44)

        const first = await box(cards.nth(0))
        if (width === 390) {
          const row = region.locator('.lbrow')
          const sizes = await row.evaluate((element) => ({
            scroll: element.scrollWidth,
            client: element.clientWidth,
            page: document.documentElement.scrollWidth,
          }))
          expect(sizes.scroll).toBeGreaterThan(sizes.client)
          expect(sizes.page).toBeLessThanOrEqual(width)
          expect(first.x).toBeCloseTo((await box(page.getByRole('heading', { level: 1 }))).x, 0)
          const second = await box(cards.nth(1))
          expect(second.x).toBeLessThan(width)
          expect(second.x + second.width).toBeGreaterThan(width)
        } else {
          const second = await box(cards.nth(1))
          expect(second.y).toBeGreaterThan(first.y + first.height - 1)
          expect(second.x).toBeCloseTo(first.x, 0)
          expect(first.y + first.height).toBeLessThan((await box(todayHeading)).y)
        }

        await cards.nth(0).getByRole('link').first().focus()
        await page.keyboard.press('Tab')
        await expect(cards.nth(1).getByRole('link').first()).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(cards.nth(2).getByRole('link').first()).toBeFocused()

        await page.request.patch('/api/v1/me/settings', {
          headers,
          data: { currentJournalId: dreams },
        })
        await page.goto('/')
        await expect(cards).toHaveCount(1)
        await expect(region).toContainText('Álmomban a nagyapám kertjében')
        await checkScreen(page, testInfo, 'lookbacks one journal', tag)

        await page.request.patch('/api/v1/me/settings', {
          headers,
          data: { currentJournalId: null },
        })
        await page.goto('/timeline?from=2024-11-26&to=2024-11-26')
        await expect(
          page.getByText(hu ? '2 bejegyzés' : '2 entries', { exact: true }),
        ).toBeVisible()
        await expect(page.getByText('Leesett az első hó.')).toBeVisible()
        await checkScreen(page, testInfo, 'lookbacks one day', tag)

        server.mode = 'month only'
        await page.goto('/')
        await expect(cards).toHaveCount(1)
        const one = await box(cards.nth(0))
        const rowBox = await box(region.locator('.lbrow'))
        expect(one.width).toBeGreaterThan(rowBox.width - 44)
        expect(
          await region.locator('.lbrow').evaluate((row) => row.scrollWidth === row.clientWidth),
        ).toBe(true)
        await checkScreen(page, testInfo, 'lookbacks one', tag)

        server.mode = 'slow'
        await page.goto('/')
        await expect(page.locator('.lbs.skel')).toBeVisible()
        await expect(page.locator('.lbs.skel .lb')).toHaveCount(2)
        await checkScreen(page, testInfo, 'lookbacks loading', tag)
        server.release()

        server.mode = 'failing'
        await page.goto('/')
        const line = page.getByRole('status').filter({
          hasText: hu
            ? 'Az emlékeket most nem sikerült betölteni.'
            : "Couldn't load your memories right now.",
        })
        await expect(line).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        const retry = line.getByRole('button', { name: hu ? 'Újra' : 'Retry' })
        expect((await box(retry)).height).toBeGreaterThanOrEqual(44)
        await checkScreen(page, testInfo, 'lookbacks error', tag)

        await page.goto('/settings')
        await expect(
          page.getByRole('heading', { level: 2, name: hu ? 'Ma oldal' : 'Today page' }),
        ).toBeVisible()
        await expect(
          page.getByRole('switch', { name: hu ? 'Visszatekintések' : 'Look-backs' }),
        ).toBeChecked()
        if (!hu) {
          await expect(
            page.getByText(
              'Old entries from this same day: a month ago, a year ago, two years ago…',
            ),
          ).toBeVisible()
        }
        await checkScreen(page, testInfo, 'lookbacks setting', tag)
      })
    })
  }
})
