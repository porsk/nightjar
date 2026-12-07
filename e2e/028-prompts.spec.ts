import { expect, test, type Page } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import {
  account,
  createAccount,
  setTodayPrompt,
  uniqueIp,
  uniqueUsername,
} from './support/server.ts'
import { watchUploads, writeSilentWav } from './support/uploads.ts'

const day = '2026-11-26'
const evening = new Date('2026-11-26T20:14:00Z')
const question = 'Mi volt ma a legjobb öt perc?'
const hello = 'Jó estét, Dóra! A mai kérdés:'
const plainGreeting = 'Jó estét, Dóra! Milyen volt a napod?'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

let headers: Record<string, string>

test.beforeEach(async ({ context }) => {
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
})

/** An account called Dóra with the daily question on and today's pick fixed to `hu-02`. */
async function openMa(page: Page, language: 'hu' | 'en' = 'hu', moment = evening) {
  await createAccount(language, true, true)
  await setTodayPrompt(account.username, day, language === 'hu' ? 'hu-02' : 'en-02')
  await page.clock.setFixedTime(moment)
  await signInAs(page)
  await page.request.patch('/api/v1/me/settings', {
    headers,
    data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
  })
  await page.goto('/')
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 })

const settingsSaved = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/me/settings') && response.request().method() === 'PATCH',
  )

