import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { addUser, secondPassword, signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedEntry,
  seedJournal,
  uniqueIp,
  uniqueUsername,
} from './support/server.ts'

const clip = path.join(import.meta.dirname, 'fixtures', 'en-sample.wav')

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

let headers: Record<string, string>

test.beforeEach(async ({ context, page }) => {
  headers = { 'x-forwarded-for': uniqueIp() }
  await context.setExtraHTTPHeaders(headers)
  await createAccount()
  await signInAs(page)
})

const pill = (page: Page, name?: string) =>
  page.getByRole('button', {
    name: name ? `Journal: ${name}. Choose another journal` : /^Journal: .*Choose another journal/,
  })

const pickJournal = async (page: Page, from: string, to: RegExp | string) => {
  await pill(page, from).click()
  await page.getByRole('radio', { name: to }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test.describe('015-journals: the switcher and moving', () => {
  test('AC-14: with only the default journal there is no pill, no journal line, no "…" and no chip', async ({
    page,
  }) => {
    const { entryId } = await seedEntry({ bodyMd: 'The only journal', entryDate: today() })
    for (const url of ['/', '/timeline', '/search']) {
      await page.goto(url)
      await expect(page.locator('main h1').first()).toBeVisible()
      await expect(pill(page)).toHaveCount(0)
    }
    await page.goto(`/entries/${entryId}`)
    await expect(page.getByRole('button', { name: 'Favourite' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await expect(page.getByText('Journal:')).toHaveCount(0)
    await page.goto('/write')
    await expect(page.getByLabel('Entry text')).toBeVisible()
    await expect(pill(page)).toHaveCount(0)
  })

  test('AC-15: picking Dreams scopes Idővonal, Ma and Keresés and survives a reload', async ({
    page,
  }) => {
    const dreams = await seedJournal({ name: 'Dreams', emoji: '🌙' })
    await seedJournal({ name: 'Work' })
    await seedEntry({ bodyMd: 'Personal note', entryDate: today() })
    await seedEntry({ bodyMd: 'Dream note', entryDate: today(), journalId: dreams })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Personal note/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Dream note/ })).toBeVisible()

    await pickJournal(page, 'All journals', /Dreams/)
    await expect(pill(page, 'Dreams')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Dream note/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Personal note/ })).toHaveCount(0)

    await page.getByRole('link', { name: 'Today' }).first().click()
    await expect(page.getByRole('link', { name: /Dream note/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Personal note/ })).toHaveCount(0)

    await page.getByRole('link', { name: 'Search' }).first().click()
    await page.getByRole('searchbox', { name: 'Search' }).fill('note')
    await expect(page.getByText('1 result')).toBeVisible()
    await expect(page.getByRole('link', { name: /Dream note/ })).toBeVisible()

    await page.reload()
    await expect(pill(page, 'Dreams')).toBeVisible()
  })

  test('AC-16: with all journals each card names its journal', async ({ page }) => {
    const dreams = await seedJournal({ name: 'Dreams', emoji: '🌙' })
    await seedEntry({ bodyMd: 'Personal note', entryDate: today() })
    await seedEntry({ bodyMd: 'Dream note', entryDate: today(), journalId: dreams })
    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Dream note/ })).toContainText('Dreams')
    await expect(page.getByRole('link', { name: /Personal note/ })).toContainText('Journal')
  })

  test('AC-18: the writer chip starts on the current journal and the changed one gets the entry', async ({
    page,
  }) => {
    await seedJournal({ name: 'Dreams', emoji: '🌙' })
    await seedJournal({ name: 'Work' })
    await page.goto('/timeline')
    await pickJournal(page, 'All journals', /Dreams/)
    await page.goto('/write')
    await expect(pill(page, 'Dreams')).toBeVisible()
    await pickJournal(page, 'Dreams', /Work/)
    await page.getByLabel('Entry text').fill('A note for work')
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/entries') && response.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Done' }).click()
    await saved
    await expect(page.getByText('Journal:')).toBeVisible()
    await expect(page.locator('.jline')).toContainText('Work')
  })

  test('AC-19: an uploaded file lands in the current journal', async ({ page }) => {
    await seedJournal({ name: 'Dreams', emoji: '🌙' })
    await page.goto('/timeline')
    await pickJournal(page, 'All journals', /Dreams/)
    await page.goto('/upload')
    await page.locator('input[type="file"]').setInputFiles(clip)
    await page.getByRole('button', { name: 'Upload' }).click()
    await expect(page.getByTestId('recording-card')).toBeVisible()
    await expect(page.locator('.jline')).toContainText('Dreams')
  })

  test('AC-20: moving an entry changes its line and the scoped timelines without a reload', async ({
    page,
  }) => {
    await seedJournal({ name: 'Dreams', emoji: '🌙' })
    const { entryId } = await seedEntry({ bodyMd: 'A movable note', entryDate: today() })
    await page.goto(`/entries/${entryId}`)
    await expect(page.locator('.jline')).toContainText('Journal')
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: /Move to another journal/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Move to another journal' })
    await dialog.getByRole('radio', { name: /Dreams/ }).click()
    await dialog.getByRole('button', { name: 'Move' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.jline')).toContainText('Dreams')

    await page.goto('/timeline')
    await pickJournal(page, 'All journals', /Dreams/)
    await expect(page.getByRole('link', { name: /A movable note/ })).toBeVisible()
    await pickJournal(page, 'Dreams', /Journal/)
    await expect(page.getByRole('link', { name: /A movable note/ })).toHaveCount(0)
  })
})

