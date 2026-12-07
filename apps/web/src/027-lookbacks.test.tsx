import type { Me } from '@nightjar/shared'
import type { Lookback } from '@nightjar/shared/lookbacks'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery } from './api.ts'
import { lookbackDate, rangeLabel } from './dates.ts'
import './i18n/index.ts'
import { createQueryClient } from './query-client.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import { journalsRoute, signedInIn, threeJournals } from './test-journals.ts'
import { useToday } from './today.ts'

const emptyDay = () => json({ items: [], nextCursor: null, total: null })

const entry = (overrides: object = {}) => ({
  id: 'e1',
  entryDate: '2026-10-26',
  createdAt: '2026-10-26T07:30:00.000Z',
  excerpt: 'Első nap az új irodában.',
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  journalId: 'j1',
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
  mood: null,
  ...overrides,
})

const lookback = (overrides: Partial<Lookback> = {}): Lookback => ({
  unit: 'month',
  count: 1,
  date: '2026-10-26',
  entry: entry({ photoCount: 2, firstPhotoId: 'p1', mood: 3 }),
  more: 0,
  ...overrides,
})

const lbA = (): Lookback[] => [
  lookback(),
  lookback({
    unit: 'year',
    date: '2025-11-26',
    entry: entry({
      id: 'e2',
      entryDate: '2025-11-26',
      createdAt: '2025-11-26T20:05:00.000Z',
      excerpt: 'Megvettük a vonatjegyeket',
      hasRecordings: true,
      totalDurationMs: 72_000,
      mood: 4,
    }),
  }),
  lookback({
    unit: 'year',
    count: 2,
    date: '2024-11-26',
    entry: entry({
      id: 'e4',
      entryDate: '2024-11-26',
      createdAt: '2024-11-26T18:40:00.000Z',
      excerpt: 'Leesett az első hó.',
      hasRecordings: true,
      totalDurationMs: 45_000,
      mood: 5,
    }),
  }),
]

const lookbacksUrl = (date = '2026-11-26', journal?: string) =>
  `GET /api/v1/lookbacks?date=${date}${journal ? `&journal=${journal}` : ''}`

const lookbacksRoute = (lookbacks: Lookback[], date = '2026-11-26', journal?: string) => ({
  [lookbacksUrl(date, journal)]: () => json({ lookbacks }),
})

const todayRoutes = (journal?: string) => ({
  [`GET /api/v1/entries?date=2026-11-26${journal ? `&journal=${journal}` : ''}`]: emptyDay,
})

const moment = '2026-11-26T20:14:00Z'

