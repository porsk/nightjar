import { expect, test, type Page } from '@playwright/test'
import { addUser, greetingEn, greetingHu, secondPassword, signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedEntry,
  serialTag,
  setLastSeenVersion,
  uniqueIp,
  uniqueUsername,
} from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'
import {
  adminTagGeometry,
  arrangeNewVersion,
  beforeAll,
  justBelowNewest,
} from './support/whats-new.ts'

test.describe('029-whats-new: the screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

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

      const dialogOf = (page: Page) =>
        page.getByRole('dialog', { name: hu ? 'Újdonságok' : "What's new" })
      const tabsOf = (page: Page) =>
        page.getByRole('navigation', { name: hu ? 'Beállítások' : 'Settings', exact: true })

      test(`AC-17: the sheet, the skipped-version sheet and Névjegy for an admin and a basic user (${tag})`, async ({
        page,
        context,
        browser,
      }, testInfo) => {
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await setLastSeenVersion(justBelowNewest)
        await signInAs(page)
        const dialog = dialogOf(page)
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('button', { name: hu ? 'Rendben' : 'Got it' })).toBeFocused()
        await checkScreen(page, testInfo, 'sheet', tag)
        const stored = page.waitForResponse((response) =>
          response.url().endsWith('/api/v1/me/whats-new/seen'),
        )
        await page.keyboard.press('Escape')
        await stored
        await expect(dialog).toBeHidden()
        expect(
          await page.evaluate(() => document.activeElement?.closest('[role="dialog"]')),
        ).toBeNull()

        await setLastSeenVersion(beforeAll)
        await page.reload()
        await expect(dialog).toBeVisible()
        const box = await dialog.boundingBox()
        const viewport = viewports[width]
        expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - viewport.width / 2)).toBeLessThan(2)
        expect(Math.abs((box?.y ?? 0) + (box?.height ?? 0) / 2 - viewport.height / 2)).toBeLessThan(
          2,
        )
        expect(box?.height ?? 0).toBeLessThanOrEqual(viewport.height * 0.7 + 1)
        const popupTag = await adminTagGeometry(page)
        expect(Math.abs(popupTag.tagLeft - popupTag.textLeft)).toBeLessThanOrEqual(1)
        expect(popupTag.tagTop - popupTag.textBottom).toBeGreaterThanOrEqual(4)
        await checkScreen(page, testInfo, 'sheet skipped', tag)
        await dialog.getByRole('button', { name: hu ? 'Rendben' : 'Got it' }).click()
        await expect(dialog).toBeHidden()

        await page
          .getByRole('link', { name: hu ? 'Beállítások' : 'Settings', exact: true })
          .locator('visible=true')
          .click()
        await tabsOf(page)
          .getByRole('link', { name: hu ? 'Névjegy' : 'About' })
          .click()
        await expect(
          page.getByRole('heading', { level: 2, name: hu ? 'Újdonságok' : "What's new" }),
        ).toBeVisible()
        await expect(page.getByText(hu ? 'Új' : 'New', { exact: true }).first()).toBeVisible()
        await expect(tabsOf(page).getByRole('link')).toHaveCount(8)
        const tagBox = await adminTagGeometry(page)
        expect(Math.abs(tagBox.tagLeft - tagBox.textLeft)).toBeLessThanOrEqual(1)
        expect(tagBox.tagTop - tagBox.textBottom).toBeGreaterThanOrEqual(4)
        await checkScreen(page, testInfo, 'about admin', tag)

        const username = uniqueUsername('anna')
        await addUser(page, { name: 'Anna', username, uiLanguage: language })
        const other = await browser.newContext({
          locale,
          colorScheme,
          viewport: viewports[width],
          serviceWorkers: 'block',
          timezoneId: 'Europe/Budapest',
          extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
        })
        const anna = await other.newPage()
        await signInAs(anna, username, secondPassword)
        await expect(
          anna.getByRole('heading', { name: hu ? greetingHu : greetingEn }),
        ).toBeVisible()
        await anna.goto('/settings/about')
        await expect(tabsOf(anna).getByRole('link')).toHaveCount(6)
        await expect(anna.getByRole('heading', { level: 3 }).first()).toBeVisible()
        await checkScreen(anna, testInfo, 'about basic', tag)
        await other.close()
      })

      test.describe('bar', () => {
        test.use({ serviceWorkers: 'allow' })

        test(
          `AC-17: the update bar does not cover the tab bar, the page end or the follow pill (${tag})`,
          { tag: serialTag },
          async ({ page, context }, testInfo) => {
            await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
            await createAccount(language)
            await seedEntry({ bodyMd: 'Update bar entry', entryDate: '2026-11-26' })
            const newVersion = await arrangeNewVersion(context)
            try {
              await signInAs(page)
              await page
                .getByRole('link', { name: hu ? 'Idővonal' : 'Timeline', exact: true })
                .locator('visible=true')
                .click()
              await newVersion.serverUpdated(page)
              const bar = page.getByText(
                hu ? 'Új verzió érhető el.' : 'A new version is available.',
              )
              await expect(bar).toBeVisible({ timeout: 30_000 })
              await checkScreen(page, testInfo, 'update bar', tag)
              const barBox = await page.locator('.upbar').boundingBox()
              if (width === 390) {
                const tabsBox = await page.locator('nav.tabs').boundingBox()
                expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeLessThanOrEqual(
                  tabsBox?.y ?? 0,
                )
              }
              await page
                .getByRole('link', { name: /Update bar entry/ })
                .first()
                .click()
              await expect(page.locator('.upbar')).toBeVisible()
              const entryBarBox = await page.locator('.upbar').boundingBox()
              await expect
                .poll(
                  () =>
                    page.locator('main').evaluate((main) => {
                      window.scrollTo(0, document.documentElement.scrollHeight)
                      const style = getComputedStyle(main)
                      return (
                        main.getBoundingClientRect().bottom - Number.parseFloat(style.paddingBottom)
                      )
                    }),
                  { timeout: 10_000 },
                )
                .toBeLessThanOrEqual(entryBarBox?.y ?? 0)
              await page.locator('main').evaluate((main) => {
                const pill = document.createElement('button')
                pill.className = 'follow-pill'
                pill.textContent = 'pill'
                main.append(pill)
              })
              const pillBox = await page.locator('.follow-pill').boundingBox()
              expect((pillBox?.y ?? 0) + (pillBox?.height ?? 0)).toBeLessThanOrEqual(
                entryBarBox?.y ?? 0,
              )
            } finally {
              newVersion.restore()
            }
          },
        )
      })
    })
  }
})