test.describe('015-journals: Settings > Journals', () => {
  test('AC-21: a basic user sees six tabs and an admin eight, with the list and its lines', async ({
    page,
    browser,
  }) => {
    const tabs = async (target: Page) => {
      const links = target.getByRole('navigation', { name: 'Settings' }).getByRole('link')
      await expect(links.first()).toBeVisible()
      return links.allTextContents()
    }
    await page.goto('/settings/journals')
    expect(await tabs(page)).toEqual([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Transcription',
      'Users',
      'Account',
      'About',
    ])
    await expect(
      page.getByText("Only you see your journals and favourites, admins don't either."),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit Journal' })).toBeVisible()
    await expect(page.getByText('Default')).toBeVisible()
    await expect(page.getByText(/Once you create a second journal/)).toBeVisible()

    const username = uniqueUsername('basic')
    await addUser(page, { name: 'Basic', username, isAdmin: false })
    const context = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': uniqueIp() },
    })
    const second = await context.newPage()
    await signInAs(second, username, secondPassword)
    await second.goto('/settings/journals')
    expect(await tabs(second)).toEqual([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Account',
      'About',
    ])
    await context.close()
  })

  test('AC-22: a new journal Utazások with ✈️ shows in the list and in the pill, a taken name is refused', async ({
    page,
  }) => {
    await page.goto('/settings/journals')
    await page.getByRole('button', { name: 'New journal' }).click()
    const dialog = page.getByRole('dialog', { name: 'New journal' })
    await dialog.getByLabel('Name').fill('Utazások')
    await dialog.getByRole('radio', { name: 'Plane' }).click()
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Edit Utazások' })).toBeVisible()
    await page.goto('/timeline')
    await expect(pill(page, 'All journals')).toBeVisible()
    await pill(page, 'All journals').click()
    await expect(page.getByRole('radio', { name: /Utazások/ })).toContainText('✈️')
    await page.keyboard.press('Escape')

    await page.goto('/settings/journals')
    await page.getByRole('button', { name: 'New journal' }).click()
    await page.getByLabel('Name').fill('utazások')
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page.getByText('This name is taken.')).toBeVisible()
  })

  test('AC-23: an emoji typed into the field is saved', async ({ page }) => {
    await page.goto('/settings/journals')
    await page.getByRole('button', { name: 'New journal' }).click()
    const dialog = page.getByRole('dialog', { name: 'New journal' })
    await dialog.getByLabel('Name').fill('Owls')
    await dialog.getByLabel('Or any emoji').fill('🦉')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(page.getByRole('button', { name: 'Edit Owls' })).toBeVisible()
    await expect(
      page
        .getByRole('button', { name: 'Edit Owls' })
        .locator('xpath=ancestor::div[contains(@class,"urow")]'),
    ).toContainText('🦉')
    await page.getByRole('button', { name: 'Edit Owls' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit journal' })
    await edit.getByLabel('Or any emoji').fill('ab')
    await expect(edit.getByText('Enter just one emoji here.')).toBeVisible()
    await expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  test('AC-25: deleting with the entries moved, then deleting another with its entries after typing the name', async ({
    page,
  }) => {
    const dreams = await seedJournal({ name: 'Dreams', emoji: '🌙' })
    const trash = await seedJournal({ name: 'Trash' })
    await seedEntry({ bodyMd: 'Moves away', entryDate: today(), journalId: dreams })
    await seedEntry({ bodyMd: 'Goes with it', entryDate: today(), journalId: trash })
    await page.goto('/settings/journals')

    await page.getByRole('button', { name: 'Edit Dreams' }).click()
    await page.getByRole('button', { name: 'Delete journal' }).click()
    const move = page.getByRole('alertdialog')
    await expect(move.getByRole('radio', { name: /Move them to another journal/ })).toBeChecked()
    await move.getByRole('button', { name: 'Delete journal' }).click()
    await expect(page.getByRole('button', { name: 'Edit Dreams' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Edit Trash' }).click()
    await page.getByRole('button', { name: 'Delete journal' }).click()
    const all = page.getByRole('alertdialog')
    await all.getByText('Delete them with the journal').click()
    const confirm = all.getByRole('button', { name: 'Delete for good' })
    await expect(confirm).toHaveAttribute('aria-disabled', 'true')
    await all.getByLabel(/To confirm, type the journal's name/).fill('TRASH')
    await confirm.click()
    await expect(page.getByRole('button', { name: 'Edit Trash' })).toHaveCount(0)

    await page.goto('/timeline')
    await expect(page.getByRole('link', { name: /Moves away/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Goes with it/ })).toHaveCount(0)
  })
})
