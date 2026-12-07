import { expect, test, type Page } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import {
  account,
  freshAccount,
  password,
  serialTag,
  turnTranscriptionOn,
  uniqueUsername,
  uniqueIp,
} from './support/server.ts'

// Mocked responses never reach a page whose service worker handles its requests
test.use({ serviceWorkers: 'block' })

let headers: Record<string, string>

test.beforeEach(async ({ context }, testInfo) => {
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await freshAccount(testInfo, headers)
})

const darkBackground = 'rgb(20, 18, 43)'
const lightBackground = 'rgb(247, 242, 251)'

const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor)

const strip = (page: Page) => page.getByRole('navigation', { name: 'Settings', exact: true })

/** Picks an appearance and waits until the saved setting has reached the server. */
const appearance = (page: Page, name: string) =>
  Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/me/settings') && response.request().method() === 'PATCH',
    ),
    page
      .getByRole('radiogroup', { name: 'Appearance' })
      .getByRole('radio', { name })
      .click({ force: true }),
  ])

test.describe('011-settings-tabs: tabs', () => {
  for (const width of [390, 1280]) {
    test(`AC-1: Settings opens General with eight tabs in order and stays current in the navigation at ${String(width)} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await signInAs(page)
      await page.goto('/settings')
      await expect(page).toHaveURL(/\/settings\/general$/)
      await expect(strip(page).getByRole('link')).toHaveText([
        'General',
        'Journals',
        'Stats',
        'Questions',
        'Transcription',
        'Users',
        'Account',
        'About',
      ])
      await expect(strip(page).getByRole('link', { name: 'General' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      const nav = page.locator(width === 390 ? 'nav.tabs' : 'nav.side')
      await expect(nav.locator('a[aria-current="page"]')).toHaveText('Settings')
      await page.getByRole('link', { name: 'Account' }).click()
      await expect(nav.locator('a[aria-current="page"]')).toHaveText('Settings')
    })
  }

  test('AC-2: a tab click changes the address without a reload, Back returns, and each address opens its tab', async ({
    page,
  }) => {
    await signInAs(page)
    await page.goto('/settings/general')
    await page.evaluate(() => {
      Object.assign(window, { stillHere: true })
    })
    await strip(page).getByRole('link', { name: 'Transcription' }).click()
    await expect(page).toHaveURL(/\/settings\/transcription$/)
    await expect(page.getByRole('switch', { name: 'Transcription' })).toBeVisible()
    await strip(page).getByRole('link', { name: 'Users' }).click()
    await expect(page).toHaveURL(/\/settings\/users$/)
    await expect(page.getByRole('button', { name: 'New user' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/settings\/transcription$/)
    await expect(page.getByRole('switch', { name: 'Transcription' })).toBeVisible()
    expect(await page.evaluate(() => 'stillHere' in window)).toBe(true)

    for (const [tab, visible] of [
      ['general', page.getByRole('radiogroup', { name: 'App language' })],
      ['account', page.getByLabel('Current password')],
      ['users', page.getByRole('button', { name: 'New user' })],
    ] as const) {
      await page.goto(`/settings/${tab}`)
      await expect(visible).toBeVisible()
    }
  })

  test('AC-3: a basic user has six tabs and every other address lands on General', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    const anna = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username: anna })
    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const annaPage = await other.newPage()
    await signInAs(annaPage, anna, secondPassword)
    await annaPage.goto('/settings/general')
    await expect(strip(annaPage).getByRole('link')).toHaveText([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Account',
      'About',
    ])
    for (const path of ['transcription', 'users', 'nope']) {
      await annaPage.goto(`/settings/${path}`)
      await expect(annaPage).toHaveURL(/\/settings\/general$/)
    }
    expect((await other.request.get('/api/v1/admin/users')).status()).toBe(403)
    expect((await other.request.get('/api/v1/admin/transcription')).status()).toBe(403)
    await other.close()
  })
})

test.describe('011-settings-tabs: appearance', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test('AC-6: Light and Dark win over the system, System follows it, also while the page is open', async ({
    page,
  }) => {
    await signInAs(page)
    await page.goto('/settings/general')
    await page.emulateMedia({ colorScheme: 'dark' })
    expect(await background(page)).toBe(darkBackground)

    await appearance(page, 'Light')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await background(page)).toBe(lightBackground)
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f2fb')

    await page.emulateMedia({ colorScheme: 'light' })
    await appearance(page, 'Dark')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    expect(await background(page)).toBe(darkBackground)
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#14122b')

    await appearance(page, 'System')
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/)
    expect(await background(page)).toBe(lightBackground)
    await page.emulateMedia({ colorScheme: 'dark' })
    expect(await background(page)).toBe(darkBackground)
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#14122b')
  })

  test('AC-7: a saved light theme is on the page before the app starts, on login too', async ({
    page,
  }) => {
    await signInAs(page)
    await page.goto('/settings/general')
    await page.emulateMedia({ colorScheme: 'dark' })
    await appearance(page, 'Light')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.addInitScript(() => {
      const seen: { theme: string | undefined; background: string }[] = []
      Object.assign(window, { seen })
      const sample = () => {
        const body = document.querySelector('body')
        if (body) {
          seen.push({
            theme: document.documentElement.dataset['theme'],
            background: getComputedStyle(body).backgroundColor,
          })
        }
        if (seen.length < 60) requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    const frames = async () => {
      await page.waitForFunction(() => (window as unknown as { seen: unknown[] }).seen.length >= 5)
      return page.evaluate(
        () =>
          (window as unknown as { seen: { theme: string | undefined; background: string }[] }).seen,
      )
    }
    await page.goto('/settings/general')
    for (const frame of await frames()) {
      expect(frame.theme).toBe('light')
      expect(frame.background).toBe(lightBackground)
    }

    await page.getByRole('link', { name: 'Account' }).click()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.goto('/login')
    for (const frame of await frames()) expect(frame.theme).toBe('light')
    expect(await background(page)).toBe(lightBackground)
  })

  test('AC-8: the saved theme wins over an old cached one, and blocked storage is no problem', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    await page.goto('/settings/general')
    await appearance(page, 'Light')
    await page.evaluate(() => {
      localStorage.setItem('nightjar.theme', 'dark')
    })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('nightjar.theme')))
      .toBe('light')

    const blocked = await browser.newContext({ extraHTTPHeaders: headers })
    const blockedPage = await blocked.newPage()
    const errors: string[] = []
    blockedPage.on('pageerror', (error) => errors.push(error.message))
    await blockedPage.addInitScript(() => {
      const fail = () => {
        throw new Error('storage is blocked')
      }
      Object.defineProperty(window, 'localStorage', { get: fail })
    })
    await blockedPage.emulateMedia({ colorScheme: 'light' })
    await signInAs(blockedPage)
    await expect(blockedPage.getByRole('heading', { level: 1 })).toBeVisible()
    expect(errors).toEqual([])
    await blocked.close()
  })
})

test.describe('011-settings-tabs: password', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test('AC-11: change the password, sign out, sign in with the new one', async ({ page }) => {
    await signInAs(page)
    await page.goto('/settings/account')
    await page.getByLabel('Current password').fill(password)
    await page.getByLabel('New password', { exact: true }).fill('a much better one')
    await page.getByLabel('New password again').fill('a much better one')
    await page.getByRole('button', { name: 'Change password' }).click()
    await expect(page.locator('main').getByRole('status')).toHaveText(
      'Your password has been changed.',
      {
        timeout: 20_000,
      },
    )
    await expect(page.getByLabel('Current password')).toHaveValue('')

    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await signInAs(page, account.username, 'a much better one')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })

  test('AC-12: a wrong current password is shown under that field', async ({ page }) => {
    await signInAs(page)
    await page.goto('/settings/account')
    await page.getByLabel('Current password').fill('definitely not it')
    await page.getByLabel('New password', { exact: true }).fill('a much better one')
    await page.getByLabel('New password again').fill('a much better one')
    await page.getByRole('button', { name: 'Change password' }).click()
    await expect(page.getByText('The current password is wrong.')).toBeVisible()
    await expect(page.getByLabel('Current password')).toBeFocused()
  })

  test('AC-14: changing the password in one browser signs the other one out', async ({
    page,
    browser,
  }) => {
    await signInAs(page)
    const other = await browser.newContext({ extraHTTPHeaders: headers })
    const otherPage = await other.newPage()
    await signInAs(otherPage)
    await otherPage.goto('/settings/general')
    await expect(otherPage.getByRole('radiogroup', { name: 'App language' })).toBeVisible()

    await page.goto('/settings/account')
    await page.getByLabel('Current password').fill(password)
    await page.getByLabel('New password', { exact: true }).fill('a much better one')
    await page.getByLabel('New password again').fill('a much better one')
    await page.getByRole('button', { name: 'Change password' }).click()
    await expect(page.locator('main').getByRole('status')).toBeVisible({ timeout: 20_000 })

    await expect(otherPage.getByRole('heading', { name: 'Welcome back.' })).toBeVisible({
      timeout: 15_000,
    })
    await page.reload()
    await expect(page.getByLabel('Current password')).toBeVisible()
    await other.close()
  })
})

test.describe('011-settings-tabs: where transcription runs', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test(
    'AC-16: a basic user sees the engine and the line follows the admin switching it',
    { tag: serialTag },
    async ({ page, browser }) => {
      await signInAs(page)
      const anna = uniqueUsername('anna')
      await addUser(page, { name: 'Anna', username: anna })
      await turnTranscriptionOn()
      const other = await browser.newContext({ extraHTTPHeaders: headers })
      const annaPage = await other.newPage()
      await signInAs(annaPage, anna, secondPassword)
      await annaPage.goto('/settings/general')
      await expect(
        annaPage.getByText(/Recordings are transcribed on your own server \(.+\)\./),
      ).toBeVisible()

      expect(
        (
          await page.request.put('/api/v1/admin/transcription/providers/soniox/secrets', {
            data: { apiKey: 'e2e-key-1' },
          })
        ).status(),
      ).toBe(200)
      expect(
        (await page.request.post('/api/v1/admin/transcription/providers/soniox/use')).status(),
      ).toBe(200)
      await expect(
        annaPage.getByText('Recordings are transcribed by a cloud service (Soniox).'),
      ).toBeVisible({ timeout: 15_000 })
      await other.close()
    },
  )
})
