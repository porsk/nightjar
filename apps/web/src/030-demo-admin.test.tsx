import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

const adminRoute = 'GET /api/v1/admin/demo'
const guestsRoute = 'GET /api/v1/admin/demo/guests'

const days = Array.from({ length: 90 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 8, 11 + index, 12))
  return { day: date.toISOString().slice(0, 10), guests: index === 40 ? 100 : 5 }
})

const demoData = {
  today: {
    date: '2026-12-09',
    guests: 12,
    guestCap: 100,
    liveGuests: 37,
    transcribedMs: 18 * 60_000,
    transcribeCapMs: 60 * 60_000,
    blocked: 9,
  },
  allTime: {
    guests: 400,
    hu: 300,
    en: 100,
    recordings: 1160,
    transcribedMs: 760 * 60_000,
    textEntries: 680,
    photos: 160,
  },
  last90: days,
}

const guestRows = () => [
  {
    code: 'guest-7f3a',
    language: 'hu',
    createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 23 * 3_600_000).toISOString(),
    entries: 3,
    recordings: 1,
    recordedMs: 48_000,
    photos: 0,
  },
  {
    code: 'guest-c21d',
    language: 'en',
    createdAt: new Date(Date.now() - 5 * 3_600_000).toISOString(),
    expiresAt: new Date(Date.now() + 19 * 3_600_000).toISOString(),
    entries: 1,
    recordings: 0,
    recordedMs: 0,
    photos: 2,
  },
]

const signedIn = (user: object = me, demo: object | null = { turnstileSiteKey: 'site' }) => ({
  'GET /api/v1/setup': () => json({ needed: false, demo }),
  'GET /api/v1/me': () => json(user),
})

const tabNames = () =>
  within(screen.getByRole('navigation', { name: 'Settings' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

describe('030-demo: admin Demo tab', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-29: the Demo tab sits after Users for an admin on a demo instance', async () => {
    stubApi({ ...signedIn(), [adminRoute]: () => json(demoData) })
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'App language' })
    await screen.findByRole('link', { name: 'Demo' })
    const names = tabNames()
    expect(names.indexOf('Demo')).toBe(names.indexOf('Users') + 1)
  })

  it('AC-29: there is no Demo tab without demo mode', async () => {
    stubApi(signedIn(me, null))
    renderApp('/settings/demo')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(screen.getByTestId('location').textContent).toBe('/settings/general')
    expect(tabNames()).not.toContain('Demo')
  })

  it('AC-29: there is no Demo tab for a normal user', async () => {
    stubApi(signedIn({ ...me, isAdmin: false }))
    renderApp('/settings/demo')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(screen.getByTestId('location').textContent).toBe('/settings/general')
    expect(tabNames()).not.toContain('Demo')
  })

  it('AC-29: shows today with meters, all-time totals with the language split, and the 90-day chart', async () => {
    stubApi({ ...signedIn(), [adminRoute]: () => json(demoData) })
    renderApp('/settings/demo')
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()

    const guestsMeter = screen.getByRole('progressbar', { name: 'new guests' })
    expect(guestsMeter).toHaveAttribute('aria-valuenow', '12')
    expect(guestsMeter).toHaveAttribute('aria-valuetext', '12 of 100')
    expect(screen.getByRole('progressbar', { name: 'minutes transcribed' })).toHaveAttribute(
      'aria-valuenow',
      '30',
    )
    expect(screen.getByText('live guests').parentElement).toHaveTextContent('37')
    expect(screen.getByText('blocked tries').parentElement).toHaveTextContent('9')

    expect(screen.getByRole('img', { name: 'Hungarian 75%, English 25%' })).toBeInTheDocument()
    expect(screen.getByText('recordings').parentElement).toHaveTextContent('1,160')
    expect(screen.getByText('transcribed').parentElement).toHaveTextContent('12 h 40 min')

    expect(screen.getByRole('img', { name: 'New guests per day, 90 days' })).toBeInTheDocument()
    const table = screen.getByRole('table', { name: 'New guests per day, 90 days' })
    expect(within(table).getAllByRole('row')).toHaveLength(91)
    expect(document.querySelectorAll('.bars90 i.full')).toHaveLength(1)
    expect(document.querySelector('.bars90 .capl')).toHaveTextContent('100')
  })

  it('AC-29: shows an error when the numbers fail to load', async () => {
    stubApi({ ...signedIn(), [adminRoute]: () => apiError(500, 'internal') })
    renderApp('/settings/demo')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('AC-30: Guests opens the list, newest first, with counts and no content', async () => {
    stubApi({
      ...signedIn(),
      [adminRoute]: () => json(demoData),
      [guestsRoute]: () => json(guestRows()),
    })
    renderApp('/settings/demo')
    await userEvent.click(await screen.findByRole('button', { name: 'Guests' }))

    expect(await screen.findByText('2 live guests, newest first. Numbers only.')).toBeVisible()
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('guest-7f3a')
    expect(rows[0]).toHaveTextContent('HU')
    expect(rows[0]).toHaveTextContent('12 min ago')
    expect(rows[0]).toHaveTextContent('3 entries · 1 recordings · 0.8 min · 0 photos')
    expect(rows[1]).toHaveTextContent('guest-c21d')
    expect(rows[1]).toHaveTextContent('5 h ago')

    await userEvent.click(screen.getByRole('button', { name: 'Demo' }))
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
  })

  it('AC-30: on a wide screen the guests are a table with a header row', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    stubApi({
      ...signedIn(),
      [adminRoute]: () => json(demoData),
      [guestsRoute]: () => json(guestRows()),
    })
    renderApp('/settings/demo')
    await userEvent.click(await screen.findByRole('button', { name: 'Guests' }))

    const table = await screen.findByRole('table', { name: 'Guests' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0] as HTMLElement).getAllByRole('columnheader')).toHaveLength(8)
    const cells = within(rows[1] as HTMLElement)
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    expect(cells.slice(0, 3)).toEqual(['guest-7f3a', 'HU', '12 min ago'])
    expect(cells.slice(4)).toEqual(['3', '1', '0.8', '0'])
  })

  it('AC-30: an empty list says so', async () => {
    stubApi({ ...signedIn(), [adminRoute]: () => json(demoData), [guestsRoute]: () => json([]) })
    renderApp('/settings/demo')
    await userEvent.click(await screen.findByRole('button', { name: 'Guests' }))
    expect(await screen.findByText('No live guests right now.')).toBeVisible()
  })

  it('AC-29: reads in Hungarian too', async () => {
    await i18n.changeLanguage('hu')
    stubApi({ ...signedIn({ ...me, uiLanguage: 'hu' }), [adminRoute]: () => json(demoData) })
    renderApp('/settings/demo')
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Ma' })).toBeInTheDocument()
    })
    expect(screen.getByRole('img', { name: 'Magyar 75%, angol 25%' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Vendégek' })).toBeInTheDocument()
  })
})
