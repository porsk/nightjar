import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedPhotos, seedRecording, uniqueIp } from './support/server.ts'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const sample = readFileSync(path.join(import.meta.dirname, 'fixtures', 'photo-sample.jpg'))

const words = {
  hu: {
    add: 'Fotó hozzáadása',
    open: (n: number) => `${String(n)}. fotó megnyitása`,
    deletePhoto: 'Fotó törlése',
    filter: /Szűrés/,
    photoOnly: 'Csak fotóval',
    deleteEntry: 'Törlés',
    limit: /legfeljebb 20 fotó/,
    brokenLabel: 'A fotó nem tölthető be',
    clearFilters: 'Szűrők törlése',
  },
  en: {
    add: 'Add photos',
    open: (n: number) => `Open photo ${String(n)}`,
    deletePhoto: 'Delete photo',
    filter: /Filter/,
    photoOnly: 'Only with photos',
    deleteEntry: 'Delete',
    limit: /up to 20 photos/,
    brokenLabel: "The photo can't be loaded",
    clearFilters: 'Clear filters',
  },
} as const

test.describe('018-photos: the photo screens are accessible and fit the screen', () => {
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

      test(`AC-33: writer, entry page, viewer, dialogs, cards and the filter pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(180_000)
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        const word = words[language]
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)

        await page.goto('/write')
        await expect(page.getByRole('button', { name: word.add })).toBeVisible()
        await shot('wempty')

        const { entryId } = await seedEntry({ bodyMd: 'A day with pictures', entryDate: today() })
        await seedRecording({
          entryId,
          status: 'done',
          transcript: { text: 'Spoken words here', language: 'en' },
        })
        await seedPhotos(entryId, 5)
        await page.goto(`/entries/${entryId}/edit`)
        await expect(page.getByRole('button', { name: word.open(5) })).toBeVisible()
        await page.getByTestId('photo-input').setInputFiles({
          name: 'jegyzet.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 not a photo at all'),
        })
        await expect(page.getByRole('alert')).toBeVisible()
        await shot('werrors')

        // wupload: one photo uploading, one waiting
        page.on('dialog', (dialog) => void dialog.accept())
        const held: { abort: () => Promise<void> }[] = []
        await page.route('**/api/v1/entries/*/photos', (route) => {
          if (route.request().method() === 'POST') held.push(route)
          else void route.continue()
        })
        await page.getByTestId('photo-input').setInputFiles([
          { name: 'a.jpg', mimeType: 'image/jpeg', buffer: sample },
          { name: 'b.jpg', mimeType: 'image/jpeg', buffer: sample },
        ])
        await expect(page.getByRole('progressbar')).toBeVisible()
        await shot('wupload')
        for (const route of held) await route.abort()
        await page.unroute('**/api/v1/entries/*/photos')

        // wlimit: twenty photos, no add tile, the note
        const { entryId: full } = await seedEntry({ bodyMd: 'Twenty pictures', entryDate: today() })
        await seedPhotos(full, 20)
        await page.goto(`/entries/${full}/edit`)
        await expect(page.getByText(word.limit)).toBeVisible()
        await shot('wlimit')

        await page.goto(`/entries/${entryId}`)
        await expect(page.getByRole('button', { name: word.open(1) })).toBeVisible()
        await page
          .getByRole('button', { name: word.open(1) })
          .locator('img')
          .evaluate((image) => (image as HTMLImageElement).decode())
        await shot('eA')

        // ebroken: thumbnails that do not load
        await page.route('**/api/v1/photos/*/thumb', (route) => route.fulfill({ status: 404 }))
        await page.reload()
        await expect(page.getByRole('img', { name: word.brokenLabel }).first()).toBeVisible()
        await shot('ebroken')
        await page.unroute('**/api/v1/photos/*/thumb')
        await page.reload()
        await expect(page.getByRole('button', { name: word.open(1) })).toBeVisible()

        await page.getByRole('button', { name: word.open(2) }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await shot('viewer')
        await page.getByRole('button', { name: word.deletePhoto }).click()
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await shot('vdelete')
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')

        const { entryId: plain } = await seedEntry({ bodyMd: 'No pictures', entryDate: today() })
        await page.goto(`/entries/${plain}`)
        await expect(page.getByRole('button', { name: word.add })).toBeVisible()
        await shot('enone')

        await page.goto(`/entries/${entryId}`)
        await page.getByRole('button', { name: word.deleteEntry, exact: true }).first().click()
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await shot('edelete')

        await page.goto('/timeline')
        await expect(page.getByRole('img', { name: /[0-9]+ / }).first()).toBeVisible()
        await shot('cA')
        await page.getByRole('button', { name: word.filter }).click()
        await expect(page.getByRole('switch', { name: word.photoOnly })).toBeVisible()
        await shot('fsheet')
        await page.getByRole('switch', { name: word.photoOnly }).click()
        await page.getByRole('button', { name: /(mutatása|^Show)/ }).click()
        await expect(page).toHaveURL(/photo=1/)
        await shot('factive')

        // search: a result with its thumbnail
        await page.goto('/search')
        await page.getByRole('searchbox').fill('pictures')
        await expect(page.getByRole('img', { name: /[0-9]+ / }).first()).toBeVisible()
        await shot('search')

        // fempty: nobody has a photo entry yet
        await createAccount(language)
        await context.clearCookies()
        await signInAs(page)
        await page.goto('/timeline?photo=1')
        await expect(page.getByRole('button', { name: word.clearFilters })).toBeVisible()
        await shot('fempty')
      })
    })
  }
})
