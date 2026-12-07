import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedJournal, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const now = new Date('2026-11-26T20:14:00.000Z')

/** The days of November 2026 in the mockup: journal (a is the default one) and mood (0 for none) of each entry. */
const november: Record<number, [string, number][]> = {
  1: [['a', 4]],
  3: [
    ['a', 3],
    ['b', 0],
  ],
  4: [['c', 0]],
  5: [['a', 2]],
  7: [['a', 5]],
  8: [['a', 4]],
  9: [['b', 2]],
  10: [['a', 3]],
  11: [['c', 0]],
  12: [['a', 3]],
  14: [
    ['a', 5],
    ['c', 4],
  ],
  15: [['a', 4]],
  17: [['b', 1]],
  18: [['a', 2]],
  19: [['a', 3]],
  21: [['a', 5]],
  23: [
    ['a', 3],
    ['b', 1],
  ],
  25: [
    ['a', 2],
    ['c', 0],
  ],
  26: [
    ['a', 4],
    ['b', 0],
    ['c', 3],
  ],
}

const pad = (value: number | string) => String(value).padStart(2, '0')

function monthBody(own: boolean, overrides: object = {}) {
  const days = Object.entries(november).flatMap(([day, entries]) => {
    const chosen = entries.filter(([journal]) => !own || journal === 'a')
    if (chosen.length === 0) return []
    const moods = chosen.map(([, mood]) => mood).filter(Boolean)
    const mood = moods.length
      ? Math.round(moods.reduce((sum, value) => sum + value, 0) / moods.length)
      : null
    return [{ date: `2026-11-${pad(day)}`, entries: chosen.length, mood }]
  })
  return {
    month: '2026-11',
    days,
    ...(own
      ? { entries: 15, activeDays: 15, words: 2160, moods: [0, 3, 5, 4, 3] }
      : { entries: 25, activeDays: 19, words: 3480, moods: [2, 4, 6, 5, 3] }),
    longestRun: { days: 6, start: '2026-09-01' },
    hasEntries: true,
    ...overrides,
  }
}

const noMoodMonth = {
  month: '2026-11',
  days: [
    { date: '2026-11-25', entries: 1, mood: null },
    { date: '2026-11-26', entries: 1, mood: null },
  ],
  entries: 2,
  activeDays: 2,
  words: 140,
  moods: [0, 0, 0, 0, 0],
  longestRun: { days: 2, start: '2026-11-25' },
  hasEntries: true,
}

const emptyMonth = {
  month: '2026-11',
  days: [],
  entries: 0,
  activeDays: 0,
  words: 0,
  moods: [0, 0, 0, 0, 0],
  longestRun: null,
  hasEntries: false,
}

const item = (id: string, entryDate: string, journalId: string, excerpt: string, mood = 0) => ({
  id,
  entryDate,
  createdAt: `${entryDate}T19:42:00.000Z`,
  hasRecordings: false,
  excerpt,
  totalDurationMs: 0,
  badge: null,
  mood: mood || null,
  journalId,
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
})

interface Mock {
  month: 'normal' | 'noMood' | 'empty' | 'fail' | 'held'
  release: () => void
}

async function mockCalendar(page: Page, ids: { a: string; b: string; c: string }) {
  const mock: Mock = { month: 'normal', release: () => undefined }
  const held = new Promise<void>((resolve) => {
    mock.release = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/v1/calendar',
    async (route) => {
      const own = new URL(route.request().url()).searchParams.get('journal') === ids.a
      if (mock.month === 'fail') {
        await route.fulfill({
          status: 500,
          json: { error: { code: 'internal_error', message: 'x' } },
        })
        return
      }
      if (mock.month === 'held') await held
      const body =
        mock.month === 'noMood' ? noMoodMonth : mock.month === 'empty' ? emptyMonth : monthBody(own)
      await route.fulfill({ json: body })
    },
  )
  await page.route(
    (url) => url.pathname === '/api/v1/calendar/year',
    (route) =>
      route.fulfill({
        json: { year: 2026, months: [9, 6, 11, 8, 13, 7, 4, 5, 14, 12, 15, 0] },
      }),
  )
  await page.route(
    (url) => url.pathname === '/api/v1/entries' && url.searchParams.has('date'),
    (route) => {
      const url = new URL(route.request().url())
      const day = url.searchParams.get('date') ?? ''
      const own = url.searchParams.get('journal') === ids.a
      const all = [
        item(
          'd26a',
          '2026-11-26',
          ids.a,
          'Hosszú nap, de jó értelemben. Délelőtt a megbeszélés.',
          4,
        ),
        item('d26b', '2026-11-26', ids.b, 'Álom a hajóról, amin mindenki nevetett.'),
        item('d23a', '2026-11-23', ids.a, 'Reggeli gondolatok a költözésről.', 3),
        item('d23b', '2026-11-23', ids.b, 'Furcsa álom a kertről.', 1),
      ].filter((entry) => entry.entryDate === day && (!own || entry.journalId === ids.a))
      return route.fulfill({ json: { items: all, nextCursor: null, total: null } })
    },
  )
  return mock
}

/** The grid has 7 columns, the tile labels sit inside their tiles, and on a wide screen grid and stats are left of the day panel. */
async function expectCalendarLayout(page: Page, width: number) {
  const boxes = async (selector: string) =>
    await page.locator(selector).evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          overflows: element.scrollWidth > element.clientWidth + 1,
        }
      }),
    )
  const cells = await boxes('.mgrid button')
  const columns = new Set(cells.map((cell) => Math.round(cell.left)))
  expect(columns.size, 'columns of the grid').toBe(7)
  const rows = new Map<number, number>()
  for (const cell of cells)
    rows.set(Math.round(cell.top), (rows.get(Math.round(cell.top)) ?? 0) + 1)
  expect(Math.max(...rows.values()), 'days in a row').toBe(7)

  const tiles = await boxes('.cmtile')
  const labels = await boxes('.cmtile span')
  expect(tiles).toHaveLength(3)
  expect(labels).toHaveLength(3)
  for (const [index, label] of labels.entries()) {
    const tile = tiles[index]
    expect(label.left, `label ${String(index)} left`).toBeGreaterThanOrEqual((tile?.left ?? 0) - 1)
    expect(label.right, `label ${String(index)} right`).toBeLessThanOrEqual((tile?.right ?? 0) + 1)
    expect(label.overflows, `label ${String(index)} overflows`).toBe(false)
  }

  if (width === 1280) {
    const [grid] = await boxes('.mcal')
    const [stats] = await boxes('.stats')
    const [panel] = await boxes('.dayp')
    expect(grid?.right, 'grid left of the day panel').toBeLessThanOrEqual(panel?.left ?? 0)
    expect(stats?.right, 'stats left of the day panel').toBeLessThanOrEqual(panel?.left ?? 0)
  }
}

