import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { expectLayout } from './support/layout.ts'
import {
  createAdmin,
  resetDatabase,
  seedEntry,
  seedTimelineEntry,
  uniqueIp,
} from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

let headers: Record<string, string>

test.beforeEach(async ({ context, page }) => {
  await resetDatabase()
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await createAdmin(headers)
  await signInAs(page)
})

const pick = (page: Page, name: string) => page.getByRole('radio', { name }).click({ force: true })

test.describe('013-mood: writing and the entry page', () => {
  test('AC-5: write, pick Good, leave, and the entry shows the Good chip', async ({ page }) => {
    await page.goto('/write')
    await pick(page, 'Good')
    await page.getByLabel('Entry text').fill('A run along the river')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page).toHaveURL(/\/entries\/[0-9a-f-]+$/)
    await expect(page.getByRole('button', { name: 'Mood: Good. Change' })).toContainText('Good')
  })

  test('AC-11: the chip opens the picker, a pick saves it, the same pick clears it', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'An old entry', entryDate: '2026-11-25' })
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: 'Add a mood' }).click()
    const card = page.getByRole('region', { name: 'Mood' })
    await card.getByRole('radio', { name: 'Great' }).click({ force: true })
    await expect(page.getByRole('button', { name: 'Mood: Great. Change' })).toBeVisible()
    await expect(card).toBeHidden()

    await page.getByRole('button', { name: 'Mood: Great. Change' }).click()
    await expect(card.getByRole('radio', { name: 'Great' })).toBeChecked()
    await card.getByRole('radio', { name: 'Great' }).click({ force: true })
    await expect(page.getByRole('button', { name: 'Add a mood' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Add a mood' })).toBeVisible()
  })

  test('AC-13: a mood changed on the entry shows on the timeline card without a reload', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Timeline entry', entryDate: '2026-11-25' })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Timeline entry/ })).toBeVisible()
    await page.getByRole('link', { name: /Timeline entry/ }).click()
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`))
    await page.getByRole('button', { name: 'Add a mood' }).click()
    await page.getByRole('radio', { name: 'Okay' }).click({ force: true })
    await expect(page.getByRole('button', { name: 'Mood: Okay. Change' })).toBeVisible()
    // on a wide screen the list sits beside the entry, on a phone Back returns to it
    const back = page.getByRole('link', { name: 'Back' })
    if (await back.isVisible()) await back.click()
    await expect(page.getByRole('link', { name: /Timeline entry/ })).toContainText('Okay')
  })
})

test.describe('013-mood: timeline', () => {
  const moods = [1, 2, 3, 4, 5, undefined]

  for (const width of [390, 1280]) {
    test(`AC-12: every card shows its face and word at ${String(width)} px, and none for no mood`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      for (const [index, mood] of moods.entries()) {
        await seedTimelineEntry({
          bodyMd: `Mood entry ${String(index)}`,
          entryDate: '2026-11-25',
          createdAt: `2026-11-25T0${String(index)}:00:00Z`,
          ...(mood === undefined ? {} : { mood }),
        })
      }
      await page.goto('/timeline')
      const words = ['Rough', 'Low', 'Okay', 'Good', 'Great']
      for (const [index, word] of words.entries()) {
        const card = page.getByRole('link', { name: new RegExp(`Mood entry ${String(index)}`) })
        await expect(card).toContainText(`Mood: ${word}`)
        await expect(card.locator('.sep')).toHaveText('·')
      }
      await expect(page.getByRole('link', { name: /Mood entry 5/ }).locator('.mm')).toHaveCount(0)
      await expectLayout(page, `timeline with moods at ${String(width)}`)
    })
  }
})
