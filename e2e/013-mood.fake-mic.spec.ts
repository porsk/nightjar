import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { fakeMic } from './support/fake-mic.ts'
import { createAdmin, resetDatabase, serial, uniqueIp } from './support/server.ts'

test.use({ ...fakeMic('en-sample.wav'), serviceWorkers: 'block' })

serial.describe('013-mood: right after a recording', () => {
  test.beforeEach(async ({ context, page }) => {
    await resetDatabase()
    const headers = { 'x-forwarded-for': uniqueIp() }
    await context.setExtraHTTPHeaders(headers)
    await createAdmin(headers)
    await signInAs(page)
    await page.getByRole('link', { name: 'Start recording' }).click()
    await expect(page.getByRole('timer', { name: 'Elapsed time' })).not.toHaveText('00:00', {
      timeout: 3000,
    })
    await page.waitForTimeout(1200)
    await page.getByRole('button', { name: 'Stop' }).click()
    await expect(page.getByTestId('recording-card')).toBeVisible()
  })

  test('AC-7: the card asks how the user feels, above the recordings', async ({ page }) => {
    const card = page.getByRole('region', { name: 'How are you feeling?' })
    await expect(card).toBeVisible()
    await expect(card.getByRole('radio')).toHaveCount(5)
    await expect(card.getByRole('button', { name: 'Not now' })).toBeVisible()
    const cardTop = (await card.boundingBox())?.y ?? 0
    const recordingTop = (await page.getByTestId('recording-card').boundingBox())?.y ?? 0
    expect(cardTop).toBeLessThan(recordingTop)
  })

  test('AC-8: picking Low saves it and shows it on the chip', async ({ page }) => {
    const card = page.getByRole('region', { name: 'How are you feeling?' })
    await card.getByRole('radio', { name: 'Low' }).click({ force: true })
    await expect(card).toBeHidden()
    await expect(page.getByRole('button', { name: 'Mood: Low. Change' })).toContainText('Low')
  })

  test('AC-8: Not now closes the card and the entry stays without a mood', async ({ page }) => {
    await page.getByRole('button', { name: 'Not now' }).click()
    await expect(page.getByRole('region', { name: 'How are you feeling?' })).toBeHidden()
    await expect(page.getByRole('button', { name: 'Add a mood' })).toBeVisible()
  })

  test('AC-9: after a reload the card does not come back', async ({ page }) => {
    await expect(page.getByRole('region', { name: 'How are you feeling?' })).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('recording-card')).toBeVisible()
    await expect(page.getByRole('region', { name: 'How are you feeling?' })).toBeHidden()
  })
})
