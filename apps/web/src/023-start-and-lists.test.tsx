import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { createQueryClient } from './query-client.ts'
import { entryBody, recording } from './test-browser.ts'
import { FakeIntersectionObserver } from './test-fakes.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import { journalsRoute, pageOf, timelineItem } from './test-journals.ts'

const signedIn = {
  'GET /api/v1/me': () => json(me),
}

const firstPage = 'GET /api/v1/entries?limit=30'
const secondPage = 'GET /api/v1/entries?limit=30&before=c1'

const listRoutes = () => ({
  [firstPage]: () => pageOf([timelineItem({ id: 'a', excerpt: 'first page' })], null, 'c1'),
  [secondPage]: () =>
    pageOf([timelineItem({ id: 'b', excerpt: 'second page', entryDate: '2026-11-20' })]),
})

/** The route key of every list request the app made. */
const listCalls = (calls: { key: string }[]) =>
  calls.map((call) => call.key).filter((key) => key.startsWith('GET /api/v1/entries?'))

describe('023-performance: lists and start-up', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-14: data under 60 s old needs no request, older data one page-1 request, an edit on this device all pages', async () => {
    const client = createQueryClient()
    const calls = stubApi({ ...signedIn, ...listRoutes() })
    const first = renderApp('/timeline', client)
    await screen.findByText('first page')
    act(() => {
      FakeIntersectionObserver.instances.at(-1)?.show()
    })
    await screen.findByText('second page')
    first.unmount()
    expect(listCalls(calls)).toEqual([firstPage, secondPage])

    // 30 s later: the list opens again and asks for nothing, not even on window focus
    vi.setSystemTime(new Date('2026-11-26T20:00:30Z'))
    const second = renderApp('/timeline', client)
    await screen.findByText('second page')
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await act(async () => {})
    expect(listCalls(calls)).toEqual([firstPage, secondPage])
    second.unmount()

    // two minutes later: one request for the first page, the deeper page stays
    vi.setSystemTime(new Date('2026-11-26T20:02:30Z'))
    const third = renderApp('/timeline', client)
    await act(async () => {})
    await waitFor(() => {
      expect(listCalls(calls)).toEqual([firstPage, secondPage, firstPage])
    })
    expect(screen.getByText('second page')).toBeInTheDocument()
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await act(async () => {})
    expect(listCalls(calls)).toHaveLength(3)

    // a change made on this device refetches every loaded page
    await act(() => client.invalidateQueries({ queryKey: ['timeline'] }))
    expect(listCalls(calls).slice(3)).toEqual([firstPage, secondPage])
    third.unmount()

    // invalidated while the list was away: the next mount refetches all of it
    await client.invalidateQueries({ queryKey: ['timeline'] })
    renderApp('/timeline', client)
    await waitFor(() => {
      expect(listCalls(calls).slice(5)).toEqual([firstPage, secondPage])
    })
  })

  it('AC-16: with a session start-up asks /me and never /setup', async () => {
    const calls = stubApi({
      ...signedIn,
      'GET /api/v1/entries?date=2026-11-26': () => pageOf([]),
    })
    renderApp('/')
    await screen.findByRole('heading', { name: /What's on your mind/ })
    expect(calls[0]?.key).toBe('GET /api/v1/me')
    expect(calls.map((call) => call.key)).not.toContain('GET /api/v1/setup')
  })

  it('AC-16: without a session /me answers 401, then /setup is asked once and the login page shows', async () => {
    const calls = stubApi({
      'GET /api/v1/me': () => apiError(401, 'unauthorized'),
      'GET /api/v1/setup': () => json({ needed: false }),
    })
    renderApp('/timeline')
    expect(await screen.findByRole('heading', { name: 'Welcome back.' })).toBeInTheDocument()
    expect(calls.map((call) => call.key)).toEqual(['GET /api/v1/me', 'GET /api/v1/setup'])
  })

  it('AC-16: without a session and without an account the setup wizard shows', async () => {
    stubApi({
      'GET /api/v1/me': () => apiError(401, 'unauthorized'),
      'GET /api/v1/setup': () => json({ needed: true }),
    })
    renderApp('/timeline')
    expect(await screen.findByRole('heading', { name: 'Welcome to Nightjar' })).toBeInTheDocument()
  })

  it('AC-17: a saved current journal starts the lists right after /me, without waiting for /journals', async () => {
    const calls = stubApi({
      'GET /api/v1/me': () => json({ ...me, currentJournalId: 'j1' }),
      'GET /api/v1/journals': () => new Promise<Response>(() => undefined),
      'GET /api/v1/entries?limit=30&journal=j1': () =>
        pageOf([timelineItem({ excerpt: 'in the journal' })]),
    })
    renderApp('/timeline')
    expect(await screen.findByText('in the journal')).toBeInTheDocument()
    expect(listCalls(calls)).toEqual(['GET /api/v1/entries?limit=30&journal=j1'])
  })

  it('AC-17: Ma starts today’s list without waiting for /journals either', async () => {
    stubApi({
      'GET /api/v1/me': () => json({ ...me, currentJournalId: 'j1' }),
      'GET /api/v1/journals': () => new Promise<Response>(() => undefined),
      'GET /api/v1/entries?date=2026-11-26&journal=j1': () =>
        pageOf([timelineItem({ excerpt: 'today in the journal' })]),
    })
    renderApp('/')
    expect(await screen.findByText('today in the journal')).toBeInTheDocument()
  })

  it.each([
    ['the timeline', '/timeline', 'GET /api/v1/entries?limit=30', 'in all journals'],
    ['Ma', '/', 'GET /api/v1/entries?date=2026-11-26', 'today in all journals'],
  ])(
    'AC-17: a deleted current journal makes %s refetch /me and show all journals, with no error',
    async (_name, path, allJournals, text) => {
      let meCalls = 0
      stubApi({
        'GET /api/v1/me': () => json({ ...me, currentJournalId: meCalls++ === 0 ? 'gone' : null }),
        'GET /api/v1/journals': () => new Promise<Response>(() => undefined),
        [`${allJournals}&journal=gone`]: () => apiError(404, 'journal_not_found'),
        [allJournals]: () => pageOf([timelineItem({ excerpt: text })]),
      })
      renderApp(path)
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(meCalls).toBe(2)
    },
  )

  it('AC-18: pressing a card requests the entry, its recordings and its photos once each', async () => {
    const calls = stubApi({
      ...signedIn,
      ...journalsRoute(),
      [firstPage]: () => pageOf([timelineItem({ id: 'e1', excerpt: 'open me' })]),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
      'GET /api/v1/entries/e1/photos': () => json([]),
    })
    renderApp('/timeline')
    const card = (await screen.findByText('open me')).closest('a') as HTMLElement
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(card)
    await screen.findByTestId('entry-body')
    await screen.findByTestId('transcript')
    const count = (key: string) => calls.filter((call) => call.key === key).length
    expect(count('GET /api/v1/entries/e1')).toBe(1)
    expect(count('GET /api/v1/entries/e1/recordings')).toBe(1)
    expect(count('GET /api/v1/entries/e1/photos')).toBe(1)
  })

  it('AC-21: the player does not load audio on open and shows the length from the API', async () => {
    stubApi({
      ...signedIn,
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([recording({ durationMs: 108_000 })]),
      'GET /api/v1/entries/e1/photos': () => json([]),
    })
    const { container } = renderApp('/entries/e1')
    await screen.findByTestId('transcript')
    expect(container.querySelector('audio')).toHaveAttribute('preload', 'none')
    expect(screen.getByText('0:00 / 1:48')).toBeInTheDocument()
  })
})
