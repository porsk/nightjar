import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedJournal,
  seedPhotos,
  seedTimelineEntry,
  uniqueIp,
} from './support/server.ts'

const evening = new Date('2026-11-26T20:14:00Z')

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

let headers: Record<string, string>

test.beforeEach(async ({ context }) => {
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
})

const settings = (page: Page, data: object) =>
  page.request.patch('/api/v1/me/settings', { headers, data })

const defaultJournalId = async (page: Page) => {
  const response = await page.request.get('/api/v1/journals', { headers })
  const { journals } = (await response.json()) as { journals: { id: string; isDefault: boolean }[] }
  return journals.find((journal) => journal.isDefault)?.id as string
}

/** The fixture lbA: Dóra's four entries plus noise on the days next to them. */
async function seedLbA(dreams: string) {
  const personal = { entryDate: '', createdAt: '' }
  const entry = (entryDate: string, createdAt: string, bodyMd: string, extra: object = {}) =>
    seedTimelineEntry({ ...personal, entryDate, createdAt, bodyMd, ...extra })
  const month = await entry('2026-10-26', '2026-10-26T07:30:00Z', 'Első nap az új irodában.', {
    mood: 3,
  })
  await seedPhotos(month, 2)
  await entry('2025-11-26', '2025-11-26T20:05:00Z', 'Megvettük a vonatjegyeket', {
    mood: 4,
    recordings: [{ status: 'done', durationMs: 72_000, transcript: 'Megvettük a vonatjegyeket' }],
  })
  await entry('2024-11-26', '2024-11-26T06:10:00Z', 'Álmomban a nagyapám kertjében', {
    journalId: dreams,
  })
  await entry('2024-11-26', '2024-11-26T18:40:00Z', 'Leesett az első hó.', {
    mood: 5,
    recordings: [{ status: 'done', durationMs: 45_000, transcript: 'Leesett az első hó.' }],
  })
  await entry('2026-10-25', '2026-10-25T09:00:00Z', 'zaj tegnapelőtt')
  await entry('2025-11-27', '2025-11-27T09:00:00Z', 'zaj másnap')
}

const lookbacks = (page: Page) => page.getByRole('region', { name: /Ezen a napon|On this day/ })

test.describe('027-lookbacks: Ma', () => {
  test('AC-7: with the pill on one journal Ma shows one card per distance, in order, and a card opens its entry', async ({
    page,
  }) => {
    await createAccount('hu')
    const dreams = await seedJournal({ name: 'Álmok' })
    await seedLbA(dreams)
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await settings(page, {
      timeZone: 'Europe/Budapest',
      currentJournalId: await defaultJournalId(page),
    })
    await page.goto('/')

    const region = lookbacks(page)
    const cards = region.getByRole('article')
    await expect(cards).toHaveCount(3)
    await expect(cards.nth(0)).toContainText('Egy hónapja· 2026. okt. 26., hétfő')
    await expect(cards.nth(0)).toContainText('Első nap az új irodában.')
    await expect(cards.nth(0)).toContainText(/8:30\s*·\s*Hangulat: Rendben/)
    await expect(cards.nth(0).getByRole('img', { name: '2 fotó' })).toContainText('+1')
    await expect(cards.nth(1)).toContainText('Egy éve· 2025. nov. 26., szerda')
    await expect(cards.nth(1)).toContainText(/21:05 · 1:12/)
    await expect(cards.nth(2)).toContainText('Két éve· 2024. nov. 26., kedd')
    await expect(cards.nth(2)).toContainText('Leesett az első hó.')
    await expect(cards.nth(2)).toContainText('Nagyszerű')
    await expect(region).not.toContainText('további bejegyzés')

    const upload = page.getByRole('link', { name: 'Hangfájl feltöltése' })
    const order = await page.evaluate(() => {
      const nodes = [
        ...document.querySelectorAll('a[href="/upload"], .lbs, .today > h2.sec'),
      ] as HTMLElement[]
      return nodes.map((node) => (node.matches('.lbs') ? 'lookbacks' : node.tagName))
    })
    expect(order).toEqual(['A', 'lookbacks', 'H2'])
    await expect(upload).toBeVisible()

    const entryLink = cards.nth(1).getByRole('link').first()
    const href = await entryLink.getAttribute('href')
    await entryLink.click()
    await expect(page).toHaveURL(new RegExp(`${href ?? ''}$`))
    await expect(page.getByText('Megvettük a vonatjegyeket').first()).toBeVisible()
  })

  test('AC-8: with all journals each card shows its journal and "+1" opens the list of that day', async ({
    page,
  }) => {
    await createAccount('hu')
    const dreams = await seedJournal({ name: 'Álmok' })
    await seedLbA(dreams)
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await settings(page, { timeZone: 'Europe/Budapest', currentJournalId: null })
    await page.goto('/')

    const cards = lookbacks(page).getByRole('article')
    await expect(cards).toHaveCount(3)
    const two = cards.nth(2)
    await expect(two).toContainText('Álmomban a nagyapám kertjében')
    await expect(two).toContainText('Álmok')
    await expect(two).not.toContainText('Hangulat')
    await two.getByRole('link', { name: '+1 további bejegyzés aznapról' }).click()

    await expect(page).toHaveURL(/\/timeline\?from=2024-11-26&to=2024-11-26$/)
    await expect(page.getByRole('button', { name: /2024\. nov\. 26\./ })).toHaveCount(1)
    await expect(page.getByText('2024. nov. 26. –')).toHaveCount(0)
    await expect(page.getByText('2 bejegyzés', { exact: true })).toBeVisible()
    await expect(page.getByText('Leesett az első hó.')).toBeVisible()
    await expect(page.getByText('Álmomban a nagyapám kertjében')).toBeVisible()
  })

  test('AC-11: switching Visszatekintések off in Settings leaves Ma without the section', async ({
    page,
  }) => {
    await createAccount('hu')
    await seedLbA(await seedJournal({ name: 'Álmok' }))
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await settings(page, { timeZone: 'Europe/Budapest' })
    await page.goto('/')
    await expect(lookbacks(page)).toBeVisible()

    await page.goto('/settings')
    const toggle = page.getByRole('switch', { name: 'Visszatekintések' })
    await expect(toggle).toBeChecked()
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/me/settings') && response.request().method() === 'PATCH',
    )
    await toggle.click()
    await saved
    const asked: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/lookbacks')) asked.push(request.url())
    })
    await page.goto('/')
    await expect(page.getByText('Ma még nincs bejegyzés.')).toBeVisible()
    await expect(lookbacks(page)).toHaveCount(0)
    expect(asked).toEqual([])
  })
})

