import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chipDay, rangeLabel } from './dates.ts'
import { readFilters, resolveFilters, writeFilters } from './filters.ts'
import './i18n/index.ts'
import {
  emptyPage,
  journalsRoute,
  oneJournal,
  pageOf,
  signedInIn,
  timelineItem,
} from './test-journals.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const list = 'GET /api/v1/entries?limit=30'
const week = 'from=2026-11-23&to=2026-11-29'

const search = () => screen.getByTestId('location').getAttribute('data-search')

const openSheet = async (user: ReturnType<typeof userEvent.setup>, hu = false) => {
  await user.click(await screen.findByRole('button', { name: hu ? /^Szűrés/ : /^Filter/ }))
  return screen.findByRole('dialog', { name: hu ? 'Szűrés' : 'Filter' })
}

describe('017-filters: unit', () => {
  it('AC-14: dates read "nov. 1. – nov. 15." and "Nov 1 – Nov 15", with the year when it is not the current one, and open sides', () => {
    const today = '2026-11-26'
    expect(rangeLabel({ from: '2026-11-01', to: '2026-11-15' }, today, 'hu')).toBe(
      'nov. 1. – nov. 15.',
    )
    expect(rangeLabel({ from: '2026-11-01', to: '2026-11-15' }, today, 'en')).toBe('Nov 1 – Nov 15')
    expect(rangeLabel({ from: '2026-11-01' }, today, 'hu')).toBe('nov. 1. –')
    expect(rangeLabel({ to: '2026-11-15' }, today, 'en')).toBe('– Nov 15')
    expect(chipDay('2025-03-04', today, 'en')).toBe('Mar 4, 2025')
    expect(chipDay('2025-03-04', today, 'hu')).toBe('2025. márc. 4.')
  })

  it('AC-18: the URL and the filters round trip, and unknown or broken values are dropped', () => {
    const filters = {
      from: '2026-11-01',
      to: '2026-11-15',
      mood: [4, 5] as (4 | 5)[],
      favourite: true,
      audio: true,
    }
    const params = writeFilters(filters)
    expect(params.toString()).toBe('from=2026-11-01&to=2026-11-15&mood=4%2C5&fav=1&audio=1')
    expect(readFilters(params)).toEqual(filters)
    expect(readFilters(writeFilters({ when: 'week', audio: true }))).toEqual({
      when: 'week',
      audio: true,
    })
    expect(
      readFilters(
        new URLSearchParams('when=decade&from=nope&to=2026-13-40&mood=0,9,x&fav=yes&audio=2'),
      ),
    ).toEqual({})
    expect(readFilters(new URLSearchParams('from=2026-02-31&to=2026-02-30'))).toEqual({})
    expect(readFilters(new URLSearchParams('from=2026-11-20&to=2026-11-10'))).toEqual({
      from: '2026-11-10',
      to: '2026-11-20',
    })
    expect(writeFilters({ audio: true }, new URLSearchParams('keep=1&when=week')).toString()).toBe(
      'keep=1&audio=1',
    )
  })

  it('AC-18: a preset is counted again from today, so "this week" saved last week shows this week', () => {
    const url = { when: 'week' as const }
    expect(resolveFilters(url, 'Europe/Budapest', new Date('2026-11-18T10:00:00Z'))).toEqual({
      from: '2026-11-16',
      to: '2026-11-22',
    })
    expect(resolveFilters(url, 'Europe/Budapest', new Date('2026-11-26T10:00:00Z'))).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
    })
  })
})