test.describe('028-prompts: Ma', () => {
  test('AC-12: in the evening Ma shows the hello with the name, the question and the answer buttons', async ({
    page,
  }) => {
    await openMa(page)
    await expect(page.getByText(hello)).toBeVisible()
    await expect(heading(page)).toHaveText(question)
    await expect(page.getByRole('button', { name: 'Másik kérdés' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Kérdés nélkül' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Válasz hanggal' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Válasz írásban' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Hangfájl feltöltése' })).toBeVisible()
  })

  test('AC-12: the hello follows the time of day, the question stays', async ({ page }) => {
    await openMa(page, 'hu', new Date('2026-11-26T06:40:00Z'))
    await expect(page.getByText('Jó reggelt, Dóra! A mai kérdés:')).toBeVisible()
    await expect(heading(page)).toHaveText(question)
    await page.clock.setFixedTime(new Date('2026-11-26T12:00:00Z'))
    await page.reload()
    await expect(page.getByText('Jó napot, Dóra! A mai kérdés:')).toBeVisible()
    await expect(heading(page)).toHaveText(question)
  })

  test('AC-12: a dismissed question comes back as the next day question after midnight', async ({
    page,
  }) => {
    await createAccount('hu', true, true)
    await setTodayPrompt(account.username, day, 'hu-02')
    await page.clock.install({ time: new Date('2026-11-26T22:58:00Z') })
    await signInAs(page)
    await page.request.patch('/api/v1/me/settings', {
      headers,
      data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
    })
    const dismissed = await page.request.post('/api/v1/me/prompt/dismiss', {
      headers,
      data: { date: day },
    })
    expect(dismissed.status()).toBe(204)
    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()

    await page.clock.runFor(180_000)

    await expect(page.getByText(/A mai kérdés:/)).toBeVisible()
    await expect(heading(page)).not.toHaveText(question)
    await expect(heading(page)).not.toHaveText(/Milyen volt a napod/)
  })

  test('AC-13: "Kérdés nélkül" brings the 0.7.2 greeting back for the day, also after a reload', async ({
    page,
  }) => {
    await openMa(page)
    await page.getByRole('button', { name: 'Kérdés nélkül' }).click()
    await expect(page.getByText(plainGreeting)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Felvétel indítása' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Inkább írok' })).toBeVisible()
    await expect(heading(page)).toBeFocused()

    await page.reload()
    await expect(page.getByText(plainGreeting)).toBeVisible()
    await expect(page.getByText(hello)).toHaveCount(0)
  })

  test('AC-13: with the switch off Ma makes no question request', async ({ page }) => {
    await openMa(page)
    await page.request.patch('/api/v1/me/settings', { headers, data: { dailyPrompt: false } })
    const asked: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/me/prompt')) asked.push(request.url())
    })
    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()
    expect(asked).toEqual([])
  })

  test('AC-14: "Másik kérdés" shows another question and a reload keeps it', async ({ page }) => {
    await openMa(page)
    const next = page.waitForResponse((response) =>
      response.url().endsWith('/api/v1/me/prompt/next'),
    )
    await page.getByRole('button', { name: 'Másik kérdés' }).click()
    await next
    await expect(heading(page)).not.toHaveText(question)
    const another = await heading(page).innerText()
    await expect(page.getByText(hello)).toBeVisible()

    await page.reload()
    await expect(heading(page)).toHaveText(another)
  })

  test('AC-14: when the request fails the old question stays and the error shows', async ({
    page,
  }) => {
    await openMa(page)
    await page.route('**/api/v1/me/prompt/next', (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x' } } }),
    )
    await page.getByRole('button', { name: 'Másik kérdés' }).click()
    await expect(page.getByRole('alert')).toContainText('Valami hiba történt')
    await expect(heading(page)).toHaveText(question)
  })

  test('AC-14: when the question cannot be loaded Ma shows the 0.7.2 greeting and no error', async ({
    page,
  }) => {
    await createAccount('hu', true, true)
    await setTodayPrompt(account.username, day, 'hu-02')
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await page.request.patch('/api/v1/me/settings', {
      headers,
      data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
    })
    await page.route('**/api/v1/me/prompt?**', (route) =>
      route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x' } } }),
    )
    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('AC-14: while the question is pending a skeleton bar holds the greeting place', async ({
    page,
  }) => {
    await createAccount('hu', true, true)
    await setTodayPrompt(account.username, day, 'hu-02')
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await page.request.patch('/api/v1/me/settings', {
      headers,
      data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
    })
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/v1/me/prompt?**', async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/')
    await expect(page.locator('.greet-sk')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Felvétel indítása' })).toBeVisible()
    release()
    await expect(heading(page)).toHaveText(question)
    await expect(page.locator('.greet-sk')).toHaveCount(0)
  })
})

test.describe('028-prompts: answering in writing', () => {
  test('AC-15: the writer shows the question, the entry page shows it above the text and Ma goes back to the 0.7.2 greeting', async ({
    page,
  }) => {
    await openMa(page)
    await page.getByRole('button', { name: 'Válasz írásban' }).click()
    const line = page.locator('.pline')
    await expect(line).toContainText('A mai kérdés')
    await expect(line).toContainText(question)
    await expect(line.getByRole('button', { name: 'Kérdés eltávolítása' })).toBeVisible()

    await page.getByLabel('A bejegyzés szövege').fill('Amikor leültem a padra a Duna-parton.')
    await expect(page.getByText(/^Mentve/)).toBeVisible()
    await page.getByRole('button', { name: 'Kész' }).click()

    await expect(page.locator('.pask')).toHaveText(`Kérdés: ${question}`)
    await expect(page.getByTestId('entry-body')).toContainText('Duna-parton')

    await page.goto('/timeline')
    const card = page.getByRole('link', { name: /Duna-parton/ })
    await expect(card).toBeVisible()
    await expect(card).not.toContainText(question)

    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()
  })

  test('AC-16: × before typing sends no question and Ma still shows it', async ({ page }) => {
    await openMa(page)
    await page.getByRole('button', { name: 'Válasz írásban' }).click()
    await page.getByRole('button', { name: 'Kérdés eltávolítása' }).click()
    await expect(page.locator('.pline')).toHaveCount(0)
    await page.getByLabel('A bejegyzés szövege').fill('Másról írok.')
    await expect(page.getByText(/^Mentve/)).toBeVisible()
    await page.getByRole('button', { name: 'Kész' }).click()
    await expect(page.getByTestId('entry-body')).toContainText('Másról írok.')
    await expect(page.locator('.pask')).toHaveCount(0)

    await page.goto('/')
    await expect(heading(page)).toHaveText(question)
  })

  test('AC-16: × after the first save clears the question and Ma shows it again', async ({
    page,
  }) => {
    await openMa(page)
    await page.getByRole('button', { name: 'Válasz írásban' }).click()
    await page.getByLabel('A bejegyzés szövege').fill('Elkezdtem, aztán meggondoltam magam.')
    await expect(page.getByText(/^Mentve/)).toBeVisible()
    const cleared = page.waitForResponse(
      (response) => response.request().method() === 'PATCH' && response.url().includes('/entries/'),
    )
    await page.getByRole('button', { name: 'Kérdés eltávolítása' }).click()
    await cleared
    await expect(page.locator('.pline')).toHaveCount(0)
    await page.getByRole('button', { name: 'Kész' }).click()
    await expect(page.getByTestId('entry-body')).toContainText('Elkezdtem')
    await expect(page.locator('.pask')).toHaveCount(0)

    await page.goto('/')
    await expect(heading(page)).toHaveText(question)
  })

  test('AC-16: "Inkább írok" from the 0.7.2 greeting opens the writer without a question line', async ({
    page,
  }) => {
    await openMa(page)
    await page.getByRole('button', { name: 'Kérdés nélkül' }).click()
    await page.getByRole('button', { name: 'Inkább írok' }).click()
    await expect(page.getByLabel('A bejegyzés szövege')).toBeVisible()
    await expect(page.locator('.pline')).toHaveCount(0)
  })
})

test.describe('028-prompts: uploads', () => {
  test('AC-19: an uploaded file never carries the question and Ma still shows it', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000)
    await openMa(page)
    const file = testInfo.outputPath('felvetel.wav')
    writeSilentWav(file, 400_000)
    await page.getByRole('link', { name: 'Hangfájl feltöltése' }).click()
    const seen = watchUploads(page)
    const created = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith('/api/v1/uploads'),
    )
    await page.locator('input[type="file"]').setInputFiles(file)
    await page.getByRole('button', { name: 'Feltöltés' }).click()
    const request = await created
    expect(request.postDataJSON()).not.toHaveProperty('promptText')
    expect(seen.length).toBeGreaterThan(0)

    await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.pask')).toHaveCount(0)
    await page.goto('/')
    await expect(heading(page)).toHaveText(question)
  })
})