describe('027-lookbacks: Ma', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(moment))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-7: one card per distance after the buttons and before the entries of today', async () => {
    stubApi({
      ...signedInIn('j1', 'hu'),
      ...journalsRoute(),
      ...todayRoutes('j1'),
      ...lookbacksRoute(lbA(), '2026-11-26', 'j1'),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'Ezen a napon' })

    const upload = screen.getByRole('link', { name: 'Hangfájl feltöltése' })
    const todayHeading = screen.getByRole('heading', { name: 'Mai bejegyzések' })
    expect(upload.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      region.compareDocumentPosition(todayHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    const cards = within(region).getAllByRole('article')
    expect(cards).toHaveLength(3)
    const [month, year, two] = cards as [HTMLElement, HTMLElement, HTMLElement]
    expect(month).toHaveTextContent('Egy hónapja· 2026. okt. 26., hétfő')
    expect(month).toHaveTextContent('Első nap az új irodában.')
    expect(month).toHaveTextContent(/8:30\s*·\s*Hangulat: Rendben/)
    expect(within(month).getByRole('img', { name: '2 fotó' })).toHaveTextContent('+1')
    expect(year).toHaveTextContent('Egy éve· 2025. nov. 26., szerda')
    expect(year).toHaveTextContent('21:05 · 1:12')
    expect(year).toHaveTextContent('Jó')
    expect(two).toHaveTextContent('Két éve· 2024. nov. 26., kedd')
    expect(two).toHaveTextContent('Nagyszerű')
    expect(region).not.toHaveTextContent('további bejegyzés')
    expect(region).not.toHaveTextContent('Personal')
    expect(region).not.toHaveTextContent('Dreams')
    expect(within(month).getByRole('link', { name: /Egy hónapja/ })).toHaveAttribute(
      'href',
      '/entries/e1',
    )
    expect(within(two).getByRole('link', { name: /Két éve/ })).toHaveAttribute(
      'href',
      '/entries/e4',
    )
  })

  it('AC-7: lookbackDate writes the distance date in both languages', () => {
    expect(lookbackDate('2026-10-26', 'hu')).toBe('2026. okt. 26., hétfő')
    expect(lookbackDate('2026-10-26', 'en')).toBe('Mon, Oct 26, 2026')
  })

  it('AC-7: a photo-only entry and a voice entry without a transcript use the card fallbacks', async () => {
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute({ journals: threeJournals().journals.slice(0, 1), total: 1 }),
      ...todayRoutes(),
      ...lookbacksRoute([
        lookback({ entry: entry({ excerpt: null, photoCount: 3, firstPhotoId: 'p1' }) }),
        lookback({
          unit: 'year',
          date: '2025-11-26',
          entry: entry({ id: 'e2', excerpt: null, hasRecordings: true, totalDurationMs: 5000 }),
        }),
      ]),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'Ezen a napon' })
    expect(region).toHaveTextContent('3 fotó, szöveg nélkül')
    expect(region).toHaveTextContent('Hangfelvétel, szöveg nélkül')
  })

  it('AC-8: with all journals each card names its journal and a day with more links to that day', async () => {
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      ...lookbacksRoute([
        lookback(),
        lookback({
          unit: 'year',
          count: 2,
          date: '2024-11-26',
          entry: entry({
            id: 'e3',
            entryDate: '2024-11-26',
            excerpt: 'Álmomban a nagyapám kertjében',
            journalId: 'j2',
          }),
          more: 1,
        }),
      ]),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'Ezen a napon' })
    const [month, two] = within(region).getAllByRole('article') as [HTMLElement, HTMLElement]
    expect(month).toHaveTextContent('Personal')
    expect(two).toHaveTextContent('Dreams')
    expect(two).not.toHaveTextContent('Hangulat')
    const more = within(two).getByRole('link', { name: '+1 további bejegyzés aznapról' })
    expect(more).toHaveAttribute('href', '/timeline?from=2024-11-26&to=2024-11-26')
    expect(within(month).queryByRole('link', { name: /további/ })).not.toBeInTheDocument()
  })

  it('AC-8: a range of one day shows one date in its chip', () => {
    expect(rangeLabel({ from: '2024-11-26', to: '2024-11-26' }, '2026-11-26', 'hu')).toBe(
      '2024. nov. 26.',
    )
    expect(rangeLabel({ from: '2024-11-26', to: '2024-11-27' }, '2026-11-26', 'en')).toBe(
      'Nov 26, 2024 – Nov 27, 2024',
    )
  })

  it('AC-9: one look-back is one full-width card', async () => {
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      ...lookbacksRoute([lookback()]),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'Ezen a napon' })
    expect(within(region).getAllByRole('article')).toHaveLength(1)
    expect(region.querySelector('.lbrow')).toHaveClass('one')
  })

  it('AC-9: no look-backs means no heading, no section and no placeholder', async () => {
    const calls = stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      ...lookbacksRoute([]),
    })
    renderApp('/')
    await screen.findByText('Ma még nincs bejegyzés.')
    await waitFor(() => {
      expect(calls.map((call) => call.key)).toContain(lookbacksUrl())
    })
    expect(screen.queryByText('Ezen a napon')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Ezen a napon' })).not.toBeInTheDocument()
    expect(document.querySelector('.lbs')).toBeNull()
  })

  it('AC-12: English texts, and 3 years from the third on', async () => {
    await i18n.changeLanguage('en')
    stubApi({
      ...signedInIn(null, 'en'),
      ...journalsRoute(),
      ...todayRoutes(),
      ...lookbacksRoute([
        ...lbA().map((item, index) => (index === 2 ? { ...item, more: 1 } : item)),
        lookback({ unit: 'year', count: 3, date: '2023-11-26', entry: entry({ id: 'e9' }) }),
      ]),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'On this day' })
    expect(region).toHaveTextContent('A month ago· Mon, Oct 26, 2026')
    expect(region).toHaveTextContent('A year ago')
    expect(region).toHaveTextContent('Two years ago')
    expect(region).toHaveTextContent('3 years ago')
    expect(within(region).getByRole('link', { name: '+1 more from that day' })).toBeVisible()
  })

  it('AC-12: Hungarian says "3 éve" from the third year', async () => {
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      ...lookbacksRoute([
        lookback({ unit: 'year', count: 3, date: '2023-11-26', entry: entry({ id: 'e9' }) }),
      ]),
    })
    renderApp('/')
    expect(await screen.findByRole('region', { name: 'Ezen a napon' })).toHaveTextContent('3 éve')
  })

  it('AC-13: the day sent is the day in the saved time zone, not the device one', async () => {
    vi.setSystemTime(new Date('2026-11-26T23:30:00Z'))
    const calls = stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      'GET /api/v1/entries?date=2026-11-27': emptyDay,
      ...lookbacksRoute(
        [
          lookback({
            unit: 'year',
            date: '2025-11-27',
            entry: entry({ id: 'e7', entryDate: '2025-11-27', excerpt: 'Péntek volt' }),
          }),
        ],
        '2026-11-27',
      ),
    })
    renderApp('/')
    const region = await screen.findByRole('region', { name: 'Ezen a napon' })
    expect(region).toHaveTextContent('Egy éve· 2025. nov. 27., csütörtök')
    expect(region).toHaveTextContent('Péntek volt')
    expect(calls.map((call) => call.key)).not.toContain(lookbacksUrl('2026-11-26'))
  })
})

