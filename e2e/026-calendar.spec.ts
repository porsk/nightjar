import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, uniqueIp } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })
test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

const browserNow = new Date('2026-11-26T20:14:00.000Z')

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
  await page.clock.setFixedTime(browserNow)
})

const switchTo = (page: Page, view: 'List' | 'Calendar') =>
  page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: view })

const savedZone = async (page: Page, timeZone: string) => {
  const response = await page.request.patch('/api/v1/me/settings', { data: { timeZone } })
  expect(response.ok()).toBe(true)
}

test.describe('026-calendar: calendar on a real server', () => {
  test('AC-7: the list and the calendar switch both ways and the filter button only belongs to the list', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'A walk by the river', entryDate: '2026-11-25' })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /A walk by the river/ })).toBeVisible()
    await expect(switchTo(page, 'List')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: /^Filter/ })).toBeVisible()

    await switchTo(page, 'Calendar').click()
    await expect(page).toHaveURL(/\/timeline\?view=calendar$/)
    await expect(page.getByRole('button', { name: 'November 2026' })).toBeVisible()
    await expect(switchTo(page, 'Calendar')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('button', { name: /^Filter/ })).toHaveCount(0)

    await switchTo(page, 'List').click()
    await expect(page).toHaveURL(/\/timeline$/)
    await expect(page.getByRole('link', { name: /A walk by the river/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Filter/ })).toBeVisible()
  })

  test('AC-9: pick a day, open its entry, go back, and the same day is still picked', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'Morning thoughts', entryDate: '2026-11-23', mood: 3 })
    await seedEntry({ bodyMd: 'Evening thoughts', entryDate: '2026-11-23', mood: 1 })
    await seedEntry({ bodyMd: 'Quiet day', entryDate: '2026-11-26' })
    await page.goto('/timeline?view=calendar')
    await expect(page.getByRole('heading', { name: 'Today, November 26' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Quiet day/ })).toBeVisible()

    const day = page.getByRole('button', { name: 'Monday, November 23, 2 entries, mood: Low' })
    await day.click()
    await expect(page.getByRole('heading', { name: 'Monday, November 23' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Morning thoughts/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Evening thoughts/ })).toBeVisible()
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/view=calendar&month=2026-11&day=2026-11-23$/)

    await page.getByRole('link', { name: /Morning thoughts/ }).click()
    await expect(page).toHaveURL(/\/entries\/[0-9a-f-]+$/)
    await page.getByRole('link', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { name: 'Monday, November 23' })).toBeVisible()
    await expect(day).toHaveAttribute('aria-pressed', 'true')
  })

  test('AC-10: writing for an empty past day saves the entry on that day and marks it in the calendar', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'Another day', entryDate: '2026-11-25' })
    await page.goto('/timeline?view=calendar')
    await page.getByRole('button', { name: 'Tuesday, November 24, no entries' }).click()
    await expect(page.getByText('Nothing on this day')).toBeVisible()
    await page.getByRole('button', { name: 'Write for this day' }).click()
    await expect(page).toHaveURL(/\/write\?date=2026-11-24$/)
    await expect(page.getByRole('button', { name: /November 24/ })).toBeVisible()

    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/entries') && response.request().method() === 'POST',
    )
    await page.getByLabel('Entry text').fill('I remembered this later')
    await saved
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page).toHaveURL(/\/entries\/[0-9a-f-]+$/)

    const day = await page.request.get('/api/v1/entries?date=2026-11-24')
    expect(((await day.json()) as { items: unknown[] }).items).toHaveLength(1)
    await page.goto('/timeline?view=calendar')
    await expect(page.getByRole('button', { name: 'Tuesday, November 24, 1 entry' })).toBeVisible()
  })

  test('AC-10: a future or broken date in the writer link starts on today', async ({ page }) => {
    for (const date of ['2026-12-01', 'nope']) {
      await page.goto(`/write?date=${date}`)
      await expect(page.getByRole('button', { name: 'Today, November 26' })).toBeVisible()
    }
  })

  test('AC-15: a new user opens the calendar and sees where the days will show up', async ({
    page,
  }) => {
    await page.goto('/timeline')
    await switchTo(page, 'Calendar').click()
    await expect(page.getByText('Your days will show up here')).toBeVisible()
    await expect(page.getByRole('region', { name: /^In / })).toHaveCount(0)
  })

  for (const [zone, now, month, today] of [
    ['Pacific/Auckland', '2026-11-30T11:30:00.000Z', 'December 2026', 'Today, December 1'],
    ['Europe/Budapest', '2026-11-30T11:30:00.000Z', 'November 2026', 'Today, November 30'],
    ['America/Los_Angeles', '2027-01-01T05:00:00.000Z', 'December 2026', 'Today, December 31'],
  ] as const) {
    test(`AC-18: with ${zone} saved and the browser in Budapest the calendar opens on ${month}`, async ({
      page,
    }) => {
      await savedZone(page, zone)
      await page.clock.setFixedTime(new Date(now))
      await page.goto('/timeline?view=calendar')
      await expect(page.getByRole('button', { name: month })).toBeVisible()
      await expect(page.getByRole('heading', { name: today })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Next month' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
      if (zone === 'America/Los_Angeles') {
        await page.getByRole('button', { name: month }).click()
        await expect(page.getByRole('button', { name: 'Next year' })).toHaveAttribute(
          'aria-disabled',
          'true',
        )
      }
    })
  }
})
