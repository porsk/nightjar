import { expect, test } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import { createAccount, uniqueIp, uniqueUsername } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.describe('011-settings-tabs: every tab state is accessible and fits the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        serviceWorkers: 'block',
      })

      test(`AC-17: general, account, wrong password and done states pass axe and layout (${tag})`, async ({
        page,
        context,
        browser,
      }, testInfo) => {
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAccount(language)
        await signInAs(page)
        const tabs = page.getByRole('navigation', {
          name: language === 'hu' ? 'Beállítások' : 'Settings',
          exact: true,
        })

        await page.goto('/settings/general')
        await expect(page.getByRole('radiogroup').first()).toBeVisible()
        await expect(tabs.getByRole('link')).toHaveCount(8)
        await checkScreen(page, testInfo, 'general admin', tag)

        await page.goto('/settings/transcription')
        await expect(page.getByRole('switch')).toBeVisible()
        await checkScreen(page, testInfo, 'transcription', tag)

        await page.goto('/settings/account')
        await expect(page.locator('#password-current')).toBeVisible()
        await checkScreen(page, testInfo, 'account', tag)

        await page.locator('#password-current').fill('definitely not it')
        await page.locator('#password-next').fill('a much better one')
        await page.locator('#password-again').fill('a much better one')
        await page.locator('form button[type=submit]').click()
        await expect(page.locator('#password-current')).toHaveAttribute('aria-invalid', 'true')
        await checkScreen(page, testInfo, 'account wrong password', tag)

        await page.route('**/api/v1/me/password', (route) => route.fulfill({ status: 204 }))
        await page.locator('form button[type=submit]').click()
        await expect(page.locator('main').getByRole('status')).toBeVisible()
        await checkScreen(page, testInfo, 'account done', tag)
        await page.unroute('**/api/v1/me/password')

        const anna = uniqueUsername('anna')
        await addUser(page, { name: 'Anna', username: anna })
        const other = await browser.newContext({
          extraHTTPHeaders: headers,
          locale,
          colorScheme,
          viewport: viewports[width],
        })
        const annaPage = await other.newPage()
        await signInAs(annaPage, anna, secondPassword)
        await annaPage.request.patch('/api/v1/me/settings', { data: { uiLanguage: language } })
        await annaPage.goto('/settings/general')
        await expect(annaPage.getByRole('radiogroup').first()).toBeVisible()
        await expect(
          annaPage
            .getByRole('navigation', {
              name: language === 'hu' ? 'Beállítások' : 'Settings',
              exact: true,
            })
            .getByRole('link'),
        ).toHaveCount(6)
        await checkScreen(annaPage, testInfo, 'general basic', tag)
        await other.close()
      })
    })
  }
})
