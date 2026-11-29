import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedJournal, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const words = {
  en: {
    pill: (name: string) => `Journal: ${name}. Choose another journal`,
    all: 'All journals',
    base: 'Journal',
    newJournal: 'New journal',
    edit: (name: string) => `Edit ${name}`,
    name: 'Name',
    anyEmoji: 'Or any emoji',
    remove: 'Delete journal',
    deleteAll: /Delete them with the journal/,
    more: 'More actions',
    move: /Move to another journal/,
    text: 'Entry text',
    cancel: 'Cancel',
    entryTitle: 'Edit journal',
  },
  hu: {
    pill: (name: string) => `Napló: ${name}. Másik napló választása`,
    all: 'Minden napló',
    base: 'Journal',
    newJournal: 'Új napló',
    edit: (name: string) => `${name} szerkesztése`,
    name: 'Név',
    anyEmoji: 'Vagy bármilyen emoji',
    remove: 'Napló törlése',
    deleteAll: /Törlés a naplóval együtt/,
    more: 'További műveletek',
    move: /Áthelyezés másik naplóba/,
    text: 'A bejegyzés szövege',
    cancel: 'Mégse',
    entryTitle: 'Napló szerkesztése',
  },
}

/** A microphone that needs no device, so the recorder screen opens in a parallel test. */
const fakeMicrophone = () => {
  navigator.mediaDevices.getUserMedia = () => {
    const context = new AudioContext()
    const oscillator = context.createOscillator()
    const destination = context.createMediaStreamDestination()
    oscillator.connect(destination)
    oscillator.start()
    return Promise.resolve(destination.stream)
  }
}

async function openPill(page: Page, from: string, w: (typeof words)['en']) {
  await page
    .getByRole('button', { name: w.pill(from) })
    .first()
    .click()
  await expect(page.getByRole('radiogroup').first()).toBeVisible({ timeout: 15_000 })
}

test.describe('015-journals: the journal screens are accessible and fit the screen', () => {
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

      test(`AC-28: one journal, the switcher, the lists, the dialogs and the entry screens pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(120_000)
        const w = words[language]
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        await page.addInitScript(fakeMicrophone)
        const shot = (state: string) => checkScreen(page, testInfo, state, tag)
        const { entryId } = await seedEntry({
          bodyMd: 'A typed entry about the day',
          entryDate: today(),
          mood: 4,
        })

        await page.goto('/')
        await expect(page.locator('main h1').first()).toBeVisible({ timeout: 15_000 })
        await shot('journal one home')
        await page.goto('/settings/journals')
        await expect(page.getByRole('button', { name: w.edit(w.base) })).toBeVisible({
          timeout: 15_000,
        })
        await shot('journal one list')
        await page.goto(`/entries/${entryId}`)
        await expect(
          page
            .getByRole('button', { name: 'Favourite' })
            .or(page.getByRole('button', { name: 'Kedvenc' })),
        ).toBeVisible({ timeout: 15_000 })
        await shot('journal one entry')

        const dreams = await seedJournal({
          name: language === 'hu' ? 'Álmok' : 'Dreams',
          emoji: '🌙',
        })
        await seedJournal({ name: language === 'hu' ? 'Munka' : 'Work' })
        await seedJournal({ name: 'Gyereknevelési megfigyelések', emoji: '🧸' })
        await seedEntry({ bodyMd: 'A dream about flying', entryDate: today(), journalId: dreams })
        const dreamsName = language === 'hu' ? 'Álmok' : 'Dreams'

        await page.goto('/timeline')
        await expect(page.getByRole('link', { name: /A dream about flying/ })).toBeVisible({
          timeout: 15_000,
        })
        await shot('journal timeline all')
        await openPill(page, w.all, w)
        await shot('journal pill open')
        await page.getByRole('radio', { name: new RegExp(dreamsName) }).click()
        await expect(page.getByRole('button', { name: w.pill(dreamsName) })).toBeVisible({
          timeout: 15_000,
        })
        await page.goto('/')
        await expect(page.getByRole('button', { name: w.pill(dreamsName) })).toBeVisible({
          timeout: 15_000,
        })
        await shot('journal home')

        await page.goto('/settings/journals')
        await expect(
          page.getByRole('button', { name: w.edit('Gyereknevelési megfigyelések') }),
        ).toBeVisible({ timeout: 15_000 })
        await shot('journal list')
        await page.getByRole('button', { name: w.newJournal }).click()
        await page.getByLabel(w.name).fill('Utazások')
        await page.getByRole('radio', { name: language === 'hu' ? 'Repülő' : 'Plane' }).click()
        await shot('journal create')
        await page.getByLabel(w.anyEmoji).fill('ab')
        await shot('journal emoji bad')
        await page.getByLabel(w.anyEmoji).fill('🦉')
        await shot('journal emoji typed')
        await page.getByRole('button', { name: w.cancel }).click()

        await page.getByRole('button', { name: w.edit(w.base) }).click()
        await expect(page.getByRole('dialog', { name: w.entryTitle })).toBeVisible({
          timeout: 15_000,
        })
        await shot('journal edit default')
        await page.getByRole('button', { name: w.cancel }).click()

        await page.getByRole('button', { name: w.edit(dreamsName) }).click()
        await page.getByRole('button', { name: w.remove }).click()
        await expect(page.getByRole('alertdialog')).toBeVisible({ timeout: 15_000 })
        await shot('journal delete move')
        await page.getByRole('radio', { name: w.deleteAll }).check({ force: true })
        await shot('journal delete all')
        await page.getByRole('button', { name: w.cancel }).click()
        await page.getByRole('button', { name: w.cancel }).click()

        await page.goto(`/entries/${entryId}`)
        await expect(page.locator('.jline')).toBeVisible({ timeout: 15_000 })
        await shot('journal entry')
        await page.getByRole('button', { name: w.more }).click()
        await expect(page.getByRole('menuitem', { name: w.move })).toBeVisible({ timeout: 15_000 })
        await shot('journal entry menu')
        await page.getByRole('menuitem', { name: w.move }).click()
        await expect(page.getByRole('dialog')).toBeVisible({ timeout: 15_000 })
        await shot('journal entry move')
        await page.getByRole('button', { name: w.cancel }).click()

        await page.goto('/write')
        await expect(page.getByLabel(w.text)).toBeVisible({ timeout: 15_000 })
        await expect(page.getByRole('button', { name: w.pill(dreamsName) })).toBeVisible({
          timeout: 15_000,
        })
        await shot('journal writer')

        await page.goto('/record')
        await expect(page.locator('.jline.dest')).toBeVisible({ timeout: 15_000 })
        await shot('journal recorder')
      })
    })
  }
})
