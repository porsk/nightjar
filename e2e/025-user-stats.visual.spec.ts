import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const now = new Date('2026-12-06T12:00:00.000Z')

/** The numbers of the mockup screen meA. */
const dora = {
  memberSince: '2026-03-14T10:00:00.000Z',
  lastSignInAt: '2026-12-06T07:12:00.000Z',
  journals: 4,
  entries: 312,
  voiceEntries: 198,
  writtenEntries: 114,
  recordings: 231,
  recordingMs: 2480 * 60_000,
  wordsWritten: 58_400,
  wordsSpoken: 309_800,
  photos: 86,
  favourites: 23,
}

/** A small journal: the first book is still ahead. */
const small = {
  ...dora,
  journals: 1,
  entries: 9,
  voiceEntries: 5,
  writtenEntries: 4,
  recordings: 6,
  recordingMs: 38 * 60_000,
  wordsWritten: 1150,
  wordsSpoken: 4700,
  photos: 2,
  favourites: 1,
}

/** Words that end just below the longest title on both lists. */
const longTitle = { ...dora, wordsWritten: 48_000, wordsSpoken: 0 }

const newUser = {
  ...dora,
  memberSince: '2026-12-06T09:00:00.000Z',
  lastSignInAt: '2026-12-06T20:05:00.000Z',
  journals: 1,
  entries: 0,
  voiceEntries: 0,
  writtenEntries: 0,
  recordings: 0,
  recordingMs: 0,
  wordsWritten: 0,
  wordsSpoken: 0,
  photos: 0,
  favourites: 0,
}

const users = [
  ['u-1', 'Dóra', 'dora', true, '2026-12-06T07:12:00.000Z'],
  ['u-2', 'Anna', 'anna', false, '2026-12-05T20:40:00.000Z'],
  ['u-3', 'Kati', 'kati.m', false, '2026-10-30T10:00:00.000Z'],
  ['u-4', 'Bence', 'bence.k', false, null],
].map(([id, name, username, isAdmin, lastSignInAt]) => ({
  id,
  name,
  username,
  isAdmin,
  createdAt: '2026-03-14T10:00:00.000Z',
  lastSignInAt,
}))

const annaStats = {
  memberSince: '2026-11-03T10:00:00.000Z',
  lastSignInAt: '2026-12-05T20:40:00.000Z',
  journals: 1,
  entries: 9,
  voiceEntries: 5,
  writtenEntries: 4,
  recordings: 6,
  recordingMs: 38 * 60_000,
  wordsWritten: 1150,
  wordsSpoken: 4700,
}

async function mockServer(page: Page) {
  const state = { own: dora as object, transcription: 'ready' }
  await page.route('**/api/v1/me/stats', (route) => route.fulfill({ json: state.own }))
  await page.route('**/api/v1/transcription', (route) =>
    route.fulfill({
      json: {
        state: state.transcription,
        engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' },
      },
    }),
  )
  await page.route('**/api/v1/admin/users', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: { users } }) : route.fallback(),
  )
  await page.route('**/api/v1/admin/users/*/stats', (route) => route.fulfill({ json: annaStats }))
  return state
}

test.describe('025-user-stats: the stats screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        serviceWorkers: 'block',
        timezoneId: 'Europe/Budapest',
      })

      test(`AC-14: Stats, empty, transcription off, Users and the overview pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        const hu = language === 'hu'
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        const server = await mockServer(page)
        await page.clock.setFixedTime(now)

        await page.goto('/settings/stats')
        await expect(
          page.getByRole('heading', { level: 2, name: hu ? 'Számokban' : 'In numbers' }),
        ).toBeVisible()
        await expect(
          page.getByRole('img', {
            name: hu ? '198 hanggal, 114 írásban' : '198 with voice, 114 written',
          }),
        ).toBeVisible()
        const tabs = page.getByRole('navigation', {
          name: hu ? 'Beállítások' : 'Settings',
          exact: true,
        })
        await expect(tabs.getByRole('link')).toHaveCount(6)
        const bars = page.getByRole('progressbar')
        await expect(bars).toHaveCount(2)
        for (const bar of await bars.all()) {
          await expect(bar).toHaveAttribute('aria-valuemin', '0')
          await expect(bar).toHaveAttribute('aria-valuemax', '100')
          await expect(bar).toHaveAttribute('aria-valuenow', /^\d+$/)
          expect(await bar.getAttribute('aria-label')).toBeTruthy()
        }
        await expect(bars.first()).toHaveAccessibleName(
          hu ? 'A Gyűrűk Ura' : 'The Lord of the Rings',
        )
        await checkScreen(page, testInfo, 'stats big', tag)

        server.own = small
        await page.goto('/settings/stats')
        await expect(page.getByRole('progressbar').first()).toBeVisible()
        await checkScreen(page, testInfo, 'stats small', tag)

        server.own = longTitle
        await page.goto('/settings/stats')
        await expect(
          page.getByRole('progressbar', {
            name: hu
              ? 'Harry Potter és a bölcsek köve'
              : "Harry Potter and the Philosopher's Stone",
          }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'stats long title', tag)

        server.own = newUser
        await page.goto('/settings/stats')
        await expect(
          page.getByText(
            hu ? 'Itt fogod látni, mennyit meséltél' : 'This is where your story adds up',
          ),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'stats empty', tag)

        server.own = { ...dora, wordsSpoken: 0, recordingMs: 365 * 60_000 }
        server.transcription = 'off'
        await page.goto('/settings/stats')
        await expect(
          page.getByText(hu ? 'Az átírás ki van kapcsolva' : 'Transcription is off', {
            exact: true,
          }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'stats transcription off', tag)

        await page.goto('/settings/users')
        const rows = page.getByRole('button', { name: hu ? /szerkesztése$/ : /^Edit / })
        await expect(rows).toHaveCount(4)
        await checkScreen(page, testInfo, 'users', tag)

        await page.getByRole('button', { name: hu ? 'Anna szerkesztése' : 'Edit Anna' }).click()
        const dialog = page.getByRole('dialog')
        await expect(
          dialog.getByRole('heading', { level: 3, name: hu ? 'Áttekintés' : 'Overview' }),
        ).toBeVisible()
        await expect(
          dialog.getByText(hu ? '5 hanggal, 4 írásban' : '5 with voice, 4 written'),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'user overview', tag)
      })
    })
  }
})
