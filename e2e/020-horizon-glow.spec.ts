import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { account, createAccount, password, uniqueIp } from './support/server.ts'
import { viewports } from './support/visual.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const glow = async (page: Page) => {
  await page.locator('.app').waitFor()
  return page.evaluate(() => {
    const app = document.querySelector('.app')
    if (!app) throw new Error('no .app')
    const style = getComputedStyle(app, '::before')
    const tabs = document.querySelector('nav.tabs')
    return {
      position: style.position,
      bottom: Number.parseFloat(style.bottom),
      top: Number.parseFloat(style.top),
      height: Number.parseFloat(style.height),
      viewport: window.innerHeight,
      tabsTop:
        tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().top : null,
    }
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`020-horizon-glow: ${colorScheme}`, () => {
    test.use({ colorScheme })

    test.beforeEach(async ({ context, page }) => {
      await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
      await createAccount()
      await signInAs(page)
    })

    test.describe('phone', () => {
      test.use({ viewport: viewports[390] })
      test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

      test(`AC-1: the glow is fixed and ends at the top of the tab bar, and it stays put while the page scrolls (${colorScheme})`, async ({
        page,
      }) => {
        await page.goto('/timeline')
        await page.evaluate(() => {
          document.body.style.minHeight = '3000px'
        })
        const before = await glow(page)
        expect(before.position).toBe('fixed')
        expect(before.tabsTop).not.toBeNull()
        expect(before.viewport - before.bottom).toBeCloseTo(before.tabsTop ?? 0, 0)
        await page.evaluate(() => {
          window.scrollTo(0, 900)
        })
        const after = await glow(page)
        expect({ ...after, tabsTop: 0 }).toEqual({ ...before, tabsTop: 0 })
      })

      test(`AC-2: the recorder has the same fixed glow, reaching the bottom of the screen (${colorScheme})`, async ({
        page,
      }) => {
        await page.goto('/record')
        const recorder = await glow(page)
        expect(recorder.position).toBe('fixed')
        expect(recorder.bottom).toBe(0)
      })
    })

    test.describe('desktop', () => {
      test.use({ viewport: viewports[1280] })
      test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

      test(`AC-3: the glow covers the whole viewport as before (${colorScheme})`, async ({
        page,
      }) => {
        await page.goto('/')
        const desktop = await glow(page)
        expect(desktop.position).toBe('fixed')
        expect(desktop.top).toBe(0)
        expect(desktop.bottom).toBe(0)
      })
    })

    for (const width of [390, 1280] as const) {
      test(`AC-4: Ma, the empty Idővonal and the recorder pass axe over the glow at ${String(width)} (${colorScheme})`, async ({
        page,
      }) => {
        test.skip(test.info().project.name !== 'chromium', 'one browser is enough')
        await page.setViewportSize(viewports[width])
        for (const route of ['/', '/timeline', '/record']) {
          await page.goto(route)
          await page.locator('main').waitFor()
          const results = await new AxeBuilder({ page })
            .disableRules(['page-has-heading-one'])
            .analyze()
          expect(results.violations, `${route} ${String(width)}`).toEqual([])
        }
      })
    }
  })
}

test.describe('020-horizon-glow: screens without a tab bar', () => {
  test.use({ viewport: viewports[390] })
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test('AC-5: the intro glow reaches the bottom of the screen', async ({ context, page }) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
    await createAccount('en', false)
    await page.goto('/login')
    await page.getByRole('textbox', { name: /Username/i }).fill(account.username)
    await page.locator('#password').fill(password)
    await page.locator('button[type=submit]').click()
    await expect(page).toHaveURL(/\/intro$/)
    const intro = await glow(page)
    expect(intro.tabsTop).toBeNull()
    expect(intro.bottom).toBe(0)
  })
})
