import { expect, test, type Page } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import {
  createAdmin,
  resetDatabase,
  seedEntry,
  seedRecording,
  setDailyPromptSwitch,
  uniqueIp,
  serial,
} from './support/server.ts'

test.use({ serviceWorkers: 'block' })

let headers: Record<string, string>

test.beforeEach(async ({ context }) => {
  await resetDatabase()
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await createAdmin(headers)
})

const strip = (page: Page) => page.getByRole('navigation', { name: 'Settings', exact: true })

serial.describe('012-users-roles: users tab', () => {
  for (const width of [390, 1280]) {
    test(`AC-3: the admin sees every user with role and date at ${String(width)} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await signInAs(page)
      await addUser(page, { name: 'Anna', username: 'anna' })
      await addUser(page, { name: 'Bence', username: 'bence.k', isAdmin: true })
      await page.goto('/settings/users')
      const row = (name: string) =>
        page.locator('.urow').filter({ has: page.getByRole('button', { name: `Edit ${name}` }) })
      await expect(page.getByRole('button', { name: /^Edit / })).toHaveText([
        'Örs',
        'Anna',
        'Bence',
      ])
      await expect(row('Örs')).toContainText('You')
      await expect(row('Anna')).toContainText('User')
      await expect(row('Bence')).toContainText('Admin')
      await expect(page.getByText('There is always at least one admin.')).toBeVisible()
      if (width === 1280) {
        await expect(page.getByText('Last sign-in', { exact: true })).toBeVisible()
        await expect(page.getByText('Created', { exact: true })).toBeHidden()
      }
    })
  }
})

serial.describe('012-users-roles: managing users', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test('AC-5: create a user, sign out, sign in as them and land on Home. AC-26: the picked language sets their UI and journal name', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    await page.goto('/settings/users')
    await page.getByRole('button', { name: 'New user' }).click()
    const dialog = page.getByRole('dialog', { name: 'New user' })
    await dialog.getByLabel('Name', { exact: true }).fill('Bence')
    await dialog.getByLabel('Username').fill(' Bence.K ')
    await dialog.getByLabel('Starting password').fill('starting pass')
    const language = dialog.getByRole('radiogroup', { name: 'Language' })
    await expect(language.getByRole('radio', { name: 'English' })).toBeChecked()
    await language.getByRole('radio', { name: 'Magyar' }).click({ force: true })
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(page.getByRole('button', { name: 'Edit Bence' })).toBeVisible()
    await setDailyPromptSwitch('bence.k', false)

    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const bencePage = await other.newPage()
    await signInAs(bencePage, 'bence.k', 'starting pass')
    await expect(bencePage.getByRole('heading', { level: 1 })).toContainText('Bence')
    await bencePage.goto('/settings/journals')
    await expect(bencePage.getByRole('button', { name: 'Napló szerkesztése' })).toBeVisible()
    await other.close()
  })

  test('AC-6: a new admin sees all eight tabs after signing in', async ({ page, browser }) => {
    await signInAs(page)
    await addUser(page, { name: 'Bence', username: 'bence.k', isAdmin: true })
    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const bencePage = await other.newPage()
    await signInAs(bencePage, 'bence.k', secondPassword)
    await bencePage.goto('/settings/general')
    await expect(strip(bencePage).getByRole('link')).toHaveCount(8)
    await other.close()
  })

  test('AC-9: demoting an admin takes the admin tabs from their open page', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    await addUser(page, { name: 'Anna', username: 'anna', isAdmin: true })
    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const annaPage = await other.newPage()
    await signInAs(annaPage, 'anna', secondPassword)
    await annaPage.goto('/settings/users')
    await expect(annaPage.getByRole('button', { name: 'New user' })).toBeVisible()

    await page.goto('/settings/users')
    await page.getByRole('button', { name: 'Edit Anna' }).click()
    const dialog = page.getByRole('dialog', { name: "Anna's account" })
    await dialog.getByRole('radiogroup').getByText('User', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: 'User' })).toBeChecked()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()

    await expect(annaPage).toHaveURL(/\/settings\/general$/, { timeout: 15_000 })
    await expect(strip(annaPage).getByRole('link')).toHaveCount(6)
    await other.close()
  })

  test('AC-13: with another admin, giving up your own role works and ends on General', async ({
    page,
  }) => {
    await signInAs(page)
    await addUser(page, { name: 'Anna', username: 'anna', isAdmin: true })
    await page.goto('/settings/users')
    await page.getByRole('button', { name: 'Edit Örs' }).click()
    const dialog = page.getByRole('dialog', { name: "Örs's account" })
    await dialog.getByRole('radiogroup').getByText('User', { exact: true }).click()
    await expect(dialog.getByRole('radio', { name: 'User' })).toBeChecked()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(page).toHaveURL(/\/settings\/general$/)
    await expect(strip(page).getByRole('link')).toHaveCount(6)
  })

  test('AC-17: deleting a signed-in user shows them the login and frees the username', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    await addUser(page, { name: 'Anna', username: 'anna' })
    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const annaPage = await other.newPage()
    await signInAs(annaPage, 'anna', secondPassword)
    await annaPage.goto('/settings/general')
    await expect(annaPage.getByRole('radiogroup').first()).toBeVisible()

    await page.goto('/settings/users')
    await page.getByRole('button', { name: 'Edit Anna' }).click()
    await page.getByRole('button', { name: 'Delete user' }).click()
    const confirm = page.getByRole('alertdialog')
    await confirm.getByLabel(/To confirm, type their username/).fill('ANNA')
    await confirm.getByRole('button', { name: 'Delete for good' }).click()
    await expect(page.getByRole('button', { name: 'Edit Anna' })).toBeHidden()

    await expect(annaPage.getByRole('heading', { name: 'Welcome back.' })).toBeVisible({
      timeout: 15_000,
    })
    await addUser(page, { name: 'Anna again', username: 'anna' })
    await other.close()
  })

  test('AC-25: a basic user sees only Local or Cloud on a recording, an admin sees the engine', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    await addUser(page, { name: 'Anna', username: 'anna' })
    const { entryId } = await seedEntry({
      bodyMd: 'Typed too',
      entryDate: '2026-11-26',
      username: 'anna',
    })
    await seedRecording({
      entryId,
      status: 'done',
      username: 'anna',
      transcript: { text: 'Cloud words', language: 'en', model: 'soniox' },
    })
    const own = await seedEntry({ bodyMd: 'Mine', entryDate: '2026-11-26' })
    await seedRecording({
      entryId: own.entryId,
      status: 'done',
      transcript: { text: 'Cloud words too', language: 'en', model: 'soniox' },
    })

    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const annaPage = await other.newPage()
    await signInAs(annaPage, 'anna', secondPassword)
    await annaPage.goto(`/entries/${entryId}`)
    const label = annaPage.locator('.tag .mdl')
    await expect(label).toContainText('Cloud')
    await expect(label).not.toContainText('Soniox')
    await other.close()

    await page.goto(`/entries/${own.entryId}`)
    await expect(page.locator('.tag .mdl')).toContainText('Soniox')
  })
})
