import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { fakeMic } from './support/fake-mic.ts'
import { account, createAccount, setTodayPrompt, uniqueIp } from './support/server.ts'

const day = '2026-11-26'
const evening = new Date('2026-11-26T20:14:00Z')
const question = 'Mi volt ma a legjobb öt perc?'
const plainGreeting = 'Jó estét, Dóra! Milyen volt a napod?'

test.use({
  ...fakeMic('hu-sample.wav'),
  timezoneId: 'Europe/Budapest',
  serviceWorkers: 'block',
})

let headers: Record<string, string>

test.beforeEach(async ({ context, page }) => {
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await createAccount('hu', true, true)
  await setTodayPrompt(account.username, day, 'hu-02')
  await page.clock.setFixedTime(evening)
  await signInAs(page)
  await page.request.patch('/api/v1/me/settings', {
    headers,
    data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
  })
  await page.goto('/')
})

const recordForThreeSeconds = async (page: Page) => {
  await expect(page.getByRole('timer', { name: 'Eltelt idő' })).not.toHaveText('00:00', {
    timeout: 5000,
  })
  await page.waitForTimeout(3000)
}

test.describe('028-prompts: answering by voice', () => {
  test('AC-17: "Válasz hanggal" shows the question while recording, the entry page shows it and Ma goes back to the 0.7.2 greeting', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.getByRole('link', { name: 'Válasz hanggal' }).click()
    const block = page.locator('.precq')
    await expect(block).toContainText('A mai kérdés')
    await expect(block).toContainText(question)
    await expect(page.getByRole('button', { name: 'Kérdés nélkül' })).toHaveCount(0)
    const created = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith('/api/v1/uploads'),
    )
    await recordForThreeSeconds(page)
    await page.getByRole('button', { name: 'Leállítás' }).click()
    expect((await created).postDataJSON()).toMatchObject({ entryDate: day, promptText: question })

    await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.pask')).toHaveText(`Kérdés: ${question}`)
    await page.goto('/')
    await expect(page.getByText(plainGreeting)).toBeVisible()
  })

  test('AC-18: a recording that did not start from the question shows no block and carries no question', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.goto('/record')
    await expect(page.getByRole('timer', { name: 'Eltelt idő' })).toBeVisible()
    await expect(page.locator('.precq')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Kérdés nélkül' })).toHaveCount(0)
    const created = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith('/api/v1/uploads'),
    )
    await recordForThreeSeconds(page)
    await page.getByRole('button', { name: 'Leállítás' }).click()
    expect((await created).postDataJSON()).not.toHaveProperty('promptText')

    await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('.pask')).toHaveCount(0)
    await page.goto('/')
    await expect(page.locator('h1')).toHaveText(question)
  })

  test('AC-18: a recording added to an entry shows no question block', async ({ page }) => {
    const created = await page.request.post('/api/v1/entries', {
      headers,
      data: { bodyMd: 'Szöveg.', entryDate: day },
    })
    const { id } = (await created.json()) as { id: string }
    await page.goto(`/record?entry=${id}`)
    await expect(page.getByRole('timer', { name: 'Eltelt idő' })).toBeVisible()
    await expect(page.locator('.precq')).toHaveCount(0)
  })
})
