import { expect, test, type Page } from '@playwright/test'
import {
  audioAt,
  budapestToday,
  demoNumbers,
  guestGreeting,
  routeTurnstile,
  signInAdmin,
  standInForPlayback,
  startGuest,
  useOwnAddress,
} from './support/demo.ts'
import { adminUsername, password } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

let address = ''

test.beforeEach(async ({ page }) => {
  address = await useOwnAddress(page)
  await routeTurnstile(page)
})

const tryIt = async (page: Page, language: 'Magyar' | 'English') => {
  await page.goto('/login')
  await page.getByRole('button', { name: /^(Try it|Kipróbálom)$/ }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${language}`) })
    .click()
}

const banner = (page: Page, name = 'Demo') => page.getByRole('region', { name, exact: true })

interface TimelineItem {
  id: string
  entryDate: string
  mood: number | null
  journalId: string
  isFavourite: boolean
  hasRecordings: boolean
  photoCount: number
  firstPhotoId: string | null
  excerpt: string | null
}

const timelineOf = async (page: Page) => {
  const response = await page.request.get('/api/v1/entries?limit=100')
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { items: TimelineItem[] }).items
}

test.describe('030-demo: try it on a demo instance', () => {
  test('AC-3: the sign-in page offers Try it, and the form only appears behind Sign in', async ({
    page,
  }) => {
    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Try it' })).toBeVisible()
    await expect(page.getByLabel('Username')).toHaveCount(0)

    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByLabel('Username').fill(adminUsername)
    await page.locator('#password').fill(password)
    await page.locator('button[type=submit]').click()
    await expect(page).toHaveURL(/\/$/)
    await expect(banner(page)).toHaveCount(0)
  })

  test('AC-5: English makes a guest with the English sample journal, signed in on Today with the banner', async ({
    page,
  }) => {
    await tryIt(page, 'English')
    await expect(page.getByText(guestGreeting.en)).toBeVisible()
    await expect(banner(page)).toContainText(/deleted in 2[34] hours/)
    const me = (await (await page.request.get('/api/v1/me')).json()) as Record<string, unknown>
    expect(me).toMatchObject({
      name: 'Guest',
      uiLanguage: 'en',
      entryLanguage: 'en',
      timeZone: 'Europe/Budapest',
    })
    await page.goto('/timeline')
    await expect(
      page.getByRole('link', { name: /Finished the last chapter of Treasure Island/ }),
    ).toBeVisible()
  })

  test('AC-6: Magyar makes a Hungarian guest with the Hungarian sample journal', async ({
    page,
  }) => {
    await tryIt(page, 'Magyar')
    await expect(page.getByText(guestGreeting.hu)).toBeVisible()
    await expect(banner(page, 'Demó')).toContainText('múlva törlődik')
    const me = (await (await page.request.get('/api/v1/me')).json()) as Record<string, unknown>
    expect(me).toMatchObject({ name: 'Vendég', uiLanguage: 'hu', entryLanguage: 'hu' })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Kávé az erkélyen/ })).toBeVisible()
  })

  test('AC-7: a failed bot check shows the check line, counts a blocked try and makes no guest', async ({
    page,
    request,
  }) => {
    await signInAdmin(request)
    const before = await demoNumbers(request)
    await routeTurnstile(page, 'fail')
    await tryIt(page, 'English')
    await expect(page.getByRole('alert')).toContainText('The check didn’t go through.')
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    const after = await demoNumbers(request)
    expect(after.today.blocked).toBeGreaterThan(before.today.blocked)
    expect((await page.request.get('/api/v1/me')).status()).toBe(401)
  })
})

test.describe('030-demo: the sample journal', () => {
  test('AC-11: the timeline holds the sample entries in 3 journals with moods, favourites and 4 photos that load', async ({
    page,
  }) => {
    await startGuest(page.request, 'en', address)
    const items = await timelineOf(page)
    expect(items.length).toBeGreaterThanOrEqual(15)
    expect(new Set(items.map((item) => item.excerpt)).size).toBeGreaterThan(10)
    expect(items.filter((item) => item.mood !== null).length).toBeGreaterThan(10)
    expect(items.filter((item) => item.isFavourite).length).toBeGreaterThanOrEqual(2)
    expect(new Set(items.map((item) => item.journalId)).size).toBe(3)
    expect(items.reduce((total, item) => total + item.photoCount, 0)).toBe(4)

    const withPhoto = items.filter((item) => item.firstPhotoId)
    expect(withPhoto).toHaveLength(4)
    for (const item of withPhoto) {
      for (const suffix of ['', '/thumb']) {
        const photo = await page.request.get(`/api/v1/photos/${item.firstPhotoId ?? ''}${suffix}`)
        expect(photo.status()).toBe(200)
        expect(photo.headers()['content-type']).toMatch(/^image\//)
      }
    }

    await page.goto('/timeline')
    await expect(
      page.getByRole('link', { name: /Finished the last chapter of Treasure Island/ }),
    ).toBeVisible()
  })

  test('AC-11: the voice entry plays with the word at the current time marked', async ({
    page,
  }) => {
    await standInForPlayback(page)
    await startGuest(page.request, 'en', address)
    const voice = (await timelineOf(page)).find((item) => item.hasRecordings)
    expect(voice).toBeDefined()
    await page.goto(`/entries/${voice?.id ?? ''}`)

    const source = await page.locator('audio').getAttribute('src')
    expect((await page.request.get(source ?? '')).status()).toBe(200)
    await expect(page.getByTestId('transcript')).toContainText('Swirl the two dry powders')

    await page.getByRole('button', { name: 'Play' }).click()
    await audioAt(page, 0.1)
    await expect(page.locator('.w-now')).toHaveText('Swirl')
    await audioAt(page, 2.5)
    await expect(page.locator('.w-now')).toHaveCount(1)
    await expect(page.locator('.w-now')).not.toHaveText('Swirl')
  })

  test('AC-11: search finds a word from a sample entry', async ({ page }) => {
    await startGuest(page.request, 'en', address)
    await page.goto('/search')
    await page.getByRole('searchbox', { name: 'Search' }).fill('sourdough')
    await expect(page.locator('a.hit').first()).toContainText(/sourdough/i)
  })

  test('AC-12: Today shows look-backs from a month and a year ago, the calendar has mood faces, and nothing is dated in the future', async ({
    page,
  }) => {
    await startGuest(page.request, 'en', address)
    const items = await timelineOf(page)
    expect(items.every((item) => item.entryDate <= budapestToday())).toBe(true)

    await page.goto('/')
    await expect(page.getByText(/^A month ago/)).toBeVisible()
    await expect(page.getByText(/^A year ago/)).toBeVisible()

    await page.goto('/timeline?view=calendar')
    await expect(
      page.getByRole('group').locator('button[aria-label*="mood:"]').first(),
    ).toBeVisible()
    expect(
      await page.getByRole('group').locator('button[aria-label*="mood:"]').count(),
    ).toBeGreaterThan(3)
  })

  test('AC-13: the intro and the what is new popup do not show for a guest', async ({ page }) => {
    await tryIt(page, 'English')
    await expect(page.getByText(guestGreeting.en)).toBeVisible()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

test.describe('030-demo: limits', () => {
  test('AC-16: with 5 new entries the write button shows the limit message instead of opening the writer', async ({
    page,
  }) => {
    await startGuest(page.request, 'en', address)
    for (let index = 0; index < 5; index++) {
      const response = await page.request.post('/api/v1/entries', {
        data: { bodyMd: `My own entry ${String(index)}` },
      })
      expect(response.status()).toBe(201)
    }
    const sixth = await page.request.post('/api/v1/entries', { data: { bodyMd: 'One too many' } })
    expect(sixth.status()).toBe(403)

    const status = page.waitForResponse('**/api/v1/demo/status')
    await page.goto('/')
    await status
    await page.getByRole('button', { name: /^(I'd rather write|Answer in writing)$/ }).click()
    const notice = page.getByTestId('limit-entries')
    await expect(notice).toContainText('You’ve made 5 new entries.')
    await expect(notice).toContainText('Delete one, or start over.')
    await expect(page).toHaveURL(/\/$/)
  })
})

test.describe('030-demo: banner, start over, ended and guest settings', () => {
  test('AC-22: every signed-in page has the banner, in English and in Hungarian', async ({
    page,
  }) => {
    await startGuest(page.request, 'en', address)
    for (const path of ['/', '/timeline', '/search', '/settings/general']) {
      await page.goto(path)
      await expect(banner(page)).toContainText(/Demo.*deleted in 2[34] hours.*Start over/)
    }

    await page.request.patch('/api/v1/me/settings', { data: { uiLanguage: 'hu' } })
    await page.goto('/timeline')
    await expect(banner(page, 'Demó')).toContainText(/Demó.*múlva törlődik.*Újrakezdés/)
  })

  test('AC-23: Start over deletes the guest and signs in a new one with a fresh sample journal', async ({
    page,
    request,
  }) => {
    const first = await startGuest(page.request, 'en', address)
    await signInAdmin(request)
    const before = await demoNumbers(request)

    await page.goto('/')
    await banner(page).getByRole('button', { name: 'Start over' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Start over?' })
    await dialog.getByRole('button', { name: 'Start over' }).click()
    await expect(dialog).toBeHidden()
    await expect(banner(page)).toBeVisible()

    const second = (await (await page.request.get('/api/v1/me')).json()) as {
      id: string
      uiLanguage: string
    }
    expect(second.id).not.toBe(first.id)
    expect(second.uiLanguage).toBe('en')
    expect((await timelineOf(page)).length).toBeGreaterThanOrEqual(15)
    const after = await demoNumbers(request)
    expect(after.today.guests).toBeGreaterThan(before.today.guests)

    const guests = (await (await request.get('/api/v1/admin/demo/guests')).json()) as {
      code: string
    }[]
    expect(guests.map((guest) => guest.code)).not.toContain(`guest-${first.username.slice(6, 10)}`)
  })

  test('AC-24: a browser whose guest is gone sees the ended screen, and New demo opens the popup', async ({
    page,
    context,
  }) => {
    await tryIt(page, 'English')
    await expect(banner(page)).toBeVisible()

    await context.clearCookies()
    await page.goto('/login')
    await expect(
      page.getByRole('heading', { name: 'Your demo ended and everything was deleted.' }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'New demo' }).click()
    await expect(page.getByRole('dialog', { name: 'Which language?' })).toBeVisible()
  })

  test('AC-25: guest settings have six tabs, Account shows the guest line and Start over, and there is no sign-out', async ({
    page,
  }) => {
    await startGuest(page.request, 'en', address)
    await page.goto('/settings/general')
    const tabs = page.getByRole('navigation', { name: 'Settings', exact: true })
    await expect(tabs.getByRole('link')).toHaveText([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Account',
      'About',
    ])

    await tabs.getByRole('link', { name: 'Account' }).click()
    await expect(page.getByText('Guest account')).toBeVisible()
    await expect(page.getByText(/^Deleted in 2[34] hours$/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start over' })).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
    await expect(page.getByLabel('Username')).toHaveCount(0)
  })
})

test.describe('030-demo: admin Demo tab', () => {
  test('AC-29: the owner sees a Demo tab after Users with the numbers, the chart and the guest list', async ({
    page,
    request,
  }) => {
    await signInAdmin(page.request)
    await startGuest(request, 'hu', address)

    await page.goto('/settings/general')
    const tabs = page.getByRole('navigation', { name: 'Settings', exact: true })
    await expect(tabs.getByRole('link')).toHaveText([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Transcription',
      'Users',
      'Demo',
      'Account',
      'About',
    ])
    await tabs.getByRole('link', { name: 'Demo' }).click()

    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'All time' })).toBeVisible()
    await expect(page.getByRole('progressbar', { name: 'new guests' })).toBeVisible()
    await expect(page.getByRole('progressbar', { name: 'minutes transcribed' })).toBeVisible()
    await expect(page.getByText('live guests')).toBeVisible()
    await expect(page.getByText('blocked tries')).toBeVisible()
    await expect(page.getByRole('img', { name: /^Hungarian \d+%, English \d+%$/ })).toBeVisible()
    await expect(page.getByRole('img', { name: 'New guests per day, 90 days' })).toBeVisible()
    await expect(page.locator('.bars90 i')).toHaveCount(90)

    await page.getByRole('button', { name: 'Guests' }).click()
    await expect(page.getByRole('heading', { name: 'Guests', level: 1 })).toBeVisible()
    const rows = page.getByRole('table', { name: 'Guests' }).getByRole('row')
    await expect(rows.nth(1)).toContainText(/^(guest|vendég)-[0-9a-f]{4}/)
    await expect(page.getByText('Coffee on the')).toHaveCount(0)
    await page.getByRole('button', { name: 'Demo', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  })

  test('AC-29: a normal user has no Demo tab and the numbers are refused', async ({
    request,
    browser,
    baseURL,
  }) => {
    await signInAdmin(request)
    const created = await request.post('/api/v1/admin/users', {
      data: {
        name: 'Plain',
        username: `plain-${String(Date.now())}`,
        isAdmin: false,
        password,
        uiLanguage: 'en',
      },
    })
    expect(created.status()).toBe(201)
    const { username } = (await created.json()) as { username: string }

    const context = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      locale: 'en-US',
      serviceWorkers: 'block',
    })
    const plain = await context.newPage()
    const signedIn = await context.request.post('/api/v1/auth/sign-in/username', {
      data: { username, password },
    })
    expect(signedIn.ok()).toBe(true)
    expect((await context.request.get('/api/v1/admin/demo')).status()).toBe(403)
    await plain.goto('/settings/demo')
    await expect(plain).toHaveURL(/\/intro$/)
    await plain.getByRole('button', { name: 'Close the intro' }).click()
    await plain.goto('/settings/demo')
    await expect(plain).toHaveURL(/\/settings\/general$/)
    await expect(
      plain.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link', {
        name: 'Demo',
      }),
    ).toHaveCount(0)
    await context.close()
  })
})
