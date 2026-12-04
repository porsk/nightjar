import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { entryBody, recording } from './test-browser.ts'
import { journalsRoute, oneJournal, pageOf, signedInIn, timelineItem } from './test-journals.ts'
import { apiError, json, renderApp, stubApi } from './test-utils.tsx'

const entryRoutes = (isFavourite = false) => ({
  'GET /api/v1/entries/e1': () => json({ ...entryBody, isFavourite }),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
})

const star = () => screen.findByRole('button', { name: 'Favourite' })

describe('016-favourites: the star', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-4: the entry page has an outline star named Favourite that stars and unstars at once', async () => {
    const calls = stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      ...entryRoutes(false),
      'PATCH /api/v1/entries/e1': () => json({ ...entryBody, isFavourite: true }),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')
    const button = await star()
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toHaveClass('icbtn', 'star')
    expect(button.querySelector('path')).not.toHaveAttribute('fill')
    await user.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button.querySelector('path')).toHaveAttribute('fill', 'currentColor')
    await waitFor(() => {
      expect(calls.find((call) => call.key === 'PATCH /api/v1/entries/e1')?.body).toEqual({
        isFavourite: true,
      })
    })
  })

  it('AC-4: the star is the first button of the top bar, before edit and delete', async () => {
    stubApi({ ...signedInIn(), ...journalsRoute(oneJournal()), ...entryRoutes(true) })
    renderApp('/entries/e1')
    const button = await star()
    expect(button).toHaveAttribute('aria-pressed', 'true')
    const bar = button.closest('.topbar') as HTMLElement
    const names = within(bar)
      .getAllByRole('button')
      .map((candidate) => candidate.getAttribute('aria-label'))
    expect(names[0]).toBe('Favourite')
    expect(within(bar).getByRole('link', { name: 'Edit' }).compareDocumentPosition(button)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    )
  })

  it('AC-4: tapping a starred entry unstars it', async () => {
    const calls = stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      ...entryRoutes(true),
      'PATCH /api/v1/entries/e1': () => json({ ...entryBody, isFavourite: false }),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')
    const button = await star()
    await user.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => {
      expect(calls.find((call) => call.key === 'PATCH /api/v1/entries/e1')?.body).toEqual({
        isFavourite: false,
      })
    })
  })

  it('AC-5: a failed save puts the star back and shows the error line', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      ...entryRoutes(false),
      'PATCH /api/v1/entries/e1': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')
    const button = await star()
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.')
    expect(button).toHaveAttribute('aria-pressed', 'false')
  })

  it('AC-6: only the favourite cards carry the star with its hidden text, and it is not a button', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      'GET /api/v1/entries?limit=30': () =>
        pageOf([
          timelineItem({ id: 'a', excerpt: 'First', isFavourite: true }),
          timelineItem({ id: 'b', excerpt: 'Second' }),
          timelineItem({ id: 'c', excerpt: 'Third', isFavourite: true }),
          timelineItem({ id: 'd', excerpt: 'Fourth' }),
        ]),
    })
    renderApp('/timeline')
    await screen.findByText('First')
    const stars = document.querySelectorAll('.fav')
    expect(stars).toHaveLength(2)
    for (const mark of stars) {
      expect(mark.closest('a')).not.toBeNull()
      expect(within(mark as HTMLElement).getByText('Favourite')).toHaveClass('visually-hidden')
      expect(mark.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
      expect(mark.closest('button')).toBeNull()
    }
    for (const text of ['Second', 'Fourth']) {
      expect(screen.getByText(text).closest('a')?.querySelector('.fav')).toBeNull()
    }
    expect(screen.queryByRole('button', { name: 'Favourite' })).toBeNull()
  })

  it('AC-6: Ma cards and search hits show the star the same way', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
    stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      'GET /api/v1/entries?date=2026-11-26': () =>
        pageOf([timelineItem({ id: 'a', excerpt: 'Today starred', isFavourite: true })]),
    })
    renderApp('/')
    const card = (await screen.findByText('Today starred')).closest('a') as HTMLElement
    expect(within(card).getByText('Favourite')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('AC-6: a search hit shows the star only for a favourite', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(oneJournal()),
      'POST /api/v1/search': () =>
        json({
          total: 2,
          results: [
            {
              entryId: 'a',
              entryDate: '2026-11-26',
              createdAt: '2026-11-26T19:42:00.000Z',
              source: 'text',
              snippet: 'a <mark>match</mark> one',
              journalId: 'j1',
              isFavourite: true,
              photoCount: 0,
              firstPhotoId: null,
            },
            {
              entryId: 'b',
              entryDate: '2026-11-26',
              createdAt: '2026-11-26T19:43:00.000Z',
              source: 'text',
              snippet: 'a <mark>match</mark> two',
              journalId: 'j1',
              isFavourite: false,
              photoCount: 0,
              firstPhotoId: null,
            },
          ],
        }),
    })
    const user = userEvent.setup()
    renderApp('/search')
    await user.type(await screen.findByLabelText('Search'), 'match')
    await waitFor(() => {
      expect(document.querySelectorAll('a.hit')).toHaveLength(2)
    })
    const hits = [...document.querySelectorAll('a.hit')]
    expect(hits[0]?.querySelector('.fav')).not.toBeNull()
    expect(hits[1]?.querySelector('.fav')).toBeNull()
  })
})

const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8')

const tokenIn = (block: RegExp, name: string) => {
  const match = block.exec(css)?.[0] ?? ''
  const value = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(match)?.[1]
  if (!value) throw new Error(`no ${name} in ${String(block)}`)
  return value
}

const luminance = (hex: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

const contrast = (first: string, second: string) => {
  const [high = 0, low = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

describe('016-favourites: colour', () => {
  for (const [theme, block] of [
    ['dark', /:root \{[^}]*\}/],
    ['light', /:root\[data-theme='light'\] \{[^}]*\}/],
  ] as const) {
    it(`AC-8: the star colour has at least 3:1 against the card surface in the ${theme} theme`, () => {
      const ratio = contrast(tokenIn(block, '--accent-text'), tokenIn(block, '--surface'))
      expect(ratio).toBeGreaterThanOrEqual(3)
    })
  }
})
