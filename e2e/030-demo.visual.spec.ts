import { expect, test } from '@playwright/test'
import { routeTurnstile, signInAdmin, startGuest, useOwnAddress } from './support/demo.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.describe('030-demo: the screens are accessible and fit the screen', () => {
  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      const hu = language === 'hu'
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        serviceWorkers: 'block',
        timezoneId: 'Europe/Budapest',
      })

      test(`AC-3: sign-in, the language popup and the ended screen (${tag})`, async ({
        page,
      }, testInfo) => {
        await useOwnAddress(page)
        await routeTurnstile(page)
        await page.goto('/login')
        await expect(page.getByRole('button', { name: hu ? 'Kipróbálom' : 'Try it' })).toBeVisible()
        await checkScreen(page, testInfo, 'demo sign-in', tag)

        await page.getByRole('button', { name: hu ? 'Kipróbálom' : 'Try it' }).click()
        const popup = page.getByRole('dialog', {
          name: hu ? 'Milyen nyelven próbálnád?' : 'Which language?',
        })
        await expect(popup).toBeVisible()
        await checkScreen(page, testInfo, 'demo popup', tag)

        await page.evaluate(() => {
          localStorage.setItem('demoGuest', '1')
        })
        await page.reload()
        await expect(page.getByRole('heading', { level: 1 })).toContainText(hu ? 'lejárt' : 'ended')
        await checkScreen(page, testInfo, 'demo ended', tag)
      })

      test(`AC-22: Today with the banner and the guest Account tab (${tag})`, async ({
        page,
      }, testInfo) => {
        const address = await useOwnAddress(page)
        await startGuest(page.request, language, address)
        await page.goto('/')
        const banner = page.getByRole('region', { name: hu ? 'Demó' : 'Demo', exact: true })
        await expect(banner).toBeVisible()
        await expect(page.getByText(hu ? /^Ezen a napon/ : /^On this day/).first()).toBeVisible()
        await checkScreen(page, testInfo, 'demo banner', tag)

        await page.goto('/settings/account')
        await expect(page.getByText(hu ? 'Vendégfiók' : 'Guest account')).toBeVisible()
        await checkScreen(page, testInfo, 'demo guest account', tag)
      })

      test(`AC-29: the admin Demo tab and the guest list (${tag})`, async ({
        page,
        request,
      }, testInfo) => {
        const address = await useOwnAddress(page)
        await startGuest(request, language, address)
        await signInAdmin(page.request)
        await page.request.patch('/api/v1/me/settings', { data: { uiLanguage: language } })
        await page.goto('/settings/demo')
        await expect(page.getByRole('heading', { name: hu ? 'Ma' : 'Today' })).toBeVisible()
        await checkScreen(page, testInfo, 'demo admin', tag)

        await page.getByRole('button', { name: hu ? 'Vendégek' : 'Guests' }).click()
        await expect(
          page.getByRole('heading', { name: hu ? 'Vendégek' : 'Guests', level: 1 }),
        ).toBeVisible()
        await expect(page.getByText(/^(guest|vendég)-[0-9a-f]{4}/).first()).toBeVisible()
        await checkScreen(page, testInfo, 'demo guests', tag)
      })
    })
  }
})
