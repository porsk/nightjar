import { expect, test, type Page } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import { createAccount, uniqueIp, uniqueUsername } from './support/server.ts'

test.use({ serviceWorkers: 'block', timezoneId: 'Europe/Budapest' })
test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
})

const writeEntry = async (page: Page, bodyMd: string) => {
  const response = await page.request.post('/api/v1/entries', { data: { bodyMd } })
  expect(response.status()).toBe(201)
}

const strip = (page: Page) => page.getByRole('navigation', { name: 'Settings', exact: true })

test.describe('025-user-stats: Stats tab', () => {
  test('AC-8: a basic user opens Stats and sees their own numbers', async ({ page, browser }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username })
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const annaPage = await other.newPage()
    await signInAs(annaPage, username, secondPassword)
    await writeEntry(annaPage, 'Ma reggel korán keltem.')
    await writeEntry(annaPage, 'Duna-parton 2026-ban ő is ott volt')

    await annaPage.goto('/settings/general')
    await expect(strip(annaPage).getByRole('link')).toHaveText([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Account',
      'About',
    ])
    await strip(annaPage).getByRole('link', { name: 'Stats' }).click()
    await expect(annaPage).toHaveURL(/\/settings\/stats$/)
    const tile = (label: string) =>
      annaPage.locator('.tile').filter({ has: annaPage.locator('.l', { hasText: label }) })
    await expect(tile('entries')).toContainText('2')
    await expect(tile('entries')).toContainText('0 with voice')
    await expect(tile('entries')).toContainText('2 written')
    await expect(tile('words written')).toContainText('10')
    await expect(annaPage.getByText('Member since')).toBeVisible()
    await expect(annaPage.getByText('Last sign-in')).toBeVisible()
    await expect(annaPage.getByRole('progressbar', { name: 'The Little Prince' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    )
    await expect(
      annaPage.getByText(
        'An admin sees only totals like these about you. Never your entries or journal names.',
      ),
    ).toBeVisible()
    await other.close()
  })
})

test.describe('025-user-stats: new user', () => {
  test('AC-10: a new user sees the empty block and the first book', async ({ page, browser }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('bence')
    await addUser(page, { name: 'Bence', username, uiLanguage: 'hu' })
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const bencePage = await other.newPage()
    await signInAs(bencePage, username, secondPassword)
    await bencePage.goto('/settings/stats')
    await expect(bencePage.getByText('Itt fogod látni, mennyit meséltél')).toBeVisible()
    await expect(
      bencePage.getByText(/^Az első könyv a listán: Toldi, kb\. 11\s000 szó\.$/),
    ).toBeVisible()
    await expect(bencePage.getByText('Tag vagy')).toBeVisible()
    await expect(bencePage.locator('.tile')).toHaveCount(0)
    await expect(bencePage.getByRole('progressbar')).toHaveCount(0)
    await other.close()
  })
})

test.describe('025-user-stats: admin views', () => {
  test("AC-12: the admin sees Hasn't signed in yet for a user who never did", async ({ page }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('kati')
    await addUser(page, { name: 'Kati', username })
    await page.goto('/settings/users')
    const row = page.locator('.urow').filter({ hasText: username })
    await expect(row).toContainText("Hasn't signed in yet")
    await expect(row).not.toContainText('Signed in')
  })

  test('AC-13: the admin opens a row and sees the overview, then saves the name', async ({
    page,
  }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username })
    await page.goto('/settings/users')
    await page
      .locator('.urow')
      .filter({ hasText: username })
      .getByRole('button', { name: 'Edit Anna' })
      .click()
    const dialog = page.getByRole('dialog', { name: "Anna's account" })
    const overview = dialog.locator('.ov')
    await expect(overview.getByRole('heading', { name: 'Overview' })).toBeVisible()
    await expect(overview.locator('div').filter({ hasText: /^Journals/ })).toContainText('1')
    await expect(overview.locator('div').filter({ hasText: /^Entries/ })).toContainText('0')
    await expect(overview.locator('div').filter({ hasText: /^Last sign-in/ })).toContainText(
      "Hasn't signed in yet",
    )
    await expect(
      overview.getByText("Totals only. You can't see their entries or journal names."),
    ).toBeVisible()
    await dialog.getByLabel('Name', { exact: true }).fill(`Anna-${username}`)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.urow').filter({ hasText: username })).toContainText(
      `Anna-${username}`,
    )
  })

  test('AC-13: with the stats call failing the block shows the error and the name still saves', async ({
    page,
  }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username })
    await page.route('**/api/v1/admin/users/*/stats', (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x' } } }),
    )
    await page.goto('/settings/users')
    await page
      .locator('.urow')
      .filter({ hasText: username })
      .getByRole('button', { name: 'Edit Anna' })
      .click()
    const dialog = page.getByRole('dialog', { name: "Anna's account" })
    await expect(dialog.locator('.ov').getByRole('alert')).toHaveText(
      'Something went wrong. Try again.',
    )
    await dialog.getByLabel('Name', { exact: true }).fill(`Anna-${username}`)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.urow').filter({ hasText: username })).toContainText(
      `Anna-${username}`,
    )
  })
})

test('AC-8: right after signing in, Last sign-in says today', async ({ page }) => {
  await createAccount('en')
  await signInAs(page)
  await page.goto('/settings/stats')
  await expect(page.locator('.vrow').filter({ hasText: 'Last sign-in' })).toContainText('today')
})
