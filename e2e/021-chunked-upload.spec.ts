import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { e2eServerFiles } from './support/server-files.ts'
import { signInAs } from './support/accounts.ts'
import { createAccount, uniqueIp } from './support/server.ts'
import { partIndex, partUrl, watchUploads, writeSilentWav } from './support/uploads.ts'

const marker = 'ZQX-PRIVATE-7781'
const eightMiB = 8 * 1024 * 1024
const proxyCap = 9_000_000

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
  await page.goto('/upload')
})

const pick = (page: Page, file: string) => page.locator('input[type="file"]').setInputFiles(file)

/** A route that answers 413 to any body over the cap of a proxy, like Cloudflare or nginx would. */
async function capBodies(page: Page, bodies: number[]) {
  await page.route('**/api/v1/**', async (route) => {
    const size = route.request().postDataBuffer()?.length ?? 0
    bodies.push(size)
    if (size > proxyCap) {
      await route.fulfill({ status: 413, body: 'too large' })
      return
    }
    await route.continue()
  })
}

test('AC-17: a 20 MB file goes up in parts through a proxy that refuses bodies over 9 MB', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const file = testInfo.outputPath(`${marker}.wav`)
  writeSilentWav(file, 20_000_000)
  const bodies: number[] = []
  await capBodies(page, bodies)
  const seen = watchUploads(page)
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()

  await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
  expect(Math.max(...bodies)).toBeLessThanOrEqual(eightMiB)
  expect(seen.filter((request) => request.method === 'PUT')).toHaveLength(3)
  expect(seen.some((request) => request.path === '/api/v1/recordings')).toBe(false)

  const everything = JSON.stringify(seen.map((request) => request.url))
  expect(everything).not.toContain(marker)
  expect(readFileSync(e2eServerFiles.log, 'utf8')).not.toContain(marker)
})

test('AC-18: the file card shows the progress in MB and locks the fields while parts are held', async ({
  page,
}, testInfo) => {
  const file = testInfo.outputPath('progress.wav')
  writeSilentWav(file, 20_000_000)
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(partUrl, async (route) => {
    if (partIndex(route.request()) === 1) await gate
    await route.continue()
  })
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()

  await expect(page.getByText(/^Uploading: 8\.4 MB \/ 20 MB · 42%$/)).toBeVisible()
  await expect(
    page.getByText('If the connection drops, we carry on where it stopped.'),
  ).toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42')
  await expect(page.getByRole('radio', { name: 'Magyar' })).toHaveAttribute('aria-disabled', 'true')
  release()
  await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
})

test('AC-19: a part that fails once is sent again by itself and the others are not repeated', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000)
  const file = testInfo.outputPath('retry.wav')
  writeSilentWav(file, 20_000_000)
  let failed = false
  await page.route(partUrl, async (route) => {
    if (partIndex(route.request()) === 1 && !failed) {
      failed = true
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  const seen = watchUploads(page)
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()

  await expect(page.locator('main').getByRole('status')).toContainText(
    'Connection lost. Trying again… (attempt 1)',
  )
  const turning = await page
    .locator('main')
    .getByRole('status')
    .evaluate((line) => {
      const style = (element: Element) => getComputedStyle(element)
      return {
        line: [style(line).animationName, style(line).transform],
        icon: style(line.getElementsByTagName('svg')[0] ?? line).animationName,
      }
    })
  expect(turning).toEqual({ line: ['none', 'none'], icon: 'rot' })
  await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
  const puts = seen.filter((request) => request.method === 'PUT')
  const count = (n: number) =>
    puts.filter((request) => request.path.endsWith(`/parts/${String(n)}`))
  expect(count(0)).toHaveLength(1)
  expect(count(1)).toHaveLength(2)
  expect(count(2)).toHaveLength(1)
})

test('AC-21: after a reload the same file is picked again and only the missing part and the complete are sent', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const file = testInfo.outputPath('resume.wav')
  writeSilentWav(file, 20_000_000)
  await page.route(partUrl, async (route) => {
    if (partIndex(route.request()) === 2) await route.abort('failed')
    else await route.continue()
  })
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.locator('main').getByRole('status')).toContainText('Trying again', {
    timeout: 30_000,
  })

  await page.unrouteAll({ behavior: 'ignoreErrors' })
  const seen = watchUploads(page)
  await page.reload()
  const card = page.getByRole('region', { name: 'Unfinished upload' })
  await expect(card).toBeVisible()
  await expect(card.getByText(/16\.8 MB \/ 20 MB on the server/)).toBeVisible()
  await expect(card.getByText('resume.wav')).toBeVisible()

  await pick(page, file)
  await expect(page.getByTestId('recording-card')).toBeVisible({ timeout: 60_000 })
  const puts = seen.filter((request) => request.method === 'PUT')
  expect(puts.map((request) => request.path.split('/').at(-1))).toEqual(['2'])
  expect(
    seen.some((request) => request.method === 'POST' && request.path === '/api/v1/uploads'),
  ).toBe(false)
})

test('AC-24: Cancel aborts the part, deletes the upload and makes no entry', async ({
  page,
}, testInfo) => {
  const file = testInfo.outputPath('cancel.wav')
  writeSilentWav(file, 20_000_000)
  await page.route(partUrl, async (route) => {
    if (partIndex(route.request()) === 1) await new Promise(() => undefined)
    else await route.continue()
  })
  const seen = watchUploads(page)
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByText(/^Uploading: 8\.4 MB/)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()

  await expect(page.getByRole('button', { name: 'Upload' })).toBeVisible()
  await expect.poll(() => seen.some((request) => request.method === 'DELETE')).toBe(true)
  await expect(page.getByTestId('recording-card')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('region', { name: 'Unfinished upload' })).toHaveCount(0)
})

test('AC-26: a complete whose answer is lost is recovered by asking, and only one recording exists', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  const file = testInfo.outputPath('lost.wav')
  writeSilentWav(file, 3_000_000)
  let lost = false
  await page.route('**/api/v1/uploads/*/complete', async (route) => {
    if (!lost) {
      lost = true
      await route.fetch()
      await route.abort('failed')
      return
    }
    await route.continue()
  })
  await pick(page, file)
  await page.getByRole('button', { name: 'Upload' }).click()

  await expect(page.getByText('Checking on the server…')).toBeVisible()
  await expect(page.getByTestId('recording-card')).toHaveCount(1, { timeout: 60_000 })
})
