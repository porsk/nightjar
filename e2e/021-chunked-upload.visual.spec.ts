import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { fakeMic } from './support/fake-mic.ts'
import { createAccount, uniqueIp } from './support/server.ts'
import { partIndex, partUrl, writeSilentWav } from './support/uploads.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

test.use(fakeMic('en-sample.wav'))

const words = {
  hu: {
    upload: 'Feltöltés',
    stop: 'Leállítás',
    unfinished: 'Félbemaradt feltöltés',
    cont: 'Folytatás',
    checking: 'Ellenőrzés a szerveren…',
    retry: /Újrapróbáljuk/,
  },
  en: {
    upload: 'Upload',
    stop: 'Stop',
    unfinished: 'Unfinished upload',
    cont: 'Continue',
    checking: 'Checking on the server…',
    retry: /Trying again/,
  },
} as const

/** A file the page builds itself, so a 200 MB file never travels through the test runner. */
async function pickMade(page: Page, name: string, bytes: number, wavRate?: number) {
  await page.locator('input[type="file"]').waitFor({ state: 'attached' })
  await page.evaluate(
    ({ name, bytes, wavRate }) => {
      const buffer = new ArrayBuffer(bytes)
      if (wavRate) {
        const view = new DataView(buffer)
        const text = (at: number, value: string) => {
          for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i))
        }
        text(0, 'RIFF')
        view.setUint32(4, bytes - 8, true)
        text(8, 'WAVEfmt ')
        view.setUint32(16, 16, true)
        view.setUint16(20, 1, true)
        view.setUint16(22, 1, true)
        view.setUint32(24, wavRate, true)
        view.setUint32(28, wavRate, true)
        view.setUint16(32, 1, true)
        view.setUint16(34, 8, true)
        text(36, 'data')
        view.setUint32(40, bytes - 44, true)
      }
      const transfer = new DataTransfer()
      transfer.items.add(new File([buffer], name, { type: wavRate ? 'audio/wav' : 'audio/mp4' }))
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')
      if (!input) throw new Error('no file input')
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    },
    { name, bytes, wavRate },
  )
}

test.describe('021-chunked-upload: the upload screen states are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        timezoneId: 'Europe/Budapest',
        serviceWorkers: 'block',
      })

      test(`AC-29: ready, uploading, retrying, cut off, resume, wrong file, finishing, too large, too long and expired (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(240_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        const word = words[language]
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)
        const file = testInfo.outputPath('state.wav')
        writeSilentWav(file, 20_000_000)
        const input = page.locator('input[type="file"]')

        await page.goto('/upload')
        await input.setInputFiles(file)
        await expect(page.getByText('state.wav')).toBeVisible()
        await shot('upload-big')

        // one part is held, so the screen stays in the uploading state
        let mode: 'hold' | 'fail' = 'hold'
        let release = () => {}
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        await page.clock.install()
        await page.route(partUrl, async (route) => {
          if (partIndex(route.request()) !== 1) {
            await route.continue()
          } else if (mode === 'hold') {
            await gate
            await route.continue()
          } else {
            await route.abort('failed')
          }
        })
        await page.getByRole('button', { name: word.upload, exact: true }).click()
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42', {
          timeout: 30_000,
        })
        await shot('upload-uploading')
        release()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })

        // retrying and cut off: part 1 always fails, the clock is moved on until the tries run out
        await page.goto('/upload')
        await input.setInputFiles(file)
        mode = 'fail'
        await page.route(partUrl, async (route) => {
          if (partIndex(route.request()) === 1) await route.abort('failed')
          else await route.continue()
        })
        await page.getByRole('button', { name: word.upload, exact: true }).click()
        await expect(page.locator('main').getByRole('status')).toContainText(word.retry, {
          timeout: 30_000,
        })
        await shot('upload-retrying')
        const cont = page.getByRole('button', { name: word.cont })
        for (let step = 0; step < 40 && !(await cont.isVisible()); step++) {
          await page.clock.runFor(31_000)
          await page.waitForTimeout(100)
        }
        await expect(cont).toBeVisible()
        await shot('upload-cutoff')

        // after a reload: the card, then a wrong file
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.reload()
        await expect(page.getByRole('region', { name: word.unfinished })).toBeVisible()
        await shot('upload-resume')
        const other = testInfo.outputPath('other.wav')
        writeSilentWav(other, 5_000_000)
        await input.setInputFiles(other)
        await expect(page.getByRole('alert')).toBeVisible()
        await shot('upload-wrongfile')

        // finishing: the answer of complete is held
        let releaseComplete = () => {}
        const completeGate = new Promise<void>((resolve) => {
          releaseComplete = resolve
        })
        await page.route('**/api/v1/uploads/*/complete', async (route) => {
          await completeGate
          await route.continue()
        })
        await input.setInputFiles(file)
        await expect(page.getByText(word.checking)).toBeVisible({ timeout: 60_000 })
        await shot('upload-finishing')
        releaseComplete()
        await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })

        // refused before sending
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.goto('/upload')
        await pickMade(page, 'huge.m4a', 200 * 1024 * 1024 + 1)
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page.getByRole('button', { name: word.upload, exact: true })).toHaveCount(0)
        await shot('upload-toolarge')

        await page.goto('/upload')
        await pickMade(page, 'long.wav', 92_160_044, 8000)
        await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 })
        await shot('upload-toolong')

        // an upload the server no longer has
        await page.goto('/upload')
        const me = (await (await page.request.get('/api/v1/me')).json()) as { id: string }
        await page.evaluate(
          ({ key, id }) => {
            localStorage.setItem(
              key,
              JSON.stringify({
                uploadId: id,
                name: 'state.wav',
                size: 20_000_000,
                language: 'en',
                entryDate: '2026-11-20',
              }),
            )
          },
          { key: `nightjar.upload.${me.id}`, id: randomUUID() },
        )
        await page.reload()
        await expect(page.getByRole('alert')).toBeVisible()
        await shot('upload-expired')

        // the recorder, when its upload keeps failing
        await page.route(partUrl, (route) => route.abort('failed'))
        await page.goto('/record')
        await expect(page.getByRole('timer')).not.toHaveText('00:00', { timeout: 15_000 })
        await page.getByRole('button', { name: word.stop }).click()
        await expect(
          page.locator('main').getByRole('status').filter({ hasText: word.retry }),
        ).toBeVisible({
          timeout: 30_000,
        })
        await shot('recorder-retrying')
      })
    })
  }
})
