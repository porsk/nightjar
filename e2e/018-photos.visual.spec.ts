import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedPhotos, seedRecording, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const words = {
  hu: {
    add: 'Fotó hozzáadása',
    open: (n: number) => `${String(n)}. fotó megnyitása`,
    deletePhoto: 'Fotó törlése',
    filter: /Szűrés/,
    photoOnly: 'Csak fotóval',
    deleteEntry: 'Törlés',
  },
  en: {
    add: 'Add photos',
    open: (n: number) => `Open photo ${String(n)}`,
    deletePhoto: 'Delete photo',
    filter: /Filter/,
    photoOnly: 'Only with photos',
    deleteEntry: 'Delete',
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

        await page.goto(`/entries/${entryId}`)
        await expect(page.getByRole('button', { name: word.open(1) })).toBeVisible()
        await page
          .getByRole('button', { name: word.open(1) })
          .locator('img')
          .evaluate((image) => (image as HTMLImageElement).decode())
        await shot('eA')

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
        await expect(page.getByRole('img', { name: /5/ })).toBeVisible()
        await shot('cA')
        await page.getByRole('button', { name: word.filter }).click()
        await expect(page.getByRole('switch', { name: word.photoOnly })).toBeVisible()
        await shot('fsheet')
        await page.getByRole('switch', { name: word.photoOnly }).click()
        await page.getByRole('button', { name: /(mutatása|^Show)/ }).click()
        await expect(page).toHaveURL(/photo=1/)
        await shot('factive')
      })
    })
  }
})
