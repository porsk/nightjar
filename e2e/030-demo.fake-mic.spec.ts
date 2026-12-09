import { expect, test } from '@playwright/test'
import { routeTurnstile, startGuest, useOwnAddress } from './support/demo.ts'
import { fakeMic } from './support/fake-mic.ts'

test.use({ ...fakeMic('en-sample.wav'), serviceWorkers: 'block' })

test.describe('030-demo: a guest recording', () => {
  test('AC-14: 10 seconds left shows from 0:50 and at 1:00 the recording stops and saves with the limit note', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const address = await useOwnAddress(page)
    await routeTurnstile(page)
    await startGuest(page.request, 'en', address)

    await page.goto('/')
    await page.getByRole('link', { name: /^(Start recording|Answer by voice)$/ }).click()
    const secondsLeft = page.getByText('10 sec left')
    await expect(secondsLeft).toBeHidden()
    await expect(page.getByRole('timer', { name: 'Elapsed time' })).toHaveText('00:00')

    await expect(secondsLeft).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^5\d$/)

    await expect(page).toHaveURL(/\/entries\//, { timeout: 30_000 })
    await expect(page.getByText('Stopped at 1:00')).toBeVisible()
    await expect(page.getByText('In the demo a recording is 1 minute at most.')).toBeVisible()
    await expect(page.getByTestId('recording-card')).toBeVisible()
  })
})