test.describe('028-prompts: Settings > Kérdések', () => {
  const tabs = (page: Page) =>
    page.getByRole('navigation', { name: 'Beállítások', exact: true }).getByRole('link')

  const addOwn = (page: Page, text: string) =>
    page.request.post('/api/v1/prompts', { headers, data: { text } })

  test('AC-20: a basic user has the Kérdések tab with the switch on, the hint and the library button', async ({
    page,
    browser,
  }) => {
    await createAccount('hu', true, false)
    await signInAs(page)
    const username = uniqueUsername('anna')
    await addUser(page, { name: 'Anna', username, uiLanguage: 'hu', dailyPrompt: true })
    const other = await browser.newContext({ extraHTTPHeaders: headers, serviceWorkers: 'block' })
    const annaPage = await other.newPage()
    await signInAs(annaPage, username, secondPassword)
    await addOwn(annaPage, 'Mire voltam ma büszke a munkában?')
    await addOwn(annaPage, 'Mit mondott ma Bence, amin nevettem?')
    await annaPage.goto('/settings/general')
    await expect(tabs(annaPage)).toHaveText([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Fiók',
      'Névjegy',
    ])
    await tabs(annaPage).getByText('Kérdések').click()
    await expect(annaPage).toHaveURL(/\/settings\/prompts$/)
    await expect(annaPage.getByRole('switch', { name: 'Napi kérdés a Ma oldalon' })).toBeChecked()
    await expect(annaPage.getByRole('radio', { name: 'Beépített és saját' })).toBeChecked()
    await expect(
      annaPage.getByText('A beépített kérdések a felület nyelvén jönnek: 30 magyar és 30 angol.'),
    ).toBeVisible()
    await expect(
      annaPage.getByRole('button', { name: 'Beépített kérdések megnézése' }),
    ).toBeVisible()
    await expect(annaPage.getByRole('button', { name: /^Kérdés szerkesztése: / })).toHaveText([
      'Mire voltam ma büszke a munkában?',
      'Mit mondott ma Bence, amin nevettem?',
    ])
    await other.close()
  })

  test('AC-21: turning the switch off saves it and Ma shows the 0.7.2 greeting', async ({
    page,
  }) => {
    await openMa(page)
    await page.goto('/settings/prompts')
    const toggle = page.getByRole('switch', { name: 'Napi kérdés a Ma oldalon' })
    await expect(toggle).toBeChecked()
    const saved = settingsSaved(page)
    await toggle.click()
    await saved
    await expect(toggle).not.toBeChecked()
    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()
  })

  test('AC-21: a failing save puts the switch back and says so', async ({ page }) => {
    await openMa(page)
    await page.goto('/settings/prompts')
    await page.route('**/api/v1/me/settings', (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x' } } })
        : route.continue(),
    )
    const toggle = page.getByRole('switch', { name: 'Napi kérdés a Ma oldalon' })
    await toggle.click()
    await expect(page.getByRole('alert')).toContainText('Nem sikerült menteni a beállítást.')
    await expect(toggle).toBeChecked()
  })

  test('AC-21: "Csak a saját" without own questions shows the hint and the empty block', async ({
    page,
  }) => {
    await openMa(page)
    await page.goto('/settings/prompts')
    const saved = settingsSaved(page)
    await page.getByRole('radio', { name: 'Csak a saját' }).click({ force: true })
    await saved
    await expect(page.getByText('Amíg nincs saját kérdésed, a beépítettekből kapsz.')).toBeVisible()
    await expect(page.getByText('Még nincs saját kérdésed')).toBeVisible()
  })

  test('AC-22: adding a question and a duplicate in another case', async ({ page }) => {
    await openMa(page)
    await addOwn(page, 'Mire voltam ma büszke a munkában?')
    await page.goto('/settings/prompts')
    await page.getByRole('button', { name: 'Új kérdés' }).click()
    const field = page.getByLabel('Kérdés', { exact: true })
    await field.fill('Mi az, amit ezen a héten végre elengedtem?')
    await expect(page.getByText('42 / 200')).toBeVisible()
    await page.getByRole('button', { name: 'Mentés' }).click()
    await expect(
      page.getByRole('button', {
        name: 'Kérdés szerkesztése: Mi az, amit ezen a héten végre elengedtem?',
      }),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Új kérdés' }).click()
    await field.fill('mire voltam ma büszke a munkában?')
    await page.getByRole('button', { name: 'Mentés' }).click()
    await expect(page.getByText('Ez a kérdés már szerepel a saját kérdéseid között.')).toBeVisible()
    await expect(field).toHaveAttribute('aria-invalid', 'true')

    await field.fill('   ')
    await page.getByRole('button', { name: 'Mentés' }).click()
    await expect(page.getByText('Ezt a mezőt ki kell tölteni.')).toBeVisible()
  })

  test('AC-22: the field takes no more than 200 characters', async ({ page }) => {
    await openMa(page)
    await page.goto('/settings/prompts')
    await page.getByRole('button', { name: 'Új kérdés' }).click()
    await page.getByLabel('Kérdés', { exact: true }).fill('á'.repeat(230))
    await expect(page.getByText('200 / 200')).toBeVisible()
  })

  test('AC-23: editing a question changes the row', async ({ page }) => {
    await openMa(page)
    await addOwn(page, 'Mit mondott ma Bence, amin nevettem?')
    await page.goto('/settings/prompts')
    await page
      .getByRole('button', { name: 'Kérdés szerkesztése: Mit mondott ma Bence, amin nevettem?' })
      .click()
    const field = page.getByLabel('Kérdés', { exact: true })
    await field.fill('Mi nevettetett meg ma?')
    await page.getByRole('button', { name: 'Mentés' }).click()
    await expect(
      page.getByRole('button', { name: 'Kérdés szerkesztése: Mi nevettetett meg ma?' }),
    ).toBeVisible()
  })

  test('AC-23: deleting a question keeps it on the entry that answered it', async ({ page }) => {
    await openMa(page)
    const text = 'Mit mondott ma Bence, amin nevettem?'
    await addOwn(page, text)
    const created = await page.request.post('/api/v1/entries', {
      headers,
      data: { bodyMd: 'Bence viccet mondott.', entryDate: day, promptText: text },
    })
    const { id } = (await created.json()) as { id: string }

    await page.goto('/settings/prompts')
    await page.getByRole('button', { name: `Kérdés szerkesztése: ${text}` }).click()
    await page.getByRole('button', { name: 'Kérdés törlése' }).click()
    const alert = page.getByRole('alertdialog', { name: 'Törlöd ezt a kérdést?' })
    await expect(alert).toContainText(`„${text}”`)
    await expect(alert).toContainText(
      'A korábbi bejegyzéseknél, amelyek erre válaszoltak, a kérdés megmarad.',
    )
    await alert.getByRole('button', { name: 'Törlés' }).click()
    await expect(page.getByRole('button', { name: `Kérdés szerkesztése: ${text}` })).toHaveCount(0)

    await page.goto(`/entries/${id}`)
    await expect(page.locator('.pask')).toHaveText(`Kérdés: ${text}`)
  })
})

test.describe('028-prompts: English', () => {
  test('AC-26: Ma and Settings read in English', async ({ page }) => {
    await createAccount('en', true, true)
    await setTodayPrompt(account.username, day, 'en-02')
    await page.clock.setFixedTime(evening)
    await signInAs(page)
    await page.request.patch('/api/v1/me/settings', {
      headers,
      data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
    })
    await page.goto('/')
    await expect(page.getByText("Good evening, Dóra. Today's question:")).toBeVisible()
    await expect(heading(page)).toHaveText('What was the best five minutes of your day?')
    await expect(page.getByRole('button', { name: 'Another question' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'No question' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Answer by voice' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Answer in writing' })).toBeVisible()

    await page.goto('/settings/prompts')
    await expect(
      page.getByRole('navigation', { name: 'Settings', exact: true }).getByText('Questions'),
    ).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Daily question on Today' })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Built-in and my own' })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Only my own' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'My questions' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New question' })).toBeVisible()
  })
})
