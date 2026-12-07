import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { createQueryClient } from './query-client.ts'
import { entryBody } from './test-browser.ts'
import { FakeEventSource } from './test-fakes.ts'
import {
  emptyPage,
  journalsRoute,
  pageOf,
  signedInIn,
  timelineItem,
  wideScreen,
} from './test-journals.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

type Handler = () => Response | Promise<Response>

// several steps under a fake clock take a while on a busy machine
vi.setConfig({ testTimeout: 20_000 })

const pad = (value: number | string) => String(value).padStart(2, '0')

/** The days of November 2026 in the mockup: journal and mood (0 for none) of each entry. */
const november: Record<number, [string, number][]> = {
  1: [['j1', 4]],
  3: [
    ['j1', 3],
    ['j2', 0],
  ],
  4: [['j3', 0]],
  5: [['j1', 2]],
  7: [['j1', 5]],
  8: [['j1', 4]],
  9: [['j2', 2]],
  10: [['j1', 3]],
  11: [['j3', 0]],
  12: [['j1', 3]],
  14: [
    ['j1', 5],
    ['j3', 4],
  ],
  15: [['j1', 4]],
  17: [['j2', 1]],
  18: [['j1', 2]],
  19: [['j1', 3]],
  21: [['j1', 5]],
  23: [
    ['j1', 3],
    ['j2', 1],
  ],
  25: [
    ['j1', 2],
    ['j3', 0],
  ],
  26: [
    ['j1', 4],
    ['j2', 0],
    ['j3', 3],
  ],
}

const daysOf = (journal?: string) =>
  Object.entries(november).flatMap(([day, entries]) => {
    const own = entries.filter(([id]) => !journal || id === journal)
    if (own.length === 0) return []
    const moods = own.map(([, mood]) => mood).filter(Boolean)
    const mood = moods.length
      ? Math.round(moods.reduce((sum, value) => sum + value, 0) / moods.length)
      : null
    return [{ date: `2026-11-${pad(day)}`, entries: own.length, mood }]
  })

const numbers = {
  all: { entries: 25, activeDays: 19, words: 3480, moods: [2, 4, 6, 5, 3] },
  j1: { entries: 15, activeDays: 15, words: 2160, moods: [0, 3, 5, 4, 3] },
}

const monthBody = (month = '2026-11', journal?: 'j1', overrides: object = {}) => ({
  month,
  days: month === '2026-11' ? daysOf(journal) : [],
  ...(month === '2026-11' ? numbers[journal ?? 'all'] : numbers.all),
  longestRun: { days: 6, start: '2026-09-01' },
  hasEntries: true,
  ...overrides,
})

const emptyMonth = (month: string) =>
  monthBody(month, undefined, {
    days: [],
    entries: 0,
    activeDays: 0,
    words: 0,
    moods: [0, 0, 0, 0, 0],
    longestRun: null,
  })

const monthUrl = (month: string, journal?: string) =>
  `GET /api/v1/calendar?month=${month}${journal ? `&journal=${journal}` : ''}`
const yearUrl = (year: number, journal?: string) =>
  `GET /api/v1/calendar/year?year=${String(year)}${journal ? `&journal=${journal}` : ''}`
const dayUrl = (day: string, journal?: string) =>
  `GET /api/v1/entries?date=${day}${journal ? `&journal=${journal}` : ''}`
const settingsPatch = 'PATCH /api/v1/me/settings'

const hello = timelineItem({ id: 'e26', excerpt: 'Hosszú nap, de jó értelemben.' })

/** The routes of a user with three journals looking at November 2026, in the pill's journal or in all of them. */
const calendarRoutes = (language: 'hu' | 'en' = 'hu', journal: 'j1' | null = 'j1') => ({
  ...signedInIn(journal, language),
  ...journalsRoute(),
  [monthUrl('2026-11', journal ?? undefined)]: () =>
    json(monthBody('2026-11', journal ?? undefined)),
  [dayUrl('2026-11-26', journal ?? undefined)]: () => pageOf([hello]),
})

const tick = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(50, left)))
  }
  await act(() => vi.advanceTimersByTimeAsync(0))
}

const dayButton = (day: number) =>
  screen.getByRole('button', { name: new RegExp(`^november ${String(day)}\\.,`) })
const enDayButton = (day: number) =>
  screen.getByRole('button', { name: new RegExp(`^\\w+, November ${String(day)}(,|$)`) })
const mark = (button: HTMLElement) => button.querySelector('.mk')
const search = () => screen.getByTestId('location').dataset.search
const monthButton = (name: string) => screen.findByRole('button', { name })
const busyRegion = () => document.querySelector('[aria-busy="true"]')