describe('017-filters: the filter sheet and the list', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const base = (current: string | null = null, language: 'en' | 'hu' = 'en') => ({
    ...signedInIn(current, language),
    ...journalsRoute(),
  })

  it('AC-10: the sheet has the date presets and fields, five moods and three switches, with only Any time selected', async () => {
    stubApi({ ...base(), [list]: () => emptyPage() })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user)
    const presets = within(sheet).getByRole('radiogroup', { name: 'Date' })
    expect(
      within(presets)
        .getAllByRole('radio')
        .map((radio) => [radio.textContent, radio.getAttribute('aria-checked')]),
    ).toEqual([
      ['Any time', 'true'],
      ['This week', 'false'],
      ['This month', 'false'],
      ['This year', 'false'],
    ])
    expect(within(sheet).getByText('By the day the entry is about.')).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'From: not set' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'To: not set' })).toBeInTheDocument()
    const moods = within(sheet).getAllByRole('checkbox')
    expect(moods.map((box) => box.getAttribute('aria-checked'))).toEqual(Array(5).fill('false'))
    const switches = within(sheet).getAllByRole('switch')
    expect(switches.map((toggle) => toggle.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
    ])
    expect(within(sheet).getByRole('switch', { name: 'Only with photos' })).toBeInTheDocument()
    expect(within(sheet).getByRole('switch', { name: 'Favourites only' })).toBeInTheDocument()
    expect(within(sheet).getByRole('switch', { name: 'Only with a recording' })).toBeInTheDocument()
  })

  it('AC-10: on a wide screen the same sheet is a popover under the button', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    stubApi({ ...base(), [list]: () => emptyPage() })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user)
    expect(sheet).toHaveClass('pop')
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('AC-11: a preset fills the dates, picking a date makes an own range, a "from" after "to" swaps them, Any time empties both', async () => {
    await i18n.changeLanguage('hu')
    stubApi({ ...base(null, 'hu'), [list]: () => emptyPage() })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user, true)
    const radio = (name: string) => within(sheet).getByRole('radio', { name })
    await user.click(radio('Ez a hét'))
    expect(radio('Ez a hét')).toHaveAttribute('aria-checked', 'true')
    expect(within(sheet).getByRole('button', { name: 'Ettől: 2026. 11. 23.' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Eddig: 2026. 11. 29.' })).toBeInTheDocument()

    await user.click(within(sheet).getByRole('button', { name: 'Ettől: 2026. 11. 23.' }))
    const days = await screen.findByRole('dialog', { name: 'Melyik napról szól?' })
    await user.click(within(days).getByRole('button', { name: '20' }))
    await user.click(within(days).getByRole('button', { name: 'Kész' }))
    expect(radio('Ez a hét')).toHaveAttribute('aria-checked', 'false')
    expect(radio('Bármikor')).toHaveAttribute('aria-checked', 'false')
    expect(within(sheet).getByRole('button', { name: 'Ettől: 2026. 11. 20.' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Eddig: 2026. 11. 29.' })).toBeInTheDocument()

    await user.click(radio('Ez a hét'))
    await user.click(within(sheet).getByRole('button', { name: 'Eddig: 2026. 11. 29.' }))
    const dialog = await screen.findByRole('dialog', { name: 'Melyik napról szól?' })
    await user.click(within(dialog).getByRole('button', { name: '18' }))
    await user.click(within(dialog).getByRole('button', { name: 'Kész' }))
    expect(within(sheet).getByRole('button', { name: 'Ettől: 2026. 11. 18.' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Eddig: 2026. 11. 23.' })).toBeInTheDocument()

    await user.click(radio('Bármikor'))
    expect(radio('Bármikor')).toHaveAttribute('aria-checked', 'true')
    expect(within(sheet).getByRole('button', { name: 'Ettől: nincs megadva' })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Eddig: nincs megadva' })).toBeInTheDocument()
  })

  it('AC-12: the button shows the count a moment after the last change, pressing it closes the sheet, sets the URL and loads the list', async () => {
    const calls = stubApi({
      ...base(),
      [list]: () => pageOf([timelineItem({ excerpt: 'Everything' })]),
      [`${list}&${week}&audio=1`]: () =>
        pageOf([timelineItem({ id: 'w', excerpt: 'Only this week' })], 4),
      [`GET /api/v1/entries?limit=1&${week}&audio=1`]: () => emptyPage(4),
    })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user)
    await user.click(within(sheet).getByRole('radio', { name: 'This week' }))
    await user.click(within(sheet).getByRole('switch', { name: 'Only with a recording' }))
    const apply = await within(sheet).findByRole('button', { name: 'Show 4 entries' })
    expect(calls.filter((call) => call.key.includes('limit=1&from'))).toHaveLength(1)
    await user.click(apply)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(search()).toBe('?when=week&audio=1')
    expect(await screen.findByText('Only this week')).toBeInTheDocument()
    expect(screen.queryByText('Everything')).toBeNull()
  })

  it('AC-12: the close button and Escape drop the unapplied changes', async () => {
    const calls = stubApi({ ...base(), [list]: () => emptyPage() })
    const user = userEvent.setup()
    renderApp('/timeline')
    let sheet = await openSheet(user)
    await user.click(within(sheet).getByRole('switch', { name: 'Favourites only' }))
    await user.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(search()).toBe('')
    sheet = await openSheet(user)
    expect(within(sheet).getByRole('switch', { name: 'Favourites only' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    await user.click(within(sheet).getByRole('radio', { name: 'This year' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(search()).toBe('')
    expect(calls.filter((call) => call.key === list)).toHaveLength(1)
  })

  it('AC-12: a failed count request keeps the last number and applying still works', async () => {
    const calls = stubApi({
      ...base(),
      [list]: () => emptyPage(),
      [`GET /api/v1/entries?limit=1&favourite=1`]: () => emptyPage(7),
    })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user)
    await user.click(within(sheet).getByRole('switch', { name: 'Favourites only' }))
    await within(sheet).findByRole('button', { name: 'Show 7 entries' })
    await user.click(within(sheet).getByRole('switch', { name: 'Only with a recording' }))
    await waitFor(() => {
      expect(calls.some((call) => call.key.includes('limit=1&favourite=1&audio=1'))).toBe(true)
    })
    const apply = within(sheet).getByRole('button', { name: 'Show 7 entries' })
    await user.click(apply)
    expect(search()).toBe('?fav=1&audio=1')
  })

  it('AC-13: the moods are a group named Mood of checkboxes named by their word, Space toggles, two can be checked', async () => {
    stubApi({ ...base(), [list]: () => emptyPage() })
    const user = userEvent.setup()
    renderApp('/timeline')
    const sheet = await openSheet(user)
    const group = within(sheet).getByRole('group', { name: 'Mood' })
    expect(
      within(group)
        .getAllByRole('checkbox')
        .map((box) => box.textContent),
    ).toEqual(['Rough', 'Low', 'Okay', 'Good', 'Great'])
    const good = within(group).getByRole('checkbox', { name: 'Good' })
    const great = within(group).getByRole('checkbox', { name: 'Great' })
    good.focus()
    await user.keyboard(' ')
    expect(good).toBeChecked()
    great.focus()
    await user.keyboard(' ')
    expect(good).toBeChecked()
    expect(great).toBeChecked()
    great.focus()
    await user.keyboard(' ')
    expect(great).not.toBeChecked()
  })

  it('AC-14: chips, the badge and the status line follow the active filters', async () => {
    stubApi({
      ...base(),
      [`${list}&${week}&audio=1`]: () =>
        pageOf([timelineItem({ id: 'a' }), timelineItem({ id: 'b', excerpt: 'Second' })], 4),
    })
    renderApp('/timeline?when=week&audio=1')
    const chips = await screen.findByRole('group', { name: 'Active filters' })
    expect(within(chips).getByText('This week')).toBeInTheDocument()
    expect(within(chips).getByText('With a recording')).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: 'Clear all' })).toBeInTheDocument()
    const button = screen.getByRole('button', { name: /^Filter/ })
    expect(button).toHaveAccessibleName('Filter, active filters: 2')
    expect(within(button).getByText('2')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getAllByRole('status').map((status) => status.textContent)).toContain(
        '4 entries',
      )
    })
  })

  it('AC-14: mood chips keep the words, an own range shows its dates', async () => {
    stubApi({
      ...base(),
      [`${list}&mood=4,5`]: () => pageOf([timelineItem()], 1),
      [`${list}&from=2026-11-01&to=2026-11-15`]: () => pageOf([timelineItem()], 1),
    })
    const { unmount } = renderApp('/timeline?mood=4,5')
    expect(await screen.findByText('Mood: Good, Great')).toBeInTheDocument()
    unmount()
    renderApp('/timeline?from=2026-11-01&to=2026-11-15')
    expect(await screen.findByText('Nov 1 – Nov 15')).toBeInTheDocument()
  })

  it('AC-15: × removes only that filter and the list widens, Clear all removes everything', async () => {
    const calls = stubApi({
      ...base(),
      [`${list}&${week}&audio=1`]: () => pageOf([timelineItem({ excerpt: 'Narrow' })], 1),
      [`${list}&audio=1`]: () => pageOf([timelineItem({ excerpt: 'Wider' })], 2),
      [list]: () => pageOf([timelineItem({ excerpt: 'Everything' })]),
    })
    const user = userEvent.setup()
    renderApp('/timeline?when=week&audio=1')
    await screen.findByText('Narrow')
    await user.click(screen.getByRole('button', { name: 'Remove filter: This week' }))
    expect(await screen.findByText('Wider')).toBeInTheDocument()
    expect(search()).toBe('?audio=1')
    expect(screen.queryByText('This week')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(await screen.findByText('Everything')).toBeInTheDocument()
    expect(search()).toBe('')
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull()
    expect(screen.getAllByRole('status').map((status) => status.textContent)).not.toContain(
      '2 entries',
    )
    expect(calls.length).toBeGreaterThan(0)
  })

  it('AC-16: no match says so and Clear filters shows the full timeline', async () => {
    stubApi({
      ...base(),
      [`${list}&mood=1`]: () => emptyPage(0),
      [list]: () => pageOf([timelineItem({ excerpt: 'Back again' })]),
    })
    const user = userEvent.setup()
    renderApp('/timeline?mood=1')
    expect(await screen.findByRole('heading', { name: 'No such entries' })).toBeInTheDocument()
    expect(
      screen.getByText('No entry matches these filters. Try fewer filters.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText('Back again')).toBeInTheDocument()
    expect(search()).toBe('')
  })

  it('AC-16: favourites only and no favourites says so with its own text', async () => {
    stubApi({ ...base(), [`${list}&favourite=1`]: () => emptyPage(0) })
    renderApp('/timeline?fav=1')
    expect(await screen.findByRole('heading', { name: 'No favourites yet' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Use the star at the top of an entry to mark what you want to find quickly later.',
      ),
    ).toBeInTheDocument()
  })

  it('AC-17: the next page of a filtered list keeps the filters and loads on scroll', async () => {
    const pages = stubApi({
      ...base(),
      [`${list}&favourite=1`]: () =>
        pageOf([timelineItem({ id: 'a', excerpt: 'Page one' })], 40, 'cursor-1'),
      [`${list}&favourite=1&before=cursor-1`]: () =>
        pageOf([timelineItem({ id: 'b', excerpt: 'Page two' })], 40),
    })
    renderApp('/timeline?fav=1')
    await screen.findByText('Page one')
    const { FakeIntersectionObserver } = await import('./test-fakes.ts')
    await waitFor(() => {
      expect(FakeIntersectionObserver.instances.length).toBeGreaterThan(0)
    })
    FakeIntersectionObserver.instances.at(-1)?.show()
    expect(await screen.findByText('Page two')).toBeInTheDocument()
    expect(pages.some((call) => call.key.endsWith('favourite=1&before=cursor-1'))).toBe(true)
  })

  it('AC-18: the tab bar links open Timeline without filters', async () => {
    stubApi({
      ...base(),
      [`${list}&fav=1`]: () => emptyPage(0),
      [`${list}&favourite=1`]: () => emptyPage(0),
    })
    renderApp('/timeline?fav=1')
    await screen.findByRole('heading', { name: 'No favourites yet' })
    for (const link of screen.getAllByRole('link', { name: 'Timeline' })) {
      expect(link).toHaveAttribute('href', '/timeline')
    }
  })

  it('AC-19: the journal pill and a mood filter narrow together', async () => {
    const calls = stubApi({
      ...base('j2'),
      [`${list}&journal=j2&mood=4`]: () => pageOf([timelineItem({ journalId: 'j2' })], 1),
    })
    renderApp('/timeline?mood=4')
    await screen.findByText('A walk by the river')
    expect(calls.some((call) => call.key === `${list}&journal=j2&mood=4`)).toBe(true)
  })

  it('AC-10: with one journal the pill is gone and the filter button stays', async () => {
    stubApi({ ...signedInIn(), ...journalsRoute(oneJournal()), [list]: () => emptyPage() })
    renderApp('/timeline')
    expect(await screen.findByRole('button', { name: /^Filter/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Journal:/ })).toBeNull()
  })
})

describe('017-filters: search', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const hit = (overrides: object = {}) => ({
    entryId: 'e1',
    entryDate: '2026-11-26',
    createdAt: '2026-11-26T19:42:00.000Z',
    source: 'transcript',
    snippet: 'the <mark>move</mark> is on',
    journalId: 'j1',
    isFavourite: false,
    photoCount: 0,
    firstPhotoId: null,
    ...overrides,
  })

  it('AC-20: the chip shows under the search box, the request carries the filter and the words, the URL only the filter', async () => {
    const calls = stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'POST /api/v1/search': () => json({ total: 2, results: [hit(), hit({ entryId: 'e2' })] }),
    })
    const user = userEvent.setup()
    renderApp('/search?audio=1')
    const chips = await screen.findByRole('group', { name: 'Active filters' })
    expect(within(chips).getByText('With a recording')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Search'), 'move')
    expect(await screen.findByText('2 results')).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'POST /api/v1/search')?.body).toEqual({
      q: 'move',
      audio: true,
    })
    expect(search()).toBe('?audio=1')
  })

  it('AC-21: when the filters leave nothing the page says how many there are without them, and one button clears filters and the journal', async () => {
    let cleared = false
    const calls = stubApi({
      ...signedInIn('j3'),
      ...journalsRoute(),
      'POST /api/v1/search': () => {
        const body = calls.at(-1)?.body as { audio?: boolean; journalId?: string } | undefined
        if (cleared)
          return json({
            total: 3,
            results: [hit(), hit({ entryId: 'e2' }), hit({ entryId: 'e3' })],
          })
        if (body?.audio || body?.journalId) return json({ total: 0, results: [] })
        return json({ total: 3, results: [hit()] })
      },
      'PATCH /api/v1/me/settings': () => {
        cleared = true
        return json({ ...me, currentJournalId: null })
      },
    })
    const user = userEvent.setup()
    renderApp('/search?audio=1')
    await user.type(await screen.findByLabelText('Search'), 'move')
    expect(
      await screen.findByRole('heading', { name: 'No results with these filters' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Without filters, across all journals, there are 3 results.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Search without filters' }))
    await waitFor(() => {
      expect(screen.getAllByText(/is on/)).toHaveLength(3)
    })
    expect(search()).toBe('')
    expect(calls.find((call) => call.key === 'PATCH /api/v1/me/settings')?.body).toEqual({
      currentJournalId: null,
    })
  })

  it('AC-21: when nothing is found even without filters the plain empty state shows', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'POST /api/v1/search': () => json({ total: 0, results: [] }),
    })
    const user = userEvent.setup()
    renderApp('/search?audio=1')
    await user.type(await screen.findByLabelText('Search'), 'zzz')
    expect(await screen.findByRole('heading', { name: 'No results' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search without filters' })).toBeNull()
  })
})
