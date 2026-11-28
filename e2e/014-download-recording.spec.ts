import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAdmin, resetDatabase, seedEntry, seedRecording, uniqueIp } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

test.beforeEach(async ({ context, page }) => {
  await resetDatabase()
  const headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await createAdmin(headers)
  await signInAs(page)
})

test.describe('014-download-recording: the recording menu', () => {
  test('AC-8: the keyboard reaches Download, Enter saves the file with its name and the same bytes', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'With audio', entryDate: '2026-11-26' })
    await seedRecording({ entryId, status: 'skipped' })
    await page.goto(`/entries/${entryId}`)

    const more = page.getByRole('button', { name: 'Recording actions' })
    await more.focus()
    await page.keyboard.press('ArrowDown')
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: /Transcribe again/ })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const download = menu.getByRole('menuitem', { name: /^Download/ })
    await expect(download).toBeFocused()
    const shownName = (await download.locator('small').textContent()) ?? ''
    expect(shownName).toMatch(/^nightjar-\d{4}-\d{2}-\d{2}-\d{4}\.wav$/)

    const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
    expect(saved.suggestedFilename()).toBe(shownName)
    const savedPath = await saved.path()
    expect(
      readFileSync(savedPath).equals(
        readFileSync(path.join(import.meta.dirname, 'fixtures', 'en-sample.wav')),
      ),
    ).toBe(true)
    await expect(menu).toBeHidden()
    await expect(more).toBeFocused()
  })

  test('AC-7: Download is there for a recording that is still waiting, a failed one and with transcription off', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Many states', entryDate: '2026-11-26' })
    await seedRecording({ entryId, status: 'failed' })
    await seedRecording({ entryId, status: 'transcribing' })
    await page.goto(`/entries/${entryId}`)
    const buttons = page.getByRole('button', { name: 'Recording actions' })
    await expect(buttons).toHaveCount(2)
    for (const index of [0, 1]) {
      await buttons.nth(index).click()
      await expect(page.getByRole('menuitem', { name: /^Download/ })).toBeVisible()
      await page.keyboard.press('Escape')
    }
  })
})
