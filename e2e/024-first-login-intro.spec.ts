import { expect, test, type Page } from '@playwright/test'
import { addUser, greetingHu, secondPassword, greetingEn } from './support/accounts.ts'
import {
  account,
  createAccount,
  createAdmin,
  password,
  readIntroSeenAt,
  resetDatabase,
  seedJournal,
  serial,
  setTranscriptionFlag,
  uniqueIp,
  uniqueUsername,
} from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const signIn = async (page: Page, username = account.username, secret = password) => {
  await page.goto('/login')
  await page.getByRole('textbox', { name: /Felhasználónév|Username/i }).fill(username)
  await page.locator('#password').fill(secret)
  await page.locator('button[type=submit]').click()
}

test.describe('024-first-login-intro: the intro', () => {
  test.beforeEach(async ({ context }) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  })

  test('AC-3: a first sign-in lands on the intro, and a second browser then opens Ma', async ({
    page,
    browser,
  }) => {
    await createAccount('en', false)
    await signIn(page)
    await expect(page).toHaveURL(/\/intro$/)
    await expect(page.getByRole('heading', { name: /Welcome to Nightjar/ })).toBeVisible()
    for (const path of ['/timeline', `/entries/${crypto.randomUUID()}`]) {
      await page.goto(path)
      await expect(page).toHaveURL(/\/intro$/)
    }
    await page.getByRole('button', { name: 'Close the intro' }).click()
    await expect(page.getByRole('heading', { name: greetingEn })).toBeVisible()

    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const otherPage = await other.newPage()
    await signIn(otherPage)
    await expect(otherPage.getByRole('heading', { name: greetingEn })).toBeVisible()
    await other.close()
  })

  test('AC-5: an account an admin made gets the note, in its language, and the basic tips', async ({
    page,
    browser,
  }) => {
    await createAccount('en')
    await signIn(page)
    await expect(page.getByRole('heading', { name: greetingEn })).toBeVisible()
    const benceName = uniqueUsername('bence')
    await addUser(page, { name: 'Bence', username: benceName, uiLanguage: 'hu' })
    const other = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
      serviceWorkers: 'block',
    })
    const bence = await other.newPage()
    await signIn(bence, benceName, secondPassword)
    await expect(bence.getByRole('heading', { name: 'Üdv a Nightjarban, Bence!' })).toBeVisible()
    await expect(bence.getByText(/A fiókodat a rendszergazda hozta létre/)).toBeVisible()
    await bence.getByRole('button', { name: 'Kezdjük' }).click()
    await bence.getByRole('button', { name: 'Kihagyom most' }).click()
    const items = bence.getByRole('listitem')
    await expect(items.first()).toContainText('Felvételek')
    await expect(items).toContainText([
      'Felvételek',
      'Hangulat',
      'Fotók',
      'Keresés és szűrők',
      'Beállítások',
    ])
    await other.close()
  })

  test('AC-6: the whole intro, three journals made, seen on Ma and in Settings, and again from Settings', async ({
    page,
  }) => {
    await createAccount('hu', false)
    await signIn(page)
    await expect(page.getByRole('heading', { name: /Üdv a Nightjarban/ })).toBeVisible()
    await page.getByRole('button', { name: 'Kezdjük' }).click()
    await expect(page.getByRole('heading', { name: 'Miről vezetnél naplót?' })).toBeFocused()
    await page.getByRole('checkbox', { name: /Munka/ }).click()
    await page.getByRole('checkbox', { name: /Álmok/ }).click()
    await page.getByRole('button', { name: 'Saját' }).click()
    await page.getByLabel('A saját napló neve').fill(' Edzés ')
    await page.getByRole('button', { name: 'Hozzáadás' }).click()
    await page.getByRole('button', { name: 'Létrehozom (3)' }).click()
    await expect(page.getByRole('heading', { name: 'Amit érdemes tudni' })).toBeVisible()
    await page.getByRole('button', { name: 'Tovább' }).click()
    await expect(page.getByRole('heading', { name: 'Kész is vagy' })).toBeVisible()
    await expect(page.getByText('Létrehoztuk ezeket a naplókat:')).toBeVisible()
    await page.getByRole('button', { name: 'Körülnézek' }).click()
    await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()

    await page.goto('/settings/journals')
    for (const name of ['Munka', 'Álmok', 'Edzés']) {
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    }

    const before = await readIntroSeenAt()
    await page.goto('/settings/general')
    await page.getByRole('link', { name: /Bemutató/ }).click()
    await expect(page.getByRole('heading', { name: /Üdv a Nightjarban/ })).toBeVisible()
    await page.getByRole('button', { name: 'Kezdjük' }).click()
    await expect(page.getByText('Meglévő naplóid:').locator('..')).toContainText('Munka')
    await expect(page.getByRole('checkbox', { name: /Munka/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Bemutató bezárása' }).click()
    await expect(page).toHaveURL(/\/settings\/general$/)
    expect(await readIntroSeenAt()).toBe(before)
  })

  test('AC-9: a second journal that fails stops with an alert and keeps the rest ticked', async ({
    page,
  }) => {
    await createAccount('hu', false)
    await signIn(page)
    await page.getByRole('button', { name: 'Kezdjük' }).click()
    let posts = 0
    await page.route('**/api/v1/journals', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts += 1
      if (posts === 2) {
        return route.fulfill({
          status: 500,
          json: { error: { code: 'internal_error', message: 'x' } },
        })
      }
      return route.fallback()
    })
    await page.getByRole('checkbox', { name: /Munka/ }).click()
    await page.getByRole('checkbox', { name: /Álmok/ }).click()
    await page.getByRole('checkbox', { name: /Hála/ }).click()
    await page.getByRole('button', { name: 'Létrehozom (3)' }).click()
    await expect(page.getByRole('alert')).toHaveText(
      'Nem sikerült létrehozni: Álmok, Hála. Próbáld újra.',
    )
    await expect(page.getByRole('checkbox', { name: /Munka/ })).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: /Álmok/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })

  test('AC-11: Első felvétel opens the recorder', async ({ page }) => {
    await createAccount('hu', false)
    await signIn(page)
    await page.getByRole('button', { name: 'Kihagyom most' }).first().click()
    await expect(page.getByRole('heading', { name: greetingHu })).toBeVisible()
    await page.goto('/settings/general')
    await page.getByRole('link', { name: /Bemutató/ }).click()
    await page.getByRole('button', { name: 'Kezdjük' }).click()
    await page.getByRole('button', { name: 'Kihagyom most' }).click()
    await page.getByRole('button', { name: 'Tovább' }).click()
    await page.getByRole('button', { name: 'Első felvétel' }).click()
    await expect(page).toHaveURL(/\/record$/)
  })
})