test.describe('027-lookbacks: the date', () => {
  test.describe('device in another time zone', () => {
    test.use({ timezoneId: 'America/New_York' })

    test('AC-13: Ma asks for the day in the saved time zone, not the device one', async ({
      page,
    }) => {
      await createAccount('hu')
      await seedTimelineEntry({
        bodyMd: 'Csütörtöki emlék',
        entryDate: '2025-11-26',
        createdAt: '2025-11-26T10:00:00Z',
      })
      await seedTimelineEntry({
        bodyMd: 'Pénteki emlék',
        entryDate: '2025-11-27',
        createdAt: '2025-11-27T10:00:00Z',
      })
      await page.clock.setFixedTime(new Date('2026-11-26T23:30:00Z'))
      await signInAs(page)
      await settings(page, { timeZone: 'Europe/Budapest' })
      const asked = page.waitForRequest((request) =>
        request.url().includes('/api/v1/lookbacks?date=2026-11-27'),
      )
      await page.goto('/')
      await asked
      const year = lookbacks(page).getByRole('article').filter({ hasText: 'Egy éve' })
      await expect(year).toContainText('Pénteki emlék')
      await expect(lookbacks(page)).not.toContainText('Csütörtöki emlék')
    })
  })

  test('AC-14: Ma open past midnight moves to the new day by itself', async ({ page }) => {
    await createAccount('hu')
    await seedTimelineEntry({
      bodyMd: 'Csütörtöki emlék',
      entryDate: '2025-11-26',
      createdAt: '2025-11-26T10:00:00Z',
    })
    await seedTimelineEntry({
      bodyMd: 'Pénteki emlék',
      entryDate: '2025-11-27',
      createdAt: '2025-11-27T10:00:00Z',
    })
    await signInAs(page)
    await settings(page, { timeZone: 'Europe/Budapest' })
    await page.clock.install({ time: new Date('2026-11-26T22:58:00Z') })
    await page.goto('/')
    const year = () => lookbacks(page).getByRole('article').filter({ hasText: 'Egy éve' })
    await expect(year()).toContainText('Csütörtöki emlék')
    await expect(page.locator('.date-full')).toHaveText('csütörtök, november 26.')

    await page.clock.runFor(180_000)

    await expect(page.locator('.date-full')).toHaveText('péntek, november 27.')
    await expect(year()).toContainText('Pénteki emlék')
    await expect(year()).not.toContainText('Csütörtöki emlék')
    await expect(page.getByText('Ma még nincs bejegyzés.')).toBeVisible()
  })

  test('AC-14: a tab shown again after midnight shows the new day at once', async ({ page }) => {
    await createAccount('hu')
    await seedTimelineEntry({
      bodyMd: 'Pénteki emlék',
      entryDate: '2025-11-27',
      createdAt: '2025-11-27T10:00:00Z',
    })
    await signInAs(page)
    await settings(page, { timeZone: 'Europe/Budapest' })
    await page.clock.setFixedTime(new Date('2026-11-26T22:58:00Z'))
    await page.goto('/')
    await expect(page.locator('.date-full')).toHaveText('csütörtök, november 26.')

    await page.clock.setFixedTime(new Date('2026-11-27T05:00:00Z'))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

    await expect(page.locator('.date-full')).toHaveText('péntek, november 27.', { timeout: 3000 })
    await expect(lookbacks(page)).toContainText('Pénteki emlék')
  })

  test('AC-15: a look-back whose entry was deleted is gone when the user is back on Ma', async ({
    page,
  }) => {
    await createAccount('en')
    await seedTimelineEntry({
      bodyMd: 'Tickets bought',
      entryDate: '2025-11-26',
      createdAt: '2025-11-26T20:05:00Z',
    })
    await seedTimelineEntry({
      bodyMd: 'First snow',
      entryDate: '2024-11-26',
      createdAt: '2024-11-26T18:40:00Z',
    })
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await settings(page, { timeZone: 'Europe/Budapest' })
    await page.goto('/')
    await expect(lookbacks(page)).toContainText('Tickets bought')

    await lookbacks(page)
      .getByRole('article')
      .filter({ hasText: 'Tickets bought' })
      .getByRole('link')
      .first()
      .click()
    await page.getByRole('link', { name: 'Edit' }).click()
    await page.getByRole('button', { name: 'Delete entry' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page).toHaveURL(/\/$/)

    await expect(lookbacks(page)).toContainText('First snow')
    await expect(lookbacks(page)).not.toContainText('Tickets bought')
  })
})