describe('027-lookbacks: loading and error', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(moment))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-10: a held request shows nothing at first, then the heading and two placeholders', async () => {
    let answer: (response: Response) => void = () => undefined
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      [lookbacksUrl()]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    renderApp('/')
    await screen.findByText('Ma még nincs bejegyzés.')
    expect(screen.queryByRole('heading', { name: 'Ezen a napon' })).not.toBeInTheDocument()

    const heading = await screen.findByRole('heading', { name: 'Ezen a napon' }, { timeout: 1500 })
    const busy = heading.closest('[aria-busy="true"]') as HTMLElement
    expect(busy.querySelectorAll('.lb')).toHaveLength(2)
    expect(within(busy).getAllByText('Betöltés…')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Felvétel indítása' })).toBeVisible()

    await act(async () => {
      answer(json({ lookbacks: [] }))
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Ezen a napon' })).not.toBeInTheDocument()
    })
  })

  it('AC-10: a failing request shows one quiet status line, and Újra loads the cards', async () => {
    let failing = true
    stubApi({
      ...signedInIn(null, 'hu'),
      ...journalsRoute(),
      ...todayRoutes(),
      [lookbacksUrl()]: () =>
        failing ? apiError(500, 'internal_error') : json({ lookbacks: lbA() }),
    })
    const user = userEvent.setup()
    renderApp('/')
    const line = await screen.findByText('Az emlékeket most nem sikerült betölteni.')
    expect(line.closest('[role="status"]')).not.toBeNull()
    expect(screen.queryByRole('heading', { name: 'Ezen a napon' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    failing = false
    await user.click(screen.getByRole('button', { name: 'Újra' }))
    expect(await screen.findByRole('region', { name: 'Ezen a napon' })).toBeVisible()
    expect(screen.queryByText('Az emlékeket most nem sikerült betölteni.')).not.toBeInTheDocument()
  })
})

describe('027-lookbacks: switch', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(moment))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const huMe = { ...me, uiLanguage: 'hu' }
  const base = {
    'GET /api/v1/setup': () => json({ needed: false }),
    ...journalsRoute(),
    ...todayRoutes(),
  }

  it('AC-11: "Ma oldal" has the Visszatekintések switch, on, with its hint', async () => {
    stubApi({ ...base, 'GET /api/v1/me': () => json(huMe) })
    renderApp('/settings')
    await screen.findByRole('heading', { name: 'Ma oldal' })
    const toggle = screen.getByRole('switch', { name: 'Visszatekintések' })
    expect(toggle).toBeChecked()
    expect(
      screen.getByText('Régi bejegyzések ugyanerről a napról: egy hónapja, egy éve, két éve…'),
    ).toBeVisible()
  })

  it('AC-11: off sends the patch, Ma then has no section and makes no look-backs request, on brings it back', async () => {
    let lookbacks = true
    const calls = stubApi({
      ...base,
      'GET /api/v1/me': () => json({ ...huMe, lookbacks }),
      'PATCH /api/v1/me/settings': () => {
        lookbacks = !lookbacks
        return json({ ...huMe, lookbacks })
      },
      ...lookbacksRoute(lbA()),
    })
    const user = userEvent.setup()
    renderApp('/settings')
    await user.click(await screen.findByRole('switch', { name: 'Visszatekintések' }))
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Visszatekintések' })).not.toBeChecked()
    })
    expect(calls.find(({ key }) => key.startsWith('PATCH'))?.body).toEqual({ lookbacks: false })

    await user.click(screen.getAllByRole('link', { name: 'Ma' })[0] as HTMLElement)
    await screen.findByText('Ma még nincs bejegyzés.')
    expect(screen.queryByText('Ezen a napon')).not.toBeInTheDocument()
    expect(calls.map((call) => call.key).filter((key) => key.includes('/lookbacks'))).toEqual([])

    await user.click(screen.getAllByRole('link', { name: 'Beállítások' })[0] as HTMLElement)
    await user.click(await screen.findByRole('switch', { name: 'Visszatekintések' }))
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Visszatekintések' })).toBeChecked()
    })
    await user.click(screen.getAllByRole('link', { name: 'Ma' })[0] as HTMLElement)
    expect(await screen.findByRole('region', { name: 'Ezen a napon' })).toBeVisible()
  })

  it('AC-11: a failing save puts the switch back and says so', async () => {
    stubApi({
      ...base,
      'GET /api/v1/me': () => json(huMe),
      'PATCH /api/v1/me/settings': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/settings')
    await user.click(await screen.findByRole('switch', { name: 'Visszatekintések' }))
    expect(await screen.findByText('Nem sikerült menteni a beállítást.')).toBeVisible()
    expect(screen.getByRole('switch', { name: 'Visszatekintések' })).toBeChecked()
  })
})

