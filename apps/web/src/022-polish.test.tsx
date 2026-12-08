import { act, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { greetingPeriod } from './format.ts'
import './i18n/index.ts'
import { BusyButton } from './components/busy-button.tsx'
import { entryBody, recording } from './test-browser.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import { journal, journalsRoute, pageOf, signedInIn, timelineItem } from './test-journals.ts'

type Handler = () => Response | Promise<Response>

/** An answer that arrives after `ms` of fake time. */
const after =
  (ms: number, answer: () => Response): Handler =>
  () =>
    new Promise<Response>((resolve) => {
      setTimeout(() => {
        resolve(answer())
      }, ms)
    })

/** Moves the fake clock in small steps, so what a timer starts can run before the next one fires. */
const tick = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(50, left)))
  }
  await act(() => vi.advanceTimersByTimeAsync(0))
}

/** Waits for lazy route code and the first answers. */
const settle = async () => {
  await vi.dynamicImportSettled()
  await tick(100)
  await vi.dynamicImportSettled()
  await tick(100)
}
const busyRegion = () => document.querySelector('[aria-busy="true"]')

const signedIn = { 'GET /api/v1/me': () => json(me) }
const firstPage = 'GET /api/v1/entries?limit=30'
const today = 'GET /api/v1/entries?date=2026-11-26'
const onePage = () => pageOf([timelineItem({ excerpt: 'A walk by the river' })])

