import { expect, test } from '@playwright/test'
import { addUser, signInAs } from './support/accounts.ts'
import { createAdmin, resetDatabase, uniqueIp, serial } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

serial.describe('012-users-roles: the Users screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({ locale, colorScheme, viewport: viewports[width], serviceWorkers: 'block' })

      test(`AC-24: list, create, edit, make admin, last admin and delete pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        const hu = language === 'hu'
        await resetDatabase()
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAdmin(headers, language)
        await signInAs(page)
        await addUser(page, { name: 'Anna', username: 'anna' })
        await addUser(page, { name: 'Bence', username: 'bence.k' })

        await page.goto('/settings/users')
        const rows = page.getByRole('button', { name: hu ? /szerkesztése$/ : /^Edit / })
        await expect(rows).toHaveCount(3)
        await checkScreen(page, testInfo, 'users', tag)

        await page.getByRole('button', { name: hu ? 'Új felhasználó' : 'New user' }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.locator('#user-password')).toBeVisible()
        await dialog.locator('#user-name').fill('Cecil')
        await dialog.locator('#user-username').fill('cecil')
        await dialog.locator('#user-password').fill('starting pass')
        await checkScreen(page, testInfo, 'user create', tag)
        await dialog.getByRole('button', { name: hu ? 'Mégse' : 'Cancel' }).click()
        await expect(dialog).toBeHidden()

        await rows.nth(1).click()
        await expect(dialog.locator('#edit-name')).toBeVisible()
        await checkScreen(page, testInfo, 'user make admin', tag)
        await dialog
          .getByRole('button', { name: hu ? 'Új jelszó beállítása' : 'Set a new password' })
          .click()
        await dialog.locator('#edit-password').fill('a reset password')
        await checkScreen(page, testInfo, 'user edit', tag)

        await dialog
          .getByRole('button', { name: hu ? 'Felhasználó törlése' : 'Delete user' })
          .click()
        const confirm = page.getByRole('alertdialog')
        await expect(confirm).toBeVisible()
        await confirm.locator('#delete-confirm').fill('ann')
        await checkScreen(page, testInfo, 'user delete', tag)
        await confirm.getByRole('button', { name: hu ? 'Mégse' : 'Cancel' }).click()
        await dialog.getByRole('button', { name: hu ? 'Mégse' : 'Cancel' }).click()

        await rows.nth(0).click()
        await expect(
          page.getByRole('radiogroup', { name: hu ? 'Szerep' : 'Role' }),
        ).toHaveAttribute('aria-disabled', 'true')
        await checkScreen(page, testInfo, 'user last admin', tag)
        await expect(page.getByRole('dialog')).toBeVisible()
      })
    })
  }
})
