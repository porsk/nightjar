import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedBulkEntries,
  seedEntry,
  seedJournal,
  uniqueIp,
} from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const daysAgo = (days: number) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(
    new Date(Date.now() - days * 86_400_000),
  )

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
})

const openSheet = async (page: Page) => {
  await page.getByRole('button', { name: /^Filter/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Filter' })
  await expect(sheet).toBeVisible()
  return sheet
}

test.describe('017-filters: the sheet and the timeline', () => {
  test('AC-10: the sheet shows the date, mood and the three switches with nothing selected but Any time', async ({
    page,
  }) => {
    await page.goto('/timeline')
    const sheet = await openSheet(page)
    await expect(sheet.getByRole('radio', { name: 'Any time' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    for (const name of ['This week', 'This month', 'This year']) {
      await expect(sheet.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'false')
    }
    await expect(sheet.getByRole('button', { name: 'From: not set' })).toBeVisible()
    await expect(sheet.getByRole('checkbox')).toHaveCount(5)
    await expect(sheet.getByRole('switch')).toHaveCount(3)
  })

  test('AC-12: This week and a recording show the count, apply it to the list and the URL, then × and Esc change nothing', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'Voice this week', entryDate: today(), recordingNames: ['v1'] })
    await seedEntry({ bodyMd: 'Typed this week', entryDate: today() })
    await seedEntry({ bodyMd: 'Voice long ago', entryDate: daysAgo(90), recordingNames: ['v2'] })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Voice long ago/ })).toBeVisible()
    const sheet = await openSheet(page)
    await sheet.getByRole('radio', { name: 'This week' }).click()
    await sheet.getByRole('switch', { name: 'Only with a recording' }).click()
    await sheet.getByRole('button', { name: 'Show 1 entry' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(/\?when=week&audio=1$/)
    await expect(page.getByRole('link', { name: /Voice this week/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Typed this week/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Voice long ago/ })).toHaveCount(0)

    const again = await openSheet(page)
    await again.getByRole('switch', { name: 'Favourites only' }).click()
    await again.getByRole('button', { name: 'Close' }).click()
    await expect(page).toHaveURL(/\?when=week&audio=1$/)
    await openSheet(page)
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\?when=week&audio=1$/)
  })

  test('AC-15: removing a chip widens the list, clear all shows everything', async ({ page }) => {
    await seedEntry({ bodyMd: 'Voice this week', entryDate: today(), recordingNames: ['v1'] })
    await seedEntry({ bodyMd: 'Voice long ago', entryDate: daysAgo(90), recordingNames: ['v2'] })
    await seedEntry({ bodyMd: 'Typed long ago', entryDate: daysAgo(91) })
    await page.goto('/timeline?when=week&audio=1')
    await expect(page.getByRole('link', { name: /Voice this week/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Voice long ago/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Remove filter: This week' }).click()
    await expect(page.getByRole('link', { name: /Voice long ago/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Typed long ago/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Clear all' }).click()
    await expect(page.getByRole('link', { name: /Typed long ago/ })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Active filters' })).toHaveCount(0)
  })

  test('AC-16: filters that match nothing say so and Clear filters shows everything, favourites alone has its own text', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'The only entry', entryDate: today() })
    await page.goto('/timeline?mood=1')
    await expect(page.getByRole('heading', { name: 'No such entries' })).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.getByRole('link', { name: /The only entry/ })).toBeVisible()
    await page.goto('/timeline?fav=1')
    await expect(page.getByRole('heading', { name: 'No favourites yet' })).toBeVisible()
  })

  test('AC-17: more than 30 matches load the next page of the filtered list on scroll', async ({
    page,
  }) => {
    await seedBulkEntries(40, new Date().toISOString(), { isFavourite: true })
    await seedEntry({ bodyMd: 'Not a favourite', entryDate: today() })
    await page.goto('/timeline?fav=1')
    const cards = page.locator('.timeline a.card')
    await expect(cards).toHaveCount(30)
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
    })
    await expect(cards).toHaveCount(40)
    await expect(page.getByRole('link', { name: /Not a favourite/ })).toHaveCount(0)
  })

  test('AC-18: reload and Back keep the filters and the tab link opens the timeline without them', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'Voice this week', entryDate: today(), recordingNames: ['v1'] })
    await seedEntry({ bodyMd: 'Typed this week', entryDate: today() })
    await page.goto('/timeline')
    const sheet = await openSheet(page)
    await sheet.getByRole('switch', { name: 'Only with a recording' }).click()
    await sheet.getByRole('button', { name: /^Show \d+ entr/ }).click()
    await expect(page).toHaveURL(/\?audio=1$/)
    await expect(page.getByRole('link', { name: /Typed this week/ })).toHaveCount(0)

    await page.reload()
    await expect(page).toHaveURL(/\?audio=1$/)
    await expect(page.getByRole('link', { name: /Voice this week/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Typed this week/ })).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(/\/timeline$/)
    await expect(page.getByRole('link', { name: /Typed this week/ })).toBeVisible()
    await page.goForward()
    await expect(page.getByRole('link', { name: /Typed this week/ })).toHaveCount(0)

    await page.getByRole('link', { name: 'Timeline' }).first().click()
    await expect(page).toHaveURL(/\/timeline$/)
    await expect(page.getByRole('link', { name: /Typed this week/ })).toBeVisible()
  })

  test('AC-19: the journal pill and a mood filter narrow together', async ({ page }) => {
    const dreams = await seedJournal({ name: 'Dreams', emoji: '🌙' })
    await seedEntry({ bodyMd: 'Good dream', entryDate: today(), journalId: dreams, mood: 4 })
    await seedEntry({ bodyMd: 'Sad dream', entryDate: today(), journalId: dreams, mood: 1 })
    await seedEntry({ bodyMd: 'Good day', entryDate: today(), mood: 4 })
    await page.goto('/timeline')
    await page.getByRole('button', { name: /^Journal: All journals/ }).click()
    await page.getByRole('radio', { name: /Dreams/ }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const sheet = await openSheet(page)
    await sheet.getByRole('checkbox', { name: 'Good' }).click()
    await sheet.getByRole('button', { name: /^Show \d+ entr/ }).click()
    await expect(page.getByRole('link', { name: /Good dream/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Sad dream/ })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Good day/ })).toHaveCount(0)
  })

  test('AC-20: search with a filter shows the chip, only matching entries, and keeps the words out of the URL', async ({
    page,
  }) => {
    await seedEntry({
      bodyMd: 'The move with a recording',
      entryDate: today(),
      recordingNames: ['m1'],
    })
    await seedEntry({ bodyMd: 'The move without one', entryDate: today() })
    await page.goto('/search?audio=1')
    await expect(page.getByRole('group', { name: 'Active filters' })).toContainText(
      'With a recording',
    )
    await page.getByRole('searchbox', { name: 'Search' }).fill('move')
    await expect(page.getByText('1 result')).toBeVisible()
    await expect(page.getByRole('link', { name: /with a recording/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /without one/ })).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?audio=1')
  })
})
