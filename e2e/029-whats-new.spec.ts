import { expect, test, type Page } from '@playwright/test'
import { appVersion } from '../packages/shared/src/version.ts'
import { addUser, greetingEn, greetingHu, secondPassword, signInAs } from './support/accounts.ts'
import {
  account,
  createAccount,
  createAdmin,
  password,
  readIntroSeenAt,
  readLastSeenVersion,
  resetDatabase,
  serial,
  serialTag,
  setLastSeenVersion,
  uniqueIp,
  uniqueUsername,
} from './support/server.ts'
import { arrangeNewVersion, beforeAll, justBelowNewest, newest } from './support/whats-new.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const notice = (page: Page) => page.locator('.upstatus .upbar')

const shortVersion = (version: string) => version.replace(/\.0$/, '')

const noticeText = (language: 'hu' | 'en' = 'hu') =>
  `${language === 'hu' ? 'Új verzió' : 'New version'}: ${shortVersion(newest?.version ?? '')}`

test.describe('029-whats-new: the notice', () => {
  test.beforeEach(async ({ context }) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  })

  test('AC-6: the notice shows once, Újdonságok opens the version card and stores the version, a second browser sees none', async ({
    page,
    browser,
  }) => {
    await createAccount('hu')
    await setLastSeenVersion(justBelowNewest)
    await signInAs(page)
    const bar = notice(page)
    await expect(bar).toContainText(noticeText())
    const seen = page.waitForRequest(
      (request) =>
        request.url().endsWith('/api/v1/me/whats-new/seen') && request.method() === 'POST',
    )
    await bar.getByRole('button', { name: 'Újdonságok' }).click()
    expect((await seen).postDataJSON()).toEqual({ version: appVersion })
    await expect(page).toHaveURL(/\/settings\/about$/)
    const card = page.locator(`[id="v-${newest?.version ?? ''}"]`)
    await expect(card).toBeInViewport()
    await expect(card).toHaveClass(/fresh/)
    await expect(card.getByText('Új', { exact: true })).toBeVisible()
    await expect(bar).toHaveCount(0)
    await expect.poll(() => readLastSeenVersion()).toBe(appVersion)

    await page.goto('/')
    await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
    await expect(bar).toHaveCount(0)

    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const otherPage = await other.newPage()
    await signInAs(otherPage)
    await expect(otherPage.getByRole('heading', { name: greetingHu })).toBeVisible()
    await expect(notice(otherPage)).toHaveCount(0)
    await other.close()
  })

  test('AC-9: the cross hides the notice, stores the version and keeps the page', async ({
    page,
  }) => {
    await createAccount('hu')
    await setLastSeenVersion(justBelowNewest)
    await signInAs(page)
    const bar = notice(page)
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Bezárás' }).click()
    await expect(bar).toHaveCount(0)
    await expect(page).toHaveURL(/\/$/)
    await expect.poll(() => readLastSeenVersion()).toBe(appVersion)
  })

  test('AC-6: on a phone the notice sits above the tab bar and does not cover the page end', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await createAccount('hu')
    await setLastSeenVersion(beforeAll)
    await signInAs(page)
    const bar = notice(page)
    await expect(bar).toBeVisible()
    const barBox = await bar.boundingBox()
    const tabsBox = await page.locator('nav.tabs').boundingBox()
    expect((barBox?.y ?? 0) + (barBox?.height ?? 0)).toBeLessThanOrEqual(tabsBox?.y ?? 0)
    expect(barBox?.height ?? 0).toBeLessThanOrEqual(80)
    await expect(bar).toContainText(noticeText())
  })

  test('AC-8: an account an admin made goes through the intro and sees no notice', async ({
    page,
    browser,
  }) => {
    await createAccount('en')
    await signInAs(page)
    const username = uniqueUsername('bence')
    await addUser(page, { name: 'Bence', username, uiLanguage: 'en' })
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const bence = await other.newPage()
    await bence.goto('/login')
    await bence.getByRole('textbox', { name: /Username/i }).fill(username)
    await bence.locator('#password').fill(secondPassword)
    await bence.locator('button[type=submit]').click()
    await expect(bence).toHaveURL(/\/intro$/)
    await expect(notice(bence)).toHaveCount(0)
    await bence.getByRole('button', { name: 'Close the intro' }).click()
    await expect(bence.getByRole('heading', { name: greetingEn })).toBeVisible()
    await expect(notice(bence)).toHaveCount(0)
    await other.close()
  })

  test('AC-9: a user at the running version loads no notice code and sends no seen call', async ({
    page,
  }) => {
    await createAccount('hu')
    const requests: string[] = []
    page.on('request', (request) => {
      requests.push(new URL(request.url()).pathname)
    })
    await signInAs(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
    expect(requests.some((path) => path.includes('whats-new-notice'))).toBe(false)
    expect(requests).not.toContain('/api/v1/me/whats-new/seen')
  })

  test('AC-9: a user who is behind loads the notice code', async ({ page }) => {
    await createAccount('hu')
    await setLastSeenVersion(justBelowNewest)
    const requests: string[] = []
    page.on('request', (request) => {
      requests.push(new URL(request.url()).pathname)
    })
    await signInAs(page)
    await expect(notice(page)).toBeVisible()
    expect(requests.some((path) => path.includes('whats-new-notice'))).toBe(true)
  })

  test('AC-10: a basic user opens Névjegy with the version, the source and the licence', async ({
    page,
    browser,
  }) => {
    await createAccount('hu')
    await signInAs(page)
    const username = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username, uiLanguage: 'hu' })
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const anna = await other.newPage()
    await signInAs(anna, username, secondPassword)
    await anna.goto('/settings/general')
    const tabs = anna.getByRole('navigation', { name: 'Beállítások', exact: true })
    await expect(tabs.getByRole('link')).toHaveText([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Fiók',
      'Névjegy',
    ])
    await tabs.getByRole('link', { name: 'Névjegy' }).click()
    await expect(anna).toHaveURL(/\/settings\/about$/)
    await expect(anna.getByText(`Nightjar ${appVersion}`)).toBeVisible()
    const source = anna.getByRole('link', { name: /github\.com\/porsk\/nightjar/ })
    await expect(source).toHaveAttribute('href', 'https://github.com/porsk/nightjar')
    await expect(source).toHaveAttribute('target', '_blank')
    await expect(source).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(anna.getByText('AGPL-3.0')).toBeVisible()
    await other.close()
  })

  test('AC-12: Bemutató opens from Névjegy, × goes back there and the flag stays', async ({
    page,
  }) => {
    await createAccount('hu')
    await signInAs(page)
    const before = await readIntroSeenAt()
    await page.goto('/settings/general')
    await expect(page.getByRole('heading', { name: 'Súgó' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Névjegy' }).click()
    await page.getByRole('link', { name: /Bemutató/ }).click()
    await expect(page.getByRole('heading', { name: /Üdv a Nightjarban/ })).toBeVisible()
    await page.getByRole('button', { name: 'Bemutató bezárása' }).click()
    await expect(page).toHaveURL(/\/settings\/about$/)
    expect(await readIntroSeenAt()).toBe(before)
  })
})

serial.describe('029-whats-new: the setup wizard', () => {
  serial.test(
    'AC-8: the first admin goes through the intro and sees no notice',
    async ({ page, context }) => {
      const headers = { 'x-forwarded-for': uniqueIp() }
      await context.setExtraHTTPHeaders(headers)
      await resetDatabase()
      await createAdmin(headers, 'hu', false, false)
      await page.goto('/login')
      await page.getByRole('textbox', { name: /Felhasználónév|Username/i }).fill(account.username)
      await page.locator('#password').fill(password)
      await page.locator('button[type=submit]').click()
      await expect(page).toHaveURL(/\/intro$/)
      await expect(notice(page)).toHaveCount(0)
      await page.getByRole('button', { name: 'Bemutató bezárása' }).click()
      await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
      await expect(notice(page)).toHaveCount(0)
    },
  )
})

test.describe('029-whats-new: the update bar', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')
  test.use({ serviceWorkers: 'allow' })

  test(
    'AC-15: after the stream drops and comes back, the new sw.js shows the bar and Frissítés reloads',
    { tag: serialTag },
    async ({ page, context }) => {
      await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
      await createAccount('hu')
      const newVersion = await arrangeNewVersion(context)
      try {
        await signInAs(page)
        await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
        await expect(page.getByText('Új verzió érhető el.')).toHaveCount(0)
        await newVersion.serverUpdated(page)
        await expect(page.getByText('Új verzió érhető el.')).toBeVisible({ timeout: 30_000 })
        const reloaded = page.waitForEvent('load')
        await page.getByRole('button', { name: 'Frissítés' }).click()
        await reloaded
        await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
        await expect(page.getByText('Új verzió érhető el.')).toHaveCount(0)
      } finally {
        newVersion.restore()
      }
    },
  )
})
