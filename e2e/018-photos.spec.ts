import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  readEntries,
  readPhotoCount,
  seedEntry,
  seedPhotos,
  uniqueIp,
} from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const sample = readFileSync(path.join(import.meta.dirname, 'fixtures', 'photo-sample.jpg'))
const picked = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: sample })

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
})

const photoInput = (page: Page) => page.getByTestId('photo-input')

test.describe('018-photos: photos in entries', () => {
  test('AC-19: two photos in a new entry make one entry, upload to it and go to its edit page', async ({
    page,
  }) => {
    await page.goto('/write')
    const posts: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST') posts.push(new URL(request.url()).pathname)
    })
    await photoInput(page).setInputFiles([picked('IMG_secret_1.jpg'), picked('IMG_secret_2.jpg')])
    await expect(page).toHaveURL(/\/entries\/[0-9a-f-]{36}\/edit$/)
    await expect(page.getByText('2 photos')).toBeVisible()
    const entries = await readEntries()
    expect(entries).toHaveLength(1)
    expect(posts.filter((post) => post === '/api/v1/entries')).toHaveLength(1)
    expect(posts.filter((post) => post.endsWith('/photos'))).toHaveLength(2)
    expect(await readPhotoCount(entries[0]?.id ?? '')).toBe(2)

    await page.getByLabel('Entry text').fill('Typed after the photos')
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
    expect(await readEntries()).toHaveLength(1)
  })

  test('AC-20: the upload requests carry the part named photo, whatever the file is called', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Text', entryDate: today() })
    await page.addInitScript(() => {
      const sent: string[][] = []
      Object.assign(window, { sentParts: sent })
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const send = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.send = function (body) {
        if (body instanceof FormData) {
          sent.push(
            [...body.entries()].map(
              ([key, value]) => `${key}=${value instanceof File ? value.name : value}`,
            ),
          )
        }
        send.call(this, body)
      }
    })
    await page.goto(`/entries/${entryId}`)
    await photoInput(page).setInputFiles([picked('IMG_secret_1.jpg'), picked('DSC_2.jpg')])
    await expect(page.getByRole('region', { name: 'Photos' })).toContainText('2 photos')
    const sent = await page.evaluate(
      () => (window as unknown as { sentParts: string[][] }).sentParts,
    )
    expect(sent).toEqual([['photo=photo'], ['photo=photo']])
  })

  test('AC-20: Done waits for the uploads and shows the progress, and leaving asks first', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Text', entryDate: today() })
    // holds uploads in the page (a held route loses the file body in WebKit)
    await page.addInitScript(() => {
      Object.assign(window, { holdUploads: true })
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const send = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body) {
        const go = () => {
          if ((window as unknown as { holdUploads: boolean }).holdUploads) setTimeout(go, 50)
          else send.call(this, body)
        }
        go()
      }
    })
    await page.goto(`/entries/${entryId}/edit`)
    await photoInput(page).setInputFiles([picked('a.jpg'), picked('b.jpg')])
    await expect(page.getByRole('progressbar')).toBeVisible()

    // the side navigation is only on a wide screen, a phone has Back
    const side = page.getByRole('link', { name: 'Timeline' })
    const leaving = (await side.count()) > 0 ? side : page.getByRole('button', { name: 'Back' })
    await leaving.click()
    const ask = page.getByRole('alertdialog', { name: 'Photos are still uploading. Leave anyway?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: 'Stay' }).click()
    await expect(page).toHaveURL(/\/edit$/)

    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByRole('button', { name: /of 2 uploaded$/ })).toBeDisabled()
    await page.evaluate(() => {
      Object.assign(window, { holdUploads: false })
    })
    await expect(page).toHaveURL(new RegExp(`/entries/${entryId}$`))
    await expect.poll(() => readPhotoCount(entryId)).toBe(2)
  })

  test('AC-23: a dropped connection leaves the tile failed and Try again uploads it', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Text', entryDate: today() })
    await page.goto(`/entries/${entryId}`)
    let first = true
    await page.route('**/api/v1/entries/*/photos', async (route) => {
      if (route.request().method() === 'POST' && first) {
        first = false
        await route.abort('connectionreset')
        return
      }
      await route.continue()
    })
    await photoInput(page).setInputFiles([picked('a.jpg')])
    await expect(page.getByText('Failed')).toBeVisible()
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('region', { name: 'Photos' })).toContainText('1 photo')
    expect(await readPhotoCount(entryId)).toBe(1)
  })

  test('AC-26: the viewer opens, pages with the arrow keys without wrapping and closes with Esc', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Five photos', entryDate: today() })
    await seedPhotos(entryId, 5)
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: 'Open photo 2' }).click()
    const viewer = page.getByRole('dialog', { name: 'Photo 2 of 5' })
    await expect(viewer).toBeVisible()
    await expect(viewer.getByRole('button', { name: 'Close' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('dialog', { name: 'Photo 3 of 5' })).toBeVisible()
    for (let press = 0; press < 5; press++) await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('dialog', { name: 'Photo 1 of 5' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Open photo 2' })).toBeFocused()
  })

  test('AC-27: Download saves the photo as nightjar-<date>-<time>-2.jpg and it is a JPEG', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Two photos', entryDate: today() })
    await seedPhotos(entryId, 2)
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: 'Open photo 2' }).click()
    const downloading = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toMatch(/^nightjar-\d{4}-\d\d-\d\d-\d{4}-2\.jpg$/)
    const saved = readFileSync(await download.path())
    expect([...saved.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff])
  })

  test('AC-28: deleting in the viewer asks first, shows the next photo, and closes when none are left', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Two photos', entryDate: today() })
    await seedPhotos(entryId, 2)
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: 'Open photo 1' }).click()
    await page.getByRole('button', { name: 'Delete photo' }).click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('dialog', { name: 'Photo 1 of 1' })).toBeVisible()
    await page.getByRole('button', { name: 'Delete photo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Photos' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add photos' })).toBeVisible()
    await expect.poll(() => readPhotoCount(entryId)).toBe(0)
  })

  test('AC-30: the timeline shows a thumbnail with +N for an entry with photos', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'Many photos', entryDate: today() })
    await seedPhotos(entryId, 3)
    await seedEntry({ bodyMd: 'No photos here', entryDate: today() })
    await page.goto('/timeline')
    const thumb = page.getByRole('img', { name: '3 photos' })
    await expect(thumb).toContainText('+2')
    await expect(thumb.locator('img')).toHaveJSProperty('complete', true)
    await expect(page.getByRole('img', { name: /photo/ })).toHaveCount(1)
  })

  test('AC-31: the photo filter applies, survives a reload and its chip removes it', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'With a photo', entryDate: today() })
    await seedPhotos(entryId, 1)
    await seedEntry({ bodyMd: 'Without a photo', entryDate: today() })
    await page.goto('/timeline')
    await page.getByRole('button', { name: /Filter/ }).click()
    await page.getByRole('switch', { name: 'Only with photos' }).click()
    await page.getByRole('button', { name: /^Show/ }).click()
    await expect(page).toHaveURL(/photo=1/)
    await expect(page.getByText('With a photo')).toBeVisible()
    await expect(page.getByText('Without a photo')).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('With photos')).toBeVisible()
    await expect(page.getByText('Without a photo')).toHaveCount(0)
    await page.getByRole('button', { name: 'Remove filter: With photos' }).click()
    await expect(page.getByText('Without a photo')).toBeVisible()
  })
})
