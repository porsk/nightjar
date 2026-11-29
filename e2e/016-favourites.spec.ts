import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, uniqueIp } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
})

test.describe('016-favourites: the star', () => {
  test('AC-4: star an entry, reload and it is still starred, unstar and it is not', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'A starred day', entryDate: today() })
    await page.goto(`/entries/${entryId}`)
    const star = page.getByRole('button', { name: 'Favourite' })
    await expect(star).toHaveAttribute('aria-pressed', 'false')
    const saved = page.waitForResponse(
      (response) => response.request().method() === 'PATCH' && response.ok(),
    )
    await star.click()
    await expect(star).toHaveAttribute('aria-pressed', 'true')
    await saved
    await page.reload()
    await expect(page.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const unsaved = page.waitForResponse(
      (response) => response.request().method() === 'PATCH' && response.ok(),
    )
    await page.getByRole('button', { name: 'Favourite' }).click()
    await unsaved
    await page.reload()
    await expect(page.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  test('AC-7: after starring on the entry page the timeline card shows the star without a reload', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Card with a star', entryDate: today() })
    await seedEntry({ bodyMd: 'Card without one', entryDate: today() })
    await page.goto('/timeline')
    await page.getByRole('link', { name: /Card with a star/ }).click()
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`))
    await page.getByRole('button', { name: 'Favourite' }).click()
    await expect(page.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // on a wide screen the list sits beside the entry, on a phone Back returns to it
    const back = page.getByRole('link', { name: 'Back' })
    if (await back.isVisible()) await back.click()
    await expect(page.getByRole('link', { name: /Card with a star/ }).locator('.fav')).toBeVisible()
    await expect(page.getByRole('link', { name: /Card without one/ }).locator('.fav')).toHaveCount(
      0,
    )
  })

  test('AC-6: only the starred cards show the star on the timeline, with the text Favourite', async ({
    page,
  }) => {
    await seedEntry({ bodyMd: 'Starred one', entryDate: today(), isFavourite: true })
    await seedEntry({ bodyMd: 'Plain one', entryDate: today() })
    await page.goto('/timeline')
    const starred = page.getByRole('link', { name: /Starred one/ })
    await expect(starred).toContainText('Favourite')
    await expect(page.getByRole('link', { name: /Plain one/ })).not.toContainText('Favourite')
  })
})