beforeEach(async () => {
  await i18n.changeLanguage('hu')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-26T20:14:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('026-calendar: the calendar view of Idővonal', () => {
  describe('switch and URL', () => {
    const listRoutes = () => ({
      ...calendarRoutes(),
      'GET /api/v1/entries?limit=30&journal=j1': () => pageOf([hello]),
    })

    it('AC-7: Nézet has Lista (current) and Naptár, and the tab bar keeps 4 tabs', async () => {
      stubApi(listRoutes())
      renderApp('/timeline')
      const nav = await screen.findByRole('navigation', { name: 'Nézet' })
      const links = within(nav).getAllByRole('link')
      expect(links.map((link) => link.textContent)).toEqual(['Lista', 'Naptár'])
      expect(links[0]).toHaveAttribute('aria-current', 'page')
      expect(links[1]).not.toHaveAttribute('aria-current')
      expect(document.querySelectorAll('nav.tabs a')).toHaveLength(4)
    })

    it('AC-7: Naptár opens the calendar with the pill and no filter button, and Lista goes back to the list', async () => {
      stubApi(listRoutes())
      const user = userEvent.setup()
      renderApp('/timeline')
      await screen.findByText('Hosszú nap, de jó értelemben.')
      expect(screen.getByRole('button', { name: 'Szűrés' })).toBeInTheDocument()
      await user.click(screen.getByRole('link', { name: 'Naptár' }))
      expect(await monthButton('2026. november')).toBeInTheDocument()
      expect(search()).toBe('?view=calendar')
      expect(screen.getByRole('link', { name: 'Naptár' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('button', { name: /^Napló: Personal/ })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Szűrés' })).toBeNull()
      await user.click(screen.getByRole('link', { name: 'Lista' }))
      expect(await screen.findByRole('button', { name: 'Szűrés' })).toBeInTheDocument()
      expect(search()).toBe('')
    })

    it('AC-7: list filters in the URL are ignored by the calendar', async () => {
      const calls = stubApi(calendarRoutes())
      renderApp('/timeline?view=calendar&from=2026-11-01&mood=3&fav=1')
      expect(await monthButton('2026. november')).toBeInTheDocument()
      await screen.findByText('Hosszú nap, de jó értelemben.')
      expect(screen.queryByRole('button', { name: 'Szűrés' })).toBeNull()
      expect(
        calls.map((call) => call.key).filter((key) => /from=|mood=|favourite=/.test(key)),
      ).toEqual([])
    })
  })

  describe('month grid', () => {
    it('AC-8: the grid starts on Monday, marks days with a face or a dot, and rings today', async () => {
      stubApi(calendarRoutes('hu', null))
      renderApp('/timeline?view=calendar')
      const group = await screen.findByRole('group', { name: '2026. november' })
      expect([...group.querySelectorAll('.dow')].map((head) => head.textContent)).toEqual([
        'H',
        'K',
        'Sze',
        'Cs',
        'P',
        'Szo',
        'V',
      ])
      expect(group.querySelectorAll('.dow[aria-hidden="true"]')).toHaveLength(7)
      expect(group.children[7 + 6]).toBe(dayButton(1))
      expect(group.querySelectorAll('button')).toHaveLength(30)
      expect(mark(dayButton(5))?.querySelector('svg.fc')).not.toBeNull()
      for (const day of [4, 11]) {
        expect(mark(dayButton(day))?.querySelector('.cdot')).not.toBeNull()
        expect(mark(dayButton(day))?.querySelector('svg')).toBeNull()
      }
      expect(mark(dayButton(6))?.children).toHaveLength(0)
      expect(dayButton(26)).toHaveClass('tdy')
      expect(dayButton(25)).not.toHaveClass('tdy')
      for (const day of [27, 28, 29, 30]) {
        const off = dayButton(day)
        expect(off).toHaveAttribute('aria-disabled', 'true')
        expect(mark(off)?.children).toHaveLength(0)
      }
      expect(screen.getByText('a nap hangulata (átlag)')).toBeInTheDocument()
      expect(screen.getByText('bejegyzés, hangulat nélkül')).toBeInTheDocument()
    })

    it('AC-8: a day is named by its date, the entries and the day mood', async () => {
      stubApi(calendarRoutes('hu', null))
      renderApp('/timeline?view=calendar')
      await screen.findByRole('group', { name: '2026. november' })
      expect(
        screen.getByRole('button', {
          name: 'november 23., hétfő, 2 bejegyzés, hangulat: Borongós',
        }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'november 6., péntek, nincs bejegyzés' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'november 4., szerda, 1 bejegyzés' }),
      ).toBeInTheDocument()
    })

    it('AC-8: in English the same day reads "Monday, November 23, 2 entries, mood: Low"', async () => {
      await i18n.changeLanguage('en')
      stubApi(calendarRoutes('en', null))
      renderApp('/timeline?view=calendar')
      await screen.findByRole('group', { name: 'November 2026' })
      expect(
        screen.getByRole('button', { name: 'Monday, November 23, 2 entries, mood: Low' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Friday, November 6, no entries' }),
      ).toBeInTheDocument()
    })
  })

  describe('day panel', () => {
    it('AC-9: today is picked and its entries show under "Ma, november 26."', async () => {
      stubApi(calendarRoutes())
      renderApp('/timeline?view=calendar')
      expect(await screen.findByRole('heading', { name: 'Ma, november 26.' })).toBeInTheDocument()
      expect(screen.getByText('1 bejegyzés')).toBeInTheDocument()
      expect(await screen.findByText('Hosszú nap, de jó értelemben.')).toBeInTheDocument()
      expect(dayButton(26)).toHaveAttribute('aria-pressed', 'true')
    })

    it('AC-9: tapping 23 shows its two cards with their journal line, moves the pressed day and keeps it in the URL; a card opens the entry and back shows 23 again', async () => {
      stubApi({
        ...calendarRoutes('hu', null),
        [dayUrl('2026-11-23')]: () =>
          pageOf([
            timelineItem({ id: 'e1', entryDate: '2026-11-23', excerpt: 'Reggeli gondolatok' }),
            timelineItem({
              id: 'e2',
              entryDate: '2026-11-23',
              journalId: 'j2',
              excerpt: 'Álom a hajóról',
            }),
          ]),
        'GET /api/v1/entries/e1': () => json({ ...entryBody, entryDate: '2026-11-23' }),
        'GET /api/v1/entries/e1/recordings': () => json([]),
      })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await screen.findByRole('heading', { name: 'Ma, november 26.' })
      await user.click(dayButton(23))
      expect(
        await screen.findByRole('heading', { name: 'Hétfő, november 23.' }),
      ).toBeInTheDocument()
      expect(screen.getByText('2 bejegyzés')).toBeInTheDocument()
      const first = await screen.findByRole('link', { name: /Reggeli gondolatok/ })
      expect(first).toHaveTextContent('Personal')
      expect(screen.getByRole('link', { name: /Álom a hajóról/ })).toHaveTextContent('Dreams')
      expect(dayButton(23)).toHaveAttribute('aria-pressed', 'true')
      expect(dayButton(26)).toHaveAttribute('aria-pressed', 'false')
      expect(search()).toBe('?view=calendar&month=2026-11&day=2026-11-23')
      await user.click(first)
      const back = await screen.findByRole('link', { name: 'Vissza' })
      await user.click(back)
      expect(
        await screen.findByRole('heading', { name: 'Hétfő, november 23.' }),
      ).toBeInTheDocument()
      expect(await monthButton('2026. november')).toBeInTheDocument()
      expect(dayButton(23)).toHaveAttribute('aria-pressed', 'true')
    })

    it('AC-10: a past day with no entries says so and offers "Írás erre a napra"', async () => {
      stubApi({ ...calendarRoutes(), [dayUrl('2026-11-24', 'j1')]: () => emptyPage() })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await screen.findByRole('heading', { name: 'Ma, november 26.' })
      await user.click(dayButton(24))
      expect(await screen.findByText('Ezen a napon nincs bejegyzés')).toBeInTheDocument()
      expect(
        screen.getByText(
          'Ha eszedbe jutott valami erről a napról, most is leírhatod vagy elmondhatod.',
        ),
      ).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Írás erre a napra' }))
      expect(screen.getByTestId('location')).toHaveTextContent('/write')
      expect(search()).toBe('?date=2026-11-24')
    })
  })

  describe('writer date', () => {
    it('AC-10: /write?date= starts the entry on that day, and a future or broken date on today', async () => {
      stubApi(signedInIn(null, 'hu'))
      const first = renderApp('/write?date=2026-11-24')
      const dateButton = (name: string) => screen.findByRole('button', { name })
      expect(await dateButton('2026. november 24., kedd')).toBeInTheDocument()
      first.unmount()
      for (const bad of ['2026-12-01', 'nope', '2026-02-30']) {
        const view = renderApp(`/write?date=${bad}`)
        expect(await dateButton('Ma, november 26.')).toBeInTheDocument()
        view.unmount()
      }
    })
  })

  describe('month stats', () => {
    it('AC-11: Személyes shows the month numbers, the mood bars, the run and the link; Minden napló changes them', async () => {
      stubApi({
        ...calendarRoutes(),
        [monthUrl('2026-11')]: () => json(monthBody()),
        [dayUrl('2026-11-26')]: () => pageOf([hello]),
        [settingsPatch]: () => json({ ...me, uiLanguage: 'hu', currentJournalId: null }),
      })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      let stats = await screen.findByRole('region', { name: 'Novemberben' })
      const tile = (label: string) =>
        within(stats)
          .getByText(label, { selector: '.cmtile span' })
          .closest('.cmtile') as HTMLElement
      expect(tile('bejegyzés')).toHaveTextContent(/^15/)
      expect(tile('napon volt bejegyzés')).toHaveTextContent(/^15/)
      expect(tile('szó (leírt és elmondott)')).toHaveTextContent(/^2\s160/)
      expect(
        within(stats).getByRole('heading', { level: 3, name: 'Hangulat novemberben' }),
      ).toBeInTheDocument()
      expect(within(stats).getByText('15 bejegyzésnél jelöltél hangulatot.')).toBeInTheDocument()
      expect(
        within(stats).getByRole('img', {
          name: 'Nehéz: 0, Borongós: 3, Rendben: 5, Jó: 4, Nagyszerű: 3',
        }),
      ).toBeInTheDocument()
      expect(stats.querySelectorAll('.mbar')[0]?.querySelector('i')).toBeNull()
      expect(stats.querySelectorAll('.mbar')[1]?.querySelector('i')).not.toBeNull()
      expect(
        within(stats).getByText('Idén a leghosszabb sorozatod 6 nap volt, szeptember elején.'),
      ).toBeInTheDocument()
      expect(
        within(stats).getByRole('link', { name: /Beállítások › Statisztika/ }),
      ).toHaveAttribute('href', '/settings/stats')

      await user.click(screen.getByRole('button', { name: /^Napló: Personal/ }))
      await user.click(await screen.findByRole('radio', { name: /Minden napló/ }))
      await waitFor(() => {
        stats = screen.getByRole('region', { name: 'Novemberben' })
        expect(tile('bejegyzés')).toHaveTextContent(/^25/)
      })
      expect(tile('napon volt bejegyzés')).toHaveTextContent(/^19/)
      expect(tile('szó (leírt és elmondott)')).toHaveTextContent(/^3\s480/)
      expect(within(stats).getByText('20 bejegyzésnél jelöltél hangulatot.')).toBeInTheDocument()
      expect(
        within(stats).getByRole('img', {
          name: 'Nehéz: 2, Borongós: 4, Rendben: 6, Jó: 5, Nagyszerű: 3',
        }),
      ).toBeInTheDocument()
    })

    const fewMoodless = (run: object | null) =>
      monthBody('2026-11', undefined, {
        days: [
          { date: '2026-11-25', entries: 1, mood: null },
          { date: '2026-11-26', entries: 1, mood: null },
        ],
        entries: 2,
        activeDays: 2,
        words: 140,
        moods: [0, 0, 0, 0, 0],
        longestRun: run,
      })

    it('AC-12: a month without moods keeps the numbers, explains the mood card and has no bars and no run line', async () => {
      stubApi({
        ...signedInIn(null, 'hu'),
        ...journalsRoute(),
        [monthUrl('2026-11')]: () => json(fewMoodless({ days: 2, start: '2026-11-25' })),
        [dayUrl('2026-11-26')]: () => pageOf([hello]),
      })
      renderApp('/timeline?view=calendar')
      const stats = await screen.findByRole('region', { name: 'Novemberben' })
      const values = [...stats.querySelectorAll('.cmtile b')].map((value) => value.textContent)
      expect(values).toEqual(['2', '2', '140'])
      expect(
        within(stats).getByText(/^Ebben a hónapban még nem jelöltél hangulatot/),
      ).toBeInTheDocument()
      expect(within(stats).queryByRole('img')).toBeNull()
      expect(stats.querySelector('.mbars')).toBeNull()
      expect(within(stats).queryByText(/leghosszabb sorozatod/)).toBeNull()
    })

    it.each([
      ['hu', '2026-11-10', 'november elején'],
      ['hu', '2026-11-11', 'november közepén'],
      ['hu', '2026-11-20', 'november közepén'],
      ['hu', '2026-11-21', 'november végén'],
      ['en', '2026-11-10', 'in early November'],
      ['en', '2026-11-11', 'in mid November'],
      ['en', '2026-11-20', 'in mid November'],
      ['en', '2026-11-21', 'in late November'],
    ] as const)('AC-12: in %s a run starting %s reads "%s"', async (language, start, when) => {
      await i18n.changeLanguage(language)
      stubApi({
        ...signedInIn(null, language),
        ...journalsRoute(),
        [monthUrl('2026-11')]: () => json(fewMoodless({ days: 3, start })),
        [dayUrl('2026-11-26')]: () => pageOf([hello]),
      })
      renderApp('/timeline?view=calendar')
      const line = await screen.findByText(/^(Idén a leghosszabb|Your longest run)/)
      expect(line).toHaveTextContent(when)
    })
  })

  describe('months', () => {
    const october = monthBody('2026-10', undefined, {
      days: [
        { date: '2026-10-03', entries: 1, mood: 3 },
        { date: '2026-10-17', entries: 1, mood: null },
      ],
      entries: 2,
      activeDays: 2,
      words: 90,
      moods: [0, 0, 1, 0, 0],
    })

    const navRoutes = () => ({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      [monthUrl('2026-11')]: () => json(monthBody()),
      [monthUrl('2026-10')]: () => json(october),
      [monthUrl('2026-09')]: () => json(emptyMonth('2026-09')),
      [dayUrl('2026-11-26')]: () => pageOf([hello]),
      [dayUrl('2026-10-17')]: () => pageOf([timelineItem({ id: 'o17', entryDate: '2026-10-17' })]),
      [dayUrl('2026-09-01')]: () => emptyPage(),
    })

    it('AC-13: on today\'s month › is off and there is no "Ma"; ‹ goes to October with its last entry day picked', async () => {
      stubApi(navRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await screen.findByRole('heading', { name: 'Ma, november 26.' })
      expect(screen.getByRole('button', { name: 'Következő hónap' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
      expect(screen.queryByRole('button', { name: 'Ma' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Előző hónap' }))
      expect(await monthButton('2026. október')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ma' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Következő hónap' })).not.toHaveAttribute(
        'aria-disabled',
      )
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^október 17\./ })).toHaveAttribute(
          'aria-pressed',
          'true',
        )
      })
      expect(
        await screen.findByRole('heading', { name: 'Szombat, október 17.' }),
      ).toBeInTheDocument()
    })

    it('AC-13: a month with no entries picks the 1st, and "Ma" returns to November with 26 picked', async () => {
      stubApi(navRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await screen.findByRole('heading', { name: 'Ma, november 26.' })
      await user.click(screen.getByRole('button', { name: 'Előző hónap' }))
      await monthButton('2026. október')
      await user.click(screen.getByRole('button', { name: 'Előző hónap' }))
      await monthButton('2026. szeptember')
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^szeptember 1\./ })).toHaveAttribute(
          'aria-pressed',
          'true',
        )
      })
      await user.click(screen.getByRole('button', { name: 'Ma' }))
      expect(await monthButton('2026. november')).toBeInTheDocument()
      expect(dayButton(26)).toHaveAttribute('aria-pressed', 'true')
      expect(search()).toBe('?view=calendar')
    })

    it('AC-13: every step replaces the URL entry, so one back leaves the calendar', async () => {
      stubApi(navRoutes())
      const user = userEvent.setup()
      renderApp(['/', '/timeline?view=calendar'])
      await screen.findByRole('heading', { name: 'Ma, november 26.' })
      await user.click(screen.getByRole('button', { name: 'Előző hónap' }))
      await monthButton('2026. október')
      await user.click(screen.getByRole('button', { name: 'Előző hónap' }))
      await monthButton('2026. szeptember')
      await user.click(screen.getByRole('button', { name: 'Ma' }))
      await monthButton('2026. november')
      fireEvent.click(screen.getByTestId('history-back'))
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
    })
  })

  describe('month picker', () => {
    const counts2026 = [9, 6, 11, 8, 13, 7, 4, 5, 14, 12, 15, 0]
    const counts2025 = [1, 0, 3, 0, 0, 0, 2, 0, 0, 0, 0, 5]
    const pickerRoutes = () => ({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      [monthUrl('2026-11')]: () => json(monthBody()),
      [monthUrl('2025-03')]: () => json(emptyMonth('2025-03')),
      [dayUrl('2026-11-26')]: () => pageOf([hello]),
      [dayUrl('2025-03-01')]: () => emptyPage(),
      [yearUrl(2026)]: () => json({ year: 2026, months: counts2026 }),
      [yearUrl(2025)]: () => json({ year: 2025, months: counts2025 }),
    })
    const monthItem = (name: RegExp) =>
      within(screen.getByRole('dialog')).getByRole('button', { name })

    it('AC-14: the picker opens on the year of the month with counts, current and future months marked', async () => {
      stubApi(pickerRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await user.click(await monthButton('2026. november'))
      const dialog = await screen.findByRole('dialog', { name: 'Ugrás hónapra' })
      await within(dialog).findByText('9 bejegyzés')
      expect(monthItem(/^jan\./)).toHaveTextContent('9 bejegyzés')
      expect(monthItem(/^nov\./)).toHaveTextContent('15 bejegyzés')
      expect(monthItem(/^nov\./)).toHaveAttribute('aria-current', 'true')
      expect(monthItem(/^dec\./)).toHaveAttribute('aria-disabled', 'true')
      expect(monthItem(/^dec\./)).not.toHaveTextContent(/\d|nincs/)
      expect(within(dialog).getByRole('button', { name: 'Következő év' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
      expect(screen.getByRole('button', { name: '2026. november' })).toHaveAttribute(
        'aria-haspopup',
        'dialog',
      )
    })

    it('AC-14: Előző év shows 2025, picking márc. goes to 2025. március and closes', async () => {
      stubApi(pickerRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await user.click(await monthButton('2026. november'))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Előző év' }))
      await within(dialog).findByText('2025')
      await waitFor(() => {
        expect(monthItem(/^márc\./)).toHaveTextContent('3 bejegyzés')
      })
      expect(monthItem(/^febr\./)).toHaveTextContent('nincs bejegyzés')
      await user.click(monthItem(/^márc\./))
      const title = await monthButton('2025. március')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(title).toHaveFocus()
    })

    it('AC-14: "Vissza a mai naphoz" returns to November with 26 picked', async () => {
      stubApi(pickerRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar&month=2025-03')
      await user.click(await monthButton('2025. március'))
      await user.click(
        await within(await screen.findByRole('dialog')).findByRole('button', {
          name: 'Vissza a mai naphoz',
        }),
      )
      const title = await monthButton('2026. november')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(title).toHaveFocus()
      await waitFor(() => {
        expect(dayButton(26)).toHaveAttribute('aria-pressed', 'true')
      })
    })

    it('AC-14: Esc and × close the picker and focus goes back to the month title', async () => {
      stubApi(pickerRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      const title = await monthButton('2026. november')
      await user.click(title)
      await screen.findByRole('dialog')
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(title).toHaveFocus()
      await user.click(title)
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Bezárás' }),
      )
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(title).toHaveFocus()
    })

    it('AC-14: on a wide screen the picker is a popover under the title and Esc brings focus back', async () => {
      wideScreen()
      stubApi(pickerRoutes())
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      const title = await monthButton('2026. november')
      await user.click(title)
      await screen.findByRole('dialog', { name: 'Ugrás hónapra' })
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(title).toHaveFocus()
    })

    it('AC-14: when the year counts fail the months still work and the generic error shows', async () => {
      stubApi({ ...pickerRoutes(), [yearUrl(2026)]: () => apiError(500, 'internal_error') })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await user.click(await monthButton('2026. november'))
      const dialog = await screen.findByRole('dialog')
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(i18n.t('error.generic'))
      expect(monthItem(/^márc\./)).not.toHaveAttribute('aria-disabled')
      await user.click(within(dialog).getByRole('button', { name: 'Előző év' }))
      await user.click(monthItem(/^márc\./))
      expect(await monthButton('2025. március')).toBeInTheDocument()
    })
  })

  describe('empty', () => {
    it('AC-15: with no entry at all the grid has no marks, no legend, no stats, and a friendly block replaces the day panel', async () => {
      stubApi({
        ...signedInIn(null, 'hu'),
        ...journalsRoute(),
        [monthUrl('2026-11')]: () => json({ ...emptyMonth('2026-11'), hasEntries: false }),
      })
      renderApp('/timeline?view=calendar')
      expect(await screen.findByText('Itt fognak látszani a napjaid')).toBeInTheDocument()
      expect(
        screen.getByText(/^Minden nap, amikor felveszel vagy írsz valamit, kap egy jelet/),
      ).toBeInTheDocument()
      expect(document.querySelectorAll('.mk > *')).toHaveLength(0)
      expect(document.querySelector('.mleg')).toBeNull()
      expect(screen.queryByRole('region', { name: 'Novemberben' })).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Ma, november 26.' })).toBeNull()
    })

    it('AC-15: a month with no entries in a journal that has some shows the empty-day state and no stats', async () => {
      stubApi({
        ...signedInIn(null, 'hu'),
        ...journalsRoute(),
        [monthUrl('2026-11')]: () => json(emptyMonth('2026-11')),
        [dayUrl('2026-11-26')]: () => emptyPage(),
      })
      renderApp('/timeline?view=calendar')
      expect(await screen.findByText('Ezen a napon nincs bejegyzés')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Írás erre a napra' })).toBeInTheDocument()
      expect(document.querySelectorAll('.mk > *')).toHaveLength(0)
      expect(document.querySelector('.mleg')).toBeNull()
      expect(screen.queryByRole('region', { name: 'Novemberben' })).toBeNull()
    })
  })

  describe('loading', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      vi.setSystemTime(new Date('2026-11-26T20:14:00Z'))
    })

    const after =
      (ms: number, answer: () => Response): Handler =>
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => {
            resolve(answer())
          }, ms)
        })

    it('AC-16: an answer after 150 ms never shows a bar', async () => {
      stubApi({
        ...calendarRoutes('hu', null),
        [monthUrl('2026-11')]: after(150, () => json(monthBody())),
      })
      renderApp('/timeline?view=calendar')
      for (let elapsed = 0; elapsed < 150; elapsed += 50) {
        await tick(50)
        expect(busyRegion()).toBeNull()
        expect(document.querySelector('.skdot')).toBeNull()
      }
      await tick(100)
      expect(dayButton(5).querySelector('svg.fc')).not.toBeNull()
      expect(busyRegion()).toBeNull()
    })

    it('AC-16: held for a second, the grid shows at once and the bars come from 200 ms with one hidden Betöltés…', async () => {
      stubApi({
        ...calendarRoutes('hu', null),
        [monthUrl('2026-11')]: after(1000, () => json(monthBody())),
      })
      renderApp('/timeline?view=calendar')
      await tick(50)
      expect(screen.getByRole('group', { name: '2026. november' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '2026. november' })).toBeInTheDocument()
      expect(dayButton(26)).toHaveClass('tdy')
      expect(dayButton(26)).toHaveAttribute('aria-pressed', 'true')
      expect(busyRegion()).toBeNull()
      await tick(160)
      expect(document.querySelectorAll('.skdot').length).toBeGreaterThan(20)
      expect(document.querySelectorAll('.cmtile .skb')).toHaveLength(6)
      expect(document.querySelectorAll('.dayp .card')).toHaveLength(2)
      expect(screen.getAllByText('Betöltés…')).toHaveLength(1)
      for (const bar of document.querySelectorAll('.skb')) {
        expect(bar).toHaveAttribute('aria-hidden', 'true')
      }
      await tick(900)
      expect(busyRegion()).toBeNull()
      expect(document.querySelector('.skdot')).toBeNull()
      expect(screen.getByRole('region', { name: 'Novemberben' })).toBeInTheDocument()
      expect(screen.queryByText('Betöltés…')).toBeNull()
    })
  })

  describe('error', () => {
    it('AC-17: a failing month shows the switch, the pill and the alert, and Újra brings the calendar back', async () => {
      let working = false
      stubApi({
        ...calendarRoutes('hu', null),
        [monthUrl('2026-11')]: () =>
          working ? json(monthBody()) : apiError(500, 'internal_error'),
      })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'A naptárat most nem sikerült betölteni. Ellenőrizd a kapcsolatot, és próbáld újra.',
      )
      expect(screen.getByRole('navigation', { name: 'Nézet' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Napló: Minden napló/ })).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: '2026. november' })).toBeNull()
      working = true
      await user.click(screen.getByRole('button', { name: 'Újra' }))
      expect(await screen.findByRole('group', { name: '2026. november' })).toBeInTheDocument()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('AC-17: a month refetch that fails while the month is on screen keeps the calendar', async () => {
      let failing = false
      const client = createQueryClient()
      stubApi({
        ...calendarRoutes('hu', null),
        [monthUrl('2026-11')]: () =>
          failing ? apiError(500, 'internal_error') : json(monthBody()),
      })
      renderApp('/timeline?view=calendar', client)
      expect(await screen.findByRole('group', { name: '2026. november' })).toBeInTheDocument()
      failing = true
      await act(async () => {
        await client.refetchQueries({ queryKey: ['timeline', 'calendar'] })
      })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('group', { name: '2026. november' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Novemberben' })).toBeInTheDocument()
    })

    it('AC-17: a failing day request shows the generic error in the panel and keeps the grid and stats', async () => {
      stubApi({
        ...calendarRoutes('hu', null),
        [dayUrl('2026-11-26')]: () => apiError(500, 'internal_error'),
      })
      renderApp('/timeline?view=calendar')
      const heading = await screen.findByRole('heading', { name: 'Ma, november 26.' })
      const panel = heading.closest('section') as HTMLElement
      expect(await within(panel).findByRole('alert')).toHaveTextContent(i18n.t('error.generic'))
      expect(screen.getByRole('group', { name: '2026. november' })).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Novemberben' })).toBeInTheDocument()
    })
  })

  describe('today from the saved time zone', () => {
    const zoneRoutes = (timeZone: string, month: string) => ({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json({ ...me, uiLanguage: 'hu', timeZone }),
      ...journalsRoute(),
      [monthUrl(month)]: () => json({ ...emptyMonth(month), hasEntries: true }),
      [dayUrl('2026-12-01')]: () => emptyPage(),
      [dayUrl('2026-11-30')]: () => emptyPage(),
      [dayUrl('2026-12-31')]: () => emptyPage(),
      [yearUrl(2026)]: () => json({ year: 2026, months: Array(12).fill(0) }),
    })

    it('AC-18: Pacific/Auckland at 2026-11-30 11:30Z opens December with 1 picked, 2 to 31 off and › off', async () => {
      vi.setSystemTime(new Date('2026-11-30T11:30:00Z'))
      stubApi(zoneRoutes('Pacific/Auckland', '2026-12'))
      renderApp('/timeline?view=calendar')
      expect(await monthButton('2026. december')).toBeInTheDocument()
      expect(await screen.findByRole('heading', { name: 'Ma, december 1.' })).toBeInTheDocument()
      const group = screen.getByRole('group', { name: '2026. december' })
      const buttons = [...group.querySelectorAll('button')]
      expect(buttons[0]).toHaveAttribute('aria-pressed', 'true')
      expect(buttons[0]).not.toHaveAttribute('aria-disabled')
      for (const off of buttons.slice(1)) expect(off).toHaveAttribute('aria-disabled', 'true')
      expect(screen.getByRole('button', { name: 'Következő hónap' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
    })

    it('AC-18: Europe/Budapest at the same moment opens November with 30 as today', async () => {
      vi.setSystemTime(new Date('2026-11-30T11:30:00Z'))
      stubApi(zoneRoutes('Europe/Budapest', '2026-11'))
      renderApp('/timeline?view=calendar')
      expect(await monthButton('2026. november')).toBeInTheDocument()
      expect(await screen.findByRole('heading', { name: 'Ma, november 30.' })).toBeInTheDocument()
      expect(dayButton(30)).toHaveAttribute('aria-pressed', 'true')
    })

    it('AC-18: America/Los_Angeles at 2027-01-01T05:00Z opens December 2026 and the picker has no next year', async () => {
      vi.setSystemTime(new Date('2027-01-01T05:00:00Z'))
      stubApi(zoneRoutes('America/Los_Angeles', '2026-12'))
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await user.click(await monthButton('2026. december'))
      expect(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Következő év' }),
      ).toHaveAttribute('aria-disabled', 'true')
    })
  })

  describe('English', () => {
    it('AC-19: the calendar, day panel and stats read in English', async () => {
      await i18n.changeLanguage('en')
      stubApi({
        ...calendarRoutes('en', null),
        [dayUrl('2026-11-23')]: () =>
          pageOf([
            timelineItem({ id: 'e1', entryDate: '2026-11-23', excerpt: 'Morning thoughts' }),
            timelineItem({
              id: 'e2',
              entryDate: '2026-11-23',
              journalId: 'j2',
              excerpt: 'A dream',
            }),
          ]),
      })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      expect(await screen.findByRole('heading', { level: 1, name: 'Timeline' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'List' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Calendar' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Journal: All journals/ })).toBeInTheDocument()
      const group = await screen.findByRole('group', { name: 'November 2026' })
      expect([...group.querySelectorAll('.dow')].map((head) => head.textContent)).toEqual([
        'Mon',
        'Tue',
        'Wed',
        'Thu',
        'Fri',
        'Sat',
        'Sun',
      ])
      await user.click(enDayButton(23))
      expect(
        await screen.findByRole('heading', { name: 'Monday, November 23' }),
      ).toBeInTheDocument()
      expect(screen.getAllByText('2 entries').length).toBeGreaterThan(0)
      const stats = await screen.findByRole('region', { name: 'In November' })
      expect(within(stats).getByText('25')).toBeInTheDocument()
      expect(within(stats).getByText('entries')).toBeInTheDocument()
      expect(within(stats).getByText('19')).toBeInTheDocument()
      expect(within(stats).getByText('days with an entry')).toBeInTheDocument()
      expect(within(stats).getByText('3,480')).toBeInTheDocument()
      expect(within(stats).getByText('words (written and spoken)')).toBeInTheDocument()
      expect(
        within(stats).getByRole('heading', { level: 3, name: 'Mood in November' }),
      ).toBeInTheDocument()
      expect(within(stats).getByText('20 entries have a mood.')).toBeInTheDocument()
      expect(
        within(stats).getByRole('img', { name: 'Rough: 2, Low: 4, Okay: 6, Good: 5, Great: 3' }),
      ).toBeInTheDocument()
      expect(
        within(stats).getByText('Your longest run this year was 6 days, in early September.'),
      ).toBeInTheDocument()
      expect(
        within(stats).getByRole('link', {
          name: 'All your numbers since your first entry: Settings › Stats',
        }),
      ).toBeInTheDocument()
    })
  })

  describe('live refresh', () => {
    it('AC-20: a recording.updated event fetches the month again and the new words show', async () => {
      let words = 2160
      stubApi({
        ...calendarRoutes(),
        [monthUrl('2026-11', 'j1')]: () => json({ ...monthBody('2026-11', 'j1'), words }),
      })
      renderApp('/timeline?view=calendar')
      const stats = await screen.findByRole('region', { name: 'Novemberben' })
      expect(stats).toHaveTextContent(/2\s160/)
      words = 2260
      await waitFor(() => {
        expect(FakeEventSource.instances.length).toBeGreaterThan(0)
      })
      act(() => {
        FakeEventSource.instances
          .at(-1)
          ?.emit('recording.updated', { entryId: 'e26', recordingId: 'r1', status: 'done' })
      })
      await waitFor(() => {
        expect(screen.getByRole('region', { name: 'Novemberben' })).toHaveTextContent(/2\s260/)
      })
    })

    it('AC-20: a journal change in the pill fetches the month, and the picker the year, for the new scope', async () => {
      const calls = stubApi({
        ...calendarRoutes(),
        [monthUrl('2026-11')]: () => json(monthBody()),
        [dayUrl('2026-11-26')]: () => pageOf([hello]),
        [yearUrl(2026)]: () => json({ year: 2026, months: Array(12).fill(1) }),
        [settingsPatch]: () => json({ ...me, uiLanguage: 'hu', currentJournalId: null }),
      })
      const user = userEvent.setup()
      renderApp('/timeline?view=calendar')
      await screen.findByRole('region', { name: 'Novemberben' })
      await user.click(screen.getByRole('button', { name: /^Napló: Personal/ }))
      await user.click(await screen.findByRole('radio', { name: /Minden napló/ }))
      await waitFor(() => {
        expect(calls.some((call) => call.key === monthUrl('2026-11'))).toBe(true)
      })
      await user.click(await monthButton('2026. november'))
      await waitFor(() => {
        expect(calls.some((call) => call.key === yearUrl(2026))).toBe(true)
      })
      expect(calls.some((call) => call.key === yearUrl(2026, 'j1'))).toBe(false)
    })
  })
})