test.describe('026-calendar: the calendar screens are accessible and fit the screen', () => {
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

      test(`AC-21: the month, the empty day, the picker, no entries, no moods, loading and the error pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        const hu = language === 'hu'
        await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
        await createAccount(language)
        await signInAs(page)
        await page.clock.setFixedTime(now)
        const b = await seedJournal({ name: hu ? 'Álmok' : 'Dreams', emoji: '🌙' })
        const c = await seedJournal({ name: hu ? 'Munka' : 'Work' })
        const list = (await (await page.request.get('/api/v1/journals')).json()) as {
          journals: { id: string; isDefault: boolean }[]
        }
        const a = list.journals.find((journal) => journal.isDefault)?.id ?? ''
        const mock = await mockCalendar(page, { a, b, c })
        const scope = async (journal: string | null) => {
          const response = await page.request.patch('/api/v1/me/settings', {
            data: { currentJournalId: journal },
          })
          expect(response.ok()).toBe(true)
        }
        const grid = page.getByRole('group', { name: hu ? '2026. november' : 'November 2026' })
        const stats = page.getByRole('region', { name: hu ? 'Novemberben' : 'In November' })
        const day = (number: number) => page.locator('.mgrid button').nth(number - 1)

        await scope(a)
        await page.goto('/timeline?view=calendar')
        await expect(grid).toBeVisible()
        await expect(stats).toBeVisible()
        await expect(page.getByRole('link', { name: /Hosszú nap/ })).toBeVisible()
        await checkScreen(page, testInfo, 'calendar words', tag)
        await expectCalendarLayout(page, width)

        await day(24).click()
        await expect(
          page.getByRole('button', { name: hu ? 'Írás erre a napra' : 'Write for this day' }),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'empty day', tag)

        await scope(null)
        await page.goto('/timeline?view=calendar')
        await day(23).click()
        await expect(page.getByRole('link', { name: /Furcsa álom/ })).toBeVisible()
        await expect(stats).toBeVisible()
        await checkScreen(page, testInfo, 'calendar all journals', tag)

        await page.getByRole('button', { name: hu ? '2026. november' : 'November 2026' }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await expect(page.getByText(hu ? '15 bejegyzés' : '15 entries').first()).toBeVisible()
        await checkScreen(page, testInfo, 'month picker', tag)
        await page.keyboard.press('Escape')

        mock.month = 'noMood'
        await page.goto('/timeline?view=calendar')
        await expect(
          page.getByText(hu ? /^Ebben a hónapban még nem/ : /^No mood this month/),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'stats no mood', tag)

        mock.month = 'empty'
        await page.goto('/timeline?view=calendar')
        await expect(
          page.getByText(hu ? 'Itt fognak látszani a napjaid' : 'Your days will show up here'),
        ).toBeVisible()
        await checkScreen(page, testInfo, 'calendar empty', tag)

        mock.month = 'fail'
        await page.goto('/timeline?view=calendar')
        await expect(page.getByRole('alert')).toBeVisible()
        await checkScreen(page, testInfo, 'calendar error', tag)

        mock.month = 'held'
        await page.goto('/timeline?view=calendar')
        await expect(page.locator('.skdot').first()).toBeVisible()
        await expect(grid).toBeVisible()
        await checkScreen(page, testInfo, 'calendar loading', tag)
        mock.release()
      })
    })
  }
})