describe('022-polish: greeting, brand row and loading', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('greeting', () => {
    it('AC-5: the periods start at 5:00, 10:00 and 18:00', () => {
      expect(
        [4, 5, 9, 10, 17, 18, 23, 0].map((hour) => [hour, greetingPeriod(hour)] as const),
      ).toEqual([
        [4, 'evening'],
        [5, 'morning'],
        [9, 'morning'],
        [10, 'afternoon'],
        [17, 'afternoon'],
        [18, 'evening'],
        [23, 'evening'],
        [0, 'evening'],
      ])
    })

    const budapest = { ...me, name: 'Dóra', timeZone: 'Europe/Budapest' }

    it.each([
      ['2026-11-26T04:00:00Z', "Good morning, Dóra. What's ahead today?"],
      ['2026-11-26T08:59:00Z', "Good morning, Dóra. What's ahead today?"],
      ['2026-11-26T09:00:00Z', "Good afternoon, Dóra. What's on your mind?"],
      ['2026-11-26T16:59:00Z', "Good afternoon, Dóra. What's on your mind?"],
      ['2026-11-26T17:00:00Z', 'Good evening, Dóra. How was your day?'],
      ['2026-11-26T03:59:00Z', 'Good evening, Dóra. How was your day?'],
    ])('AC-5: at %s Ma says "%s"', async (moment, text) => {
      vi.setSystemTime(new Date(moment))
      stubApi({
        'GET /api/v1/me': () => json(budapest),
        'GET /api/v1/entries?date=2026-11-26': () => pageOf([]),
      })
      renderApp('/')
      await settle()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(text)
    })

    it.each([
      ['2026-11-26T04:00:00Z', 'Jó reggelt, Dóra! Mi vár ma rád?'],
      ['2026-11-26T09:00:00Z', 'Jó napot, Dóra! Mi jár a fejedben?'],
      ['2026-11-26T17:00:00Z', 'Jó estét, Dóra! Milyen volt a napod?'],
    ])('AC-5: in Hungarian at %s Ma says "%s"', async (moment, text) => {
      await i18n.changeLanguage('hu')
      vi.setSystemTime(new Date(moment))
      stubApi({
        'GET /api/v1/me': () => json({ ...budapest, uiLanguage: 'hu' }),
        'GET /api/v1/entries?date=2026-11-26': () => pageOf([]),
      })
      renderApp('/')
      await settle()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(text)
    })
  })

  describe('brand row', () => {
    it('AC-6: the brand row is on Ma only', async () => {
      stubApi({ ...signedIn, [today]: () => pageOf([]), [firstPage]: () => pageOf([]) })
      const ma = renderApp('/')
      await settle()
      expect(document.querySelector('.page-head')).not.toBeNull()
      ma.unmount()
      renderApp('/timeline')
      await settle()
      expect(screen.getByRole('heading', { level: 1, name: 'Timeline' })).toBeInTheDocument()
      expect(document.querySelector('.page-head')).toBeNull()
      expect(document.querySelector('main')).toHaveClass('headless')
    })
  })

  describe('delayed skeletons', () => {
    it('AC-7: an answer after 150 ms never shows a skeleton', async () => {
      stubApi({ ...signedIn, [firstPage]: after(150, onePage) })
      renderApp('/timeline')
      for (let elapsed = 0; elapsed < 150; elapsed += 50) {
        await tick(50)
        expect(busyRegion()).toBeNull()
      }
      await tick(100)
      expect(screen.getByText('A walk by the river')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()
    })

    it('AC-7: a slow answer shows the skeleton from 200 ms, with one status, and it goes with the data', async () => {
      stubApi({ ...signedIn, [firstPage]: after(1000, onePage) })
      renderApp('/timeline')
      await tick(190)
      expect(busyRegion()).toBeNull()
      await tick(20)
      const region = busyRegion() as HTMLElement
      expect(region).not.toBeNull()
      expect(within(region).getAllByRole('status')).toHaveLength(1)
      expect(within(region).getByRole('status')).toHaveTextContent('Loading…')
      const bars = region.querySelectorAll('.skb')
      expect(bars.length).toBeGreaterThan(5)
      for (const bar of bars) expect(bar).toHaveAttribute('aria-hidden', 'true')
      await tick(800)
      expect(screen.getByText('A walk by the river')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()
    })

    it('AC-7: with reduced motion the shimmer is switched off in the style sheet', async () => {
      const { readFileSync } = await import('node:fs')
      const css = readFileSync(`${import.meta.dirname}/styles.css`, 'utf8')
      expect(css).toMatch(/\.skb \{[^}]*animation: shimmer 2\.4s ease-in-out infinite/)
      expect(css).toMatch(
        /@media \(prefers-reduced-motion: reduce\) \{\s*\.sk,\s*\.skb \{\s*animation: none/,
      )
    })

    it('AC-8: Ma shows its hero at once and two skeleton cards under the heading', async () => {
      stubApi({ ...signedIn, [today]: after(1000, () => pageOf([timelineItem()]).clone()) })
      renderApp('/')
      await tick(0)
      expect(screen.getByRole('link', { name: 'Start recording' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: "I'd rather write" })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: "Today's entries" })).toBeInTheDocument()
      await tick(250)
      const region = busyRegion() as HTMLElement
      expect(region.querySelectorAll('.card')).toHaveLength(2)
      await tick(800)
      expect(busyRegion()).toBeNull()
    })

    it('AC-8: on a wide screen it is three cards', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('900px'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }))
      stubApi({ ...signedIn, [today]: after(1000, () => pageOf([])) })
      renderApp('/')
      await tick(250)
      expect((busyRegion() as HTMLElement).querySelectorAll('.card')).toHaveLength(3)
    })

    const entryRoutes = (delay: number) => ({
      ...signedIn,
      'GET /api/v1/entries/e1': after(delay, () => json(entryBody)),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
      'GET /api/v1/entries/e1/photos': () => json([]),
      [firstPage]: () => pageOf([timelineItem({ id: 'e1' })]),
    })

    it('AC-9: the entry page shows its top bar at once and the skeleton after 200 ms', async () => {
      stubApi(entryRoutes(1000))
      renderApp('/entries/e1')
      await tick(50)
      expect(screen.getByText('Back')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()
      await tick(250)
      const region = busyRegion() as HTMLElement
      expect(within(region).getByText('–:–– / –:––')).toBeInTheDocument()
      expect(region.querySelectorAll('.skline').length).toBeGreaterThanOrEqual(8)
      await tick(800)
      expect(busyRegion()).toBeNull()
      expect(screen.getByTestId('entry-body')).toBeInTheDocument()
    })

    it('AC-9: beside the list the pane shows the skeleton without star and menu', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('1024px') || query.includes('900px'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }))
      stubApi(entryRoutes(1000))
      renderApp('/entries/e1')
      await tick(300)
      const pane = document.querySelector('.read') as HTMLElement
      expect(pane.querySelector('[aria-busy="true"]')).not.toBeNull()
      expect(pane.querySelector('.icbtn')).toBeNull()
      expect(screen.getByRole('region', { name: 'Timeline' })).toBeInTheDocument()
    })

    it('AC-9: the writer of an existing entry shows its top bar at once and the text skeleton after 200 ms', async () => {
      stubApi(entryRoutes(1000))
      renderApp('/entries/e1/edit')
      await settle()
      expect(screen.getByText('Done')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()
      await tick(250)
      expect((busyRegion() as HTMLElement).querySelectorAll('.skline')).toHaveLength(6)
      await tick(800)
      expect(busyRegion()).toBeNull()
    })

    it('AC-9: a failing entry shows the error and never the skeleton', async () => {
      stubApi({
        ...signedIn,
        'GET /api/v1/entries/e1': () => apiError(404, 'entry_not_found'),
        'GET /api/v1/entries/e1/recordings': () => json([]),
        'GET /api/v1/entries/e1/photos': () => json([]),
      })
      renderApp('/entries/e1')
      await tick(400)
      expect(screen.getByRole('alert')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()
    })

    it('AC-11: the Settings lists show three skeleton rows after 200 ms', async () => {
      stubApi({
        ...signedIn,
        'GET /api/v1/journals': after(1000, () => json({ journals: [journal()], total: 1 })),
        'GET /api/v1/admin/users': after(1000, () => json({ users: [] })),
        'GET /api/v1/admin/transcription': after(1000, () => json({})),
      })
      for (const tab of ['journals', 'users', 'transcription']) {
        const view = renderApp(`/settings/${tab}`)
        await settle()
        await tick(250)
        const region = busyRegion() as HTMLElement
        expect(region, tab).not.toBeNull()
        expect(region.querySelectorAll('.skrow'), tab).toHaveLength(3)
        expect(within(region).getAllByRole('status'), tab).toHaveLength(1)
        view.unmount()
      }
    })

    it('AC-11: the users list shows no empty box while it waits, then skeleton rows, and an error shows no box', async () => {
      stubApi({
        ...signedIn,
        'GET /api/v1/admin/users': after(1000, () => json({ users: [] })),
      })
      const view = renderApp('/settings/users')
      await vi.dynamicImportSettled()
      for (let wait = 0; wait < 40 && !document.querySelector('.uhead'); wait += 1) await tick(10)
      expect(document.querySelector('.uhead')).not.toBeNull()
      let boxSeenEmpty = false
      let rowsSeenAt = -1
      for (let at = 0; at < 600; at += 20) {
        await tick(20)
        const box = document.querySelector('.ulist:not([hidden])')
        if (box && box.querySelectorAll('.skrow, .urow').length === 0) boxSeenEmpty = true
        if (box && rowsSeenAt < 0) rowsSeenAt = at
      }
      expect(boxSeenEmpty).toBe(false)
      expect(rowsSeenAt).toBeGreaterThan(0)
      expect(document.querySelectorAll('.ulist .skrow')).toHaveLength(3)
      view.unmount()

      stubApi({ ...signedIn, 'GET /api/v1/admin/users': () => apiError(500, 'internal') })
      renderApp('/settings/users')
      await settle()
      await tick(400)
      expect(screen.getByRole('alert')).toBeInTheDocument()
      expect(document.querySelector('.ulist:not([hidden])')).toBeNull()
    })
  })

  describe('search', () => {
    const found = (text: string) =>
      json({
        total: 1,
        results: [
          {
            entryId: 'e1',
            entryDate: '2026-11-26',
            createdAt: '2026-11-26T19:42:00.000Z',
            source: 'text',
            snippet: text,
            journalId: 'j1',
            isFavourite: false,
            photoCount: 0,
            firstPhotoId: null,
          },
        ],
      })

    it('AC-10: the first search shows "Searching…" and two cards, then the old results fade while refining', async () => {
      stubApi({
        ...signedIn,
        'POST /api/v1/search': (() => {
          let calls = 0
          return after(1000, () => found(calls++ === 0 ? 'first answer' : 'second answer'))
        })(),
      })
      renderApp('/search')
      await settle()
      const box = screen.getByRole('searchbox', { name: 'Search' })
      fireEvent.change(box, { target: { value: 'river' } })
      await tick(600)
      const region = busyRegion() as HTMLElement
      expect(within(region).getByRole('status')).toHaveTextContent('Searching…')
      expect(region.querySelectorAll('.card')).toHaveLength(2)
      expect(within(region).getAllByRole('status')).toHaveLength(1)
      await tick(1000)
      expect(screen.getByText('first answer')).toBeInTheDocument()
      expect(busyRegion()).toBeNull()

      fireEvent.change(box, { target: { value: 'river bank' } })
      await tick(450)
      expect(screen.getByText('first answer')).toBeInTheDocument()
      expect(screen.queryByRole('img', { name: 'Searching' })).toBeNull()
      await tick(400)
      expect(screen.getByRole('img', { name: 'Searching' })).toBeInTheDocument()
      expect(document.querySelector('.stale')).not.toBeNull()
      await tick(1000)
      expect(screen.getByText('second answer')).toBeInTheDocument()
      expect(screen.queryByText('first answer')).toBeNull()
      expect(screen.queryByRole('img', { name: 'Searching' })).toBeNull()
      expect(document.querySelector('.stale')).toBeNull()
    })
  })

  describe('start screen', () => {
    it('AC-13: a slow /me shows only the background, then the bird and a status, then the app', async () => {
      stubApi({ 'GET /api/v1/me': after(1000, () => json(me)), [today]: () => pageOf([]) })
      renderApp('/')
      await tick(250)
      expect(document.querySelector('.start')).toBeNull()
      expect(screen.queryByText('Nightjar')).toBeNull()
      await tick(100)
      expect(document.querySelector('.start .brand')).not.toBeNull()
      expect(screen.getByRole('status')).toHaveTextContent('Loading…')
      await tick(800)
      expect(document.querySelector('.start')).toBeNull()
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    })

    it('AC-13: a quick /me never shows the bird', async () => {
      stubApi({ 'GET /api/v1/me': after(100, () => json(me)), [today]: () => pageOf([]) })
      renderApp('/')
      await tick(100)
      await tick(400)
      expect(document.querySelector('.start')).toBeNull()
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    })
  })

  describe('busy buttons', () => {
    function Demo({ busy, onPress }: { busy: boolean; onPress: () => void }) {
      return (
        <BusyButton busy={busy} busyLabel="Creating…" className="btn block" onClick={onPress}>
          Create
        </BusyButton>
      )
    }

    it('AC-12: the button is disabled at once and says what it is doing after 200 ms, in the same box', async () => {
      const view = render(<Demo busy={false} onPress={() => undefined} />)
      const button = screen.getByRole('button', { name: 'Create' })
      expect(button).not.toHaveAttribute('aria-busy')
      view.rerender(<Demo busy onPress={() => undefined} />)
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Create' })).not.toHaveAttribute('aria-busy')
      await tick(210)
      const busy = screen.getByRole('button', { name: 'Creating…' })
      expect(busy).toBeDisabled()
      expect(busy).toHaveAttribute('aria-busy', 'true')
      expect(busy.querySelector('.spin')).not.toBeNull()
      view.rerender(<Demo busy={false} onPress={() => undefined} />)
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Create' })).not.toHaveAttribute('aria-busy')
    })

    it('AC-12: Sign in says "Signing in…" after 200 ms and sends one request for two presses', async () => {
      let signIns = 0
      stubApi({
        'GET /api/v1/me': () => apiError(401, 'unauthorized'),
        'GET /api/v1/setup': () => json({ needed: false }),
        'POST /api/v1/auth/sign-in/username': after(1000, () => {
          signIns += 1
          return apiError(401, 'invalid_username_or_password')
        }),
      })
      renderApp('/login')
      await settle()
      fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'owner' } })
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret value' } })
      await tick(50)
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
      await tick(250)
      expect(screen.getByRole('button', { name: 'Signing in…' })).toHaveAttribute(
        'aria-busy',
        'true',
      )
      await tick(900)
      expect(signIns).toBe(1)
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
    })

    it('AC-12: deleting an entry says "Deleting…" after 200 ms and sends one request', async () => {
      let deletes = 0
      stubApi({
        ...signedIn,
        'GET /api/v1/entries/e1': () => json(entryBody),
        'GET /api/v1/entries/e1/recordings': () => json([]),
        'GET /api/v1/entries/e1/photos': () => json([]),
        'DELETE /api/v1/entries/e1': after(1000, () => {
          deletes += 1
          return new Response(null, { status: 204 })
        }),
        [today]: () => pageOf([]),
        [firstPage]: () => pageOf([]),
      })
      renderApp('/entries/e1')
      await settle()
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      await tick(50)
      const dialog = screen.getByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
      await tick(250)
      expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toHaveAttribute(
        'aria-busy',
        'true',
      )
      await tick(900)
      expect(deletes).toBe(1)
    })

    it('AC-12: the new journal sheet sends one request for two presses, and closes with the answer', async () => {
      let created = 0
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        'POST /api/v1/journals': after(1000, () => {
          created += 1
          return json(journal({ id: 'new', name: 'Fitness' }), 201)
        }),
      })
      renderApp('/settings/journals')
      await settle()
      fireEvent.click(screen.getByRole('button', { name: 'New journal' }))
      await tick(50)
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Fitness' } })
      await tick(50)
      const submit = screen.getByRole('button', { name: 'Create' })
      const before = submit.getBoundingClientRect().width
      fireEvent.click(submit)
      fireEvent.click(screen.getByRole('button', { name: 'Create' }))
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
      await tick(250)
      const busy = screen.getByRole('button', { name: 'Creating…' })
      expect(busy).toHaveAttribute('aria-busy', 'true')
      expect(busy.getBoundingClientRect().width).toBe(before)
      await tick(900)
      expect(created).toBe(1)
      expect(calls.filter((call) => call.key === 'POST /api/v1/journals')).toHaveLength(1)
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('AC-6: Ma shows the journal pill in the brand row when there are two journals', async () => {
    stubApi({
      ...signedIn,
      ...journalsRoute(),
      [today]: () => pageOf([]),
    })
    renderApp('/')
    await settle()
    expect(screen.getByRole('button', { name: /Journal: All journals/ })).toBeInTheDocument()
    expect(document.querySelector('.page-head .jwrap')).not.toBeNull()
  })
})