serial.describe('024-first-login-intro: the setup wizard', () => {
  test('AC-4: the admin lands on step 1 after the wizard, with the admin tips on step 3', async ({
    page,
    context,
  }) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
    await resetDatabase()
    await createAdmin({ 'x-forwarded-for': uniqueIp() }, 'hu', false, false)
    await setTranscriptionFlag(false)
    await signIn(page)
    await expect(page.getByRole('heading', { name: /Üdv a Nightjarban/ })).toBeVisible()
    await expect(page.getByText(/A fiókodat a rendszergazda hozta létre/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Kezdjük' }).click()
    await page.getByRole('button', { name: 'Kihagyom most' }).click()
    const items = page.getByRole('listitem')
    await expect(items).toContainText([
      'Az átírás még ki van kapcsolva',
      'Fiók a családnak',
      'Hangulat és fotók',
      'Keresés és szűrők',
    ])
    await expect(items.first()).toContainText('rendszergazda')
  })
})

test.describe('024-first-login-intro: the screens', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({ locale, colorScheme, viewport: viewports[width] })

      test(`AC-13: the intro screens pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language, false)
        await seedJournal({ name: language === 'hu' ? 'Munka' : 'Work', emoji: '💼' })
        await signIn(page)
        const shot = (state: string) => checkScreen(page, testInfo, `intro-${state}`, tag)
        const words =
          language === 'hu'
            ? {
                start: 'Kezdjük',
                own: 'Saját',
                name: 'A saját napló neve',
                add: 'Hozzáadás',
                next: 'Tovább',
                skip: 'Kihagyom most',
              }
            : {
                start: "Let's start",
                own: 'Your own',
                name: 'Name of your own journal',
                add: 'Add',
                next: 'Next',
                skip: 'Skip for now',
              }
        await expect(page).toHaveURL(/\/intro$/)
        await expect(page.getByRole('button', { name: words.start })).toBeVisible()
        await shot('welcome')
        await page.getByRole('button', { name: words.start }).click()
        await page.getByRole('button', { name: words.own }).click()
        await page.getByLabel(words.name).fill('Edzés')
        await page.getByRole('button', { name: words.add }).click()
        const group = page.getByRole('group').first()
        await expect(group.getByRole('checkbox')).toHaveCount(5)
        for (const box of await group.getByRole('checkbox').all()) await box.click()
        await shot('journals')
        await page.getByRole('button', { name: words.skip }).click()
        await shot('tips')
        await page.getByRole('button', { name: words.next }).click()
        await shot('done')
      })
    })
  }
})