describe('027-lookbacks: useToday', () => {
  const client = createQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )

  beforeEach(() => {
    vi.useFakeTimers()
    client.setQueryData(meQuery.queryKey, me as Me)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const render = () => {
    let renders = 0
    const hook = renderHook(
      () => {
        renders++
        return useToday()
      },
      { wrapper },
    )
    return { hook, renders: () => renders }
  }

  it('AC-14: the day follows the saved time zone and moves on within a minute of midnight', () => {
    vi.setSystemTime(new Date('2026-11-26T22:58:00Z'))
    const { hook } = render()
    expect(hook.result.current).toBe('2026-11-26')
    act(() => {
      vi.setSystemTime(new Date('2026-11-26T23:00:30Z'))
      vi.advanceTimersByTime(60_000)
    })
    expect(hook.result.current).toBe('2026-11-27')
  })

  it('AC-14: it re-renders only when the day changes', () => {
    vi.setSystemTime(new Date('2026-11-26T10:00:00Z'))
    const { renders } = render()
    const before = renders()
    act(() => {
      vi.advanceTimersByTime(5 * 60_000)
    })
    expect(renders()).toBe(before)
  })

  it('AC-14: a shown tab and a focused window check at once', () => {
    vi.setSystemTime(new Date('2026-11-26T22:00:00Z'))
    const { hook } = render()
    vi.setSystemTime(new Date('2026-11-27T05:00:00Z'))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(hook.result.current).toBe('2026-11-27')

    vi.setSystemTime(new Date('2026-11-28T05:00:00Z'))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(hook.result.current).toBe('2026-11-28')
  })

  it('AC-14: a changed saved time zone changes the day', () => {
    vi.setSystemTime(new Date('2026-11-26T23:30:00Z'))
    const { hook } = render()
    expect(hook.result.current).toBe('2026-11-27')
    act(() => {
      client.setQueryData(meQuery.queryKey, { ...me, timeZone: 'America/New_York' } as Me)
      vi.advanceTimersByTime(10)
    })
    expect(hook.result.current).toBe('2026-11-26')
  })
})
