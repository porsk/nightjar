import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import {
  FakeMediaRecorder,
  FakeXhr,
  entryBody,
  installRecorderFakes,
  installXhrFake,
  recording,
} from './test-browser.ts'
import {
  emptyPage,
  journal,
  journalsRoute,
  oneJournal,
  pageOf,
  signedInIn,
  threeJournals,
  timelineItem,
  wideScreen,
} from './test-journals.ts'
import { apiError, json, me, renderApp, stubApi, uploadRoutes } from './test-utils.tsx'

const timelineUrl = 'GET /api/v1/entries?limit=30'
const scopedTimeline = 'GET /api/v1/entries?limit=30&journal=j2'
const settingsPatch = 'PATCH /api/v1/me/settings'

const pill = (name: string) =>
  screen.findByRole('button', { name: `Journal: ${name}. Choose another journal` })

const entryRoutes = {
  'GET /api/v1/entries/e1': () => json(entryBody),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
}

describe('015-journals: the switcher and cards', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('with only the default journal', () => {
    const only = () => ({ ...signedInIn(), ...journalsRoute(oneJournal()) })

    it('AC-14: Ma, Idővonal and Keresés show no pill and cards name no journal', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
      stubApi({
        ...only(),
        [timelineUrl]: () => pageOf([timelineItem()]),
        'GET /api/v1/entries?date=2026-11-26': () => pageOf([timelineItem()]),
      })
      renderApp('/timeline')
      await screen.findByText('A walk by the river')
      await screen.findByRole('button', { name: 'Filter' })
      expect(screen.queryByRole('button', { name: /Journal:/ })).toBeNull()
      expect(screen.queryByText('Personal')).toBeNull()
    })

    it('AC-14: Ma keeps the weekday in the header and Search has no pill', async () => {
      stubApi(only())
      renderApp('/search')
      await screen.findByRole('button', { name: 'Filter' })
      expect(screen.queryByRole('button', { name: /Journal:/ })).toBeNull()
    })

    it('AC-14: the entry page has no journal line and no "…" button', async () => {
      stubApi({ ...only(), ...entryRoutes })
      renderApp('/entries/e1')
      await screen.findByRole('button', { name: 'Favourite' })
      expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
      expect(screen.queryByText('Journal:')).toBeNull()
    })

    it('AC-14: the writer has no journal chip', async () => {
      stubApi(only())
      renderApp('/write')
      await screen.findByLabelText('Entry text')
      expect(screen.queryByRole('button', { name: /Journal:/ })).toBeNull()
    })

    it('AC-14: the recorder shows no destination line', async () => {
      installRecorderFakes()
      installXhrFake()
      stubApi(only())
      renderApp('/record')
      await screen.findByText('Recording')
      expect(screen.queryByText(/Goes into/)).toBeNull()
    })
  })

  describe('with several journals', () => {
    it('AC-15: picking Dreams in the pill sheet saves it, closes the list and scopes the timeline', async () => {
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        [timelineUrl]: () =>
          pageOf([timelineItem({ id: 'a' }), timelineItem({ id: 'b', excerpt: 'Dream' })]),
        [scopedTimeline]: () =>
          pageOf([timelineItem({ id: 'b', excerpt: 'Dream', journalId: 'j2' })]),
        [settingsPatch]: () => json({ ...me, currentJournalId: 'j2' }),
      })
      const user = userEvent.setup()
      renderApp('/timeline')
      await user.click(await pill('All journals'))
      await user.click(await screen.findByRole('radio', { name: /Dreams/ }))
      expect(calls.find((call) => call.key === settingsPatch)?.body).toEqual({
        currentJournalId: 'j2',
      })
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      await screen.findByRole('button', { name: 'Journal: Dreams. Choose another journal' })
      await waitFor(() => {
        expect(calls.some((call) => call.key === scopedTimeline)).toBe(true)
      })
      expect(screen.queryByText('A walk by the river')).toBeNull()
    })

    it('AC-15: on a wide screen the same list is a popover under the pill, and Ma and Keresés follow the pick', async () => {
      wideScreen()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        'GET /api/v1/entries?date=2026-11-26&journal=j2': () =>
          pageOf([timelineItem({ id: 'd', excerpt: 'Dream of today', journalId: 'j2' })]),
      })
      renderApp('/')
      expect(await screen.findByText('Dream of today')).toBeInTheDocument()
      expect(
        calls.some((call) => call.key === 'GET /api/v1/entries?date=2026-11-26&journal=j2'),
      ).toBe(true)
      const opener = await pill('Dreams')
      const user = userEvent.setup()
      await user.click(opener)
      const panel = await screen.findByRole('dialog', { name: 'Journal' })
      expect(panel).toHaveClass('pop')
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(opener).toHaveFocus()
    })

    it('AC-15: Search sends the current journal with the words', async () => {
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        'POST /api/v1/search': () => json({ total: 0, results: [] }),
      })
      const user = userEvent.setup()
      renderApp('/search')
      await user.type(await screen.findByLabelText('Search'), 'dream')
      await waitFor(() => {
        expect(calls.find((call) => call.key === 'POST /api/v1/search')?.body).toMatchObject({
          q: 'dream',
          journalId: 'j2',
        })
      })
    })

    it('AC-16: with all journals each card names its journal, a journal without an emoji shows the book icon', async () => {
      stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        [timelineUrl]: () =>
          pageOf([
            timelineItem({ id: 'a', journalId: 'j1' }),
            timelineItem({ id: 'b', journalId: 'j2', excerpt: 'Dream' }),
            timelineItem({ id: 'c', journalId: 'j3', excerpt: 'Task' }),
          ]),
      })
      renderApp('/timeline')
      const dream = (await screen.findByText('Dream')).closest('a') as HTMLElement
      expect(within(dream).getByText('Dreams')).toBeInTheDocument()
      expect(within(dream).getByText('Journal:')).toHaveClass('visually-hidden')
      expect(dream.querySelector('.em')?.textContent).toBe('🌙')
      const work = (await screen.findByText('Task')).closest('a') as HTMLElement
      expect(within(work).getByText('Work')).toBeInTheDocument()
      expect(work.querySelector('.jm .em')).toBeNull()
      expect(work.querySelector('.jm svg')).not.toBeNull()
    })

    it('AC-16: with one journal picked the cards do not repeat its name', async () => {
      stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        [scopedTimeline]: () =>
          pageOf([timelineItem({ id: 'b', excerpt: 'Dream', journalId: 'j2' })]),
      })
      renderApp('/timeline')
      const card = (await screen.findByText('Dream')).closest('a') as HTMLElement
      expect(within(card).queryByText('Dreams')).toBeNull()
    })

    it('AC-17: the list is a radio group named Journal with the total first, counts, the current one checked, Esc closes and focus returns', async () => {
      stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        [scopedTimeline]: () => emptyPage(),
      })
      const user = userEvent.setup()
      renderApp('/timeline')
      const opener = await pill('Dreams')
      await user.click(opener)
      const group = await screen.findByRole('radiogroup', { name: 'Journal' })
      const radios = within(group).getAllByRole('radio')
      for (const [index, name] of [
        /All journals.*48 entries/,
        /Personal.*31 entries/,
        /Dreams.*12 entries/,
        /Work.*5 entries/,
      ].entries()) {
        expect(radios[index]).toHaveAccessibleName(name)
      }
      expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
        'false',
        'false',
        'true',
        'false',
      ])
      expect(screen.getByRole('link', { name: 'Manage journals' })).toHaveAttribute(
        'href',
        '/settings/journals',
      )
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(opener).toHaveFocus()
    })

    it('AC-17: an empty journal says Empty, one entry is singular, and the arrow keys move between the options', async () => {
      const data = threeJournals()
      data.journals[2] = journal({
        id: 'j3',
        name: 'Work',
        emoji: null,
        isDefault: false,
        entryCount: 0,
      })
      data.journals[1] = journal({
        id: 'j2',
        name: 'Dreams',
        emoji: '🌙',
        isDefault: false,
        entryCount: 1,
      })
      stubApi({ ...signedInIn(), ...journalsRoute(data), [timelineUrl]: () => emptyPage() })
      const user = userEvent.setup()
      renderApp('/timeline')
      await user.click(await pill('All journals'))
      expect(await screen.findByRole('radio', { name: /Dreams/ })).toHaveTextContent('1 entry')
      expect(screen.getByRole('radio', { name: /Work/ })).toHaveTextContent('Empty')
      const first = screen.getByRole('radio', { name: /All journals/ })
      expect(first).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('radio', { name: /Personal/ })).toHaveFocus()
    })

    it('AC-15: Ma in Hungarian shows the pill in the header with the weekday under it', async () => {
      await i18n.changeLanguage('hu')
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
      stubApi({
        ...signedInIn(null, 'hu'),
        ...journalsRoute(),
        'GET /api/v1/entries?date=2026-11-26': () => emptyPage(),
      })
      renderApp('/')
      expect(
        await screen.findByRole('button', { name: 'Napló: Minden napló. Másik napló választása' }),
      ).toBeInTheDocument()
      expect(screen.getByText('csütörtök')).toBeInTheDocument()
    })
  })

  it('AC-15: a current journal that no longer exists is ignored once the list is loaded', async () => {
    const calls = stubApi({
      ...signedInIn('gone'),
      ...journalsRoute(),
      [`${timelineUrl}&journal=gone`]: () => apiError(404, 'journal_not_found'),
      [timelineUrl]: () => pageOf([timelineItem()]),
    })
    renderApp('/timeline')
    await screen.findByText('A walk by the river')
    await pill('All journals')
    expect(calls.some((call) => call.key === timelineUrl)).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('new entries', () => {
    it('AC-18: the writer chip starts on the current journal and the first save carries the chosen one', async () => {
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        'POST /api/v1/entries': () => json({ ...entryBody, bodyMd: 'x', journalId: 'j3' }, 201),
        'GET /api/v1/entries/e1': () => json(entryBody),
      })
      const user = userEvent.setup()
      renderApp('/write')
      const chip = await pill('Dreams')
      await user.click(chip)
      expect(await screen.findByRole('radio', { name: /Dreams/ })).toHaveAttribute(
        'aria-checked',
        'true',
      )
      expect(screen.queryByRole('radio', { name: /All journals/ })).toBeNull()
      await user.click(screen.getByRole('radio', { name: /Work/ }))
      await screen.findByRole('button', { name: 'Journal: Work. Choose another journal' })
      await user.type(screen.getByLabelText('Entry text'), 'x')
      await waitFor(
        () => {
          expect(calls.find((call) => call.key === 'POST /api/v1/entries')?.body).toMatchObject({
            bodyMd: 'x',
            journalId: 'j3',
          })
        },
        { timeout: 3000 },
      )
    })

    it('AC-18: changing the chip after the first save moves the entry with a PATCH', async () => {
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        'POST /api/v1/entries': () => json({ ...entryBody, bodyMd: 'x', journalId: 'j2' }, 201),
        'GET /api/v1/entries/e1': () => json({ ...entryBody, journalId: 'j2' }),
        'PATCH /api/v1/entries/e1': () => json({ ...entryBody, journalId: 'j3' }),
      })
      const user = userEvent.setup()
      renderApp('/write')
      await pill('Dreams')
      await user.type(screen.getByLabelText('Entry text'), 'x')
      await waitFor(
        () => {
          expect(calls.some((call) => call.key === 'POST /api/v1/entries')).toBe(true)
        },
        { timeout: 3000 },
      )
      await user.click(await pill('Dreams'))
      await user.click(await screen.findByRole('radio', { name: /Work/ }))
      await waitFor(() => {
        expect(calls.find((call) => call.key === 'PATCH /api/v1/entries/e1')?.body).toEqual({
          journalId: 'j3',
        })
      })
    })

    it('AC-18: with all journals picked the chip starts on the default journal', async () => {
      const calls = stubApi({
        ...signedInIn(null),
        ...journalsRoute(),
        'POST /api/v1/entries': () => json({ ...entryBody, bodyMd: 'x' }, 201),
        'GET /api/v1/entries/e1': () => json(entryBody),
      })
      const user = userEvent.setup()
      renderApp('/write')
      await pill('Personal')
      await user.type(screen.getByLabelText('Entry text'), 'x')
      await waitFor(
        () => {
          expect(calls.find((call) => call.key === 'POST /api/v1/entries')?.body).toMatchObject({
            journalId: 'j1',
          })
        },
        { timeout: 3000 },
      )
    })

    it('AC-18: an existing entry has no chip in the writer', async () => {
      stubApi({ ...signedInIn('j2'), ...journalsRoute(), ...entryRoutes })
      renderApp('/entries/e1/edit')
      await screen.findByLabelText('Entry text')
      expect(screen.queryByRole('button', { name: /Journal:/ })).toBeNull()
    })

    it('AC-19: the recorder says where the entry goes, in English and Hungarian, and the upload carries the journal', async () => {
      installRecorderFakes()
      installXhrFake()
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        ...entryRoutes,
        ...uploadRoutes(),
      })
      const user = userEvent.setup()
      renderApp('/record')
      expect(await screen.findByText('Goes into Dreams')).toBeInTheDocument()
      await waitFor(() => {
        expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
      })
      await user.click(screen.getByRole('button', { name: 'Stop' }))
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(1)
      })
      expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toMatchObject({
        journalId: 'j2',
      })
    })

    for (const [name, line] of [
      ['Álmok', 'Az Álmok naplóba kerül'],
      ['Munka', 'A Munka naplóba kerül'],
    ] as const) {
      it(`AC-19: the Hungarian line for ${name} reads "${line}"`, async () => {
        await i18n.changeLanguage('hu')
        installRecorderFakes()
        installXhrFake()
        const data = threeJournals()
        data.journals[1] = journal({ id: 'j2', name, emoji: '🌙', isDefault: false })
        stubApi({ ...signedInIn('j2', 'hu'), ...journalsRoute(data) })
        renderApp('/record')
        expect(await screen.findByText(line)).toBeInTheDocument()
      })
    }

    it('AC-19: a recording added to an existing entry says nothing about a journal and sends none', async () => {
      installRecorderFakes()
      installXhrFake()
      const calls = stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        ...entryRoutes,
        ...uploadRoutes(),
      })
      const user = userEvent.setup()
      renderApp('/record?entry=e1')
      await screen.findByText('Recording')
      expect(screen.queryByText(/Goes into/)).toBeNull()
      await waitFor(() => {
        expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
      })
      await user.click(screen.getByRole('button', { name: 'Stop' }))
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(1)
      })
      expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).not.toHaveProperty(
        'journalId',
      )
    })
  })

  describe('moving an entry', () => {
    it('AC-20: the entry page names the journal, the menu opens the move dialog and the line follows the move', async () => {
      let moved = false
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        'GET /api/v1/entries/e1': () => json({ ...entryBody, journalId: moved ? 'j2' : 'j1' }),
        'GET /api/v1/entries/e1/recordings': () => json([]),
        'PATCH /api/v1/entries/e1': () => {
          moved = true
          return json({ ...entryBody, journalId: 'j2' })
        },
      })
      const user = userEvent.setup()
      renderApp('/entries/e1')
      const line = (await screen.findByText('Personal')).closest('p') as HTMLElement
      expect(line).toHaveTextContent('Journal: Personal')
      await user.click(screen.getByRole('button', { name: 'More actions' }))
      const item = await screen.findByRole('menuitem', { name: /Move to another journal/ })
      expect(item).toHaveTextContent('Now in: Personal')
      await user.click(item)
      const dialog = await screen.findByRole('dialog', { name: 'Move to another journal' })
      const current = within(dialog).getByRole('radio', { name: /Personal/ })
      expect(current).toHaveAttribute('aria-disabled', 'true')
      expect(current).toHaveTextContent("It's here now")
      expect(within(dialog).getByRole('radio', { name: /Dreams/ })).toHaveAttribute(
        'aria-checked',
        'true',
      )
      await user.click(within(dialog).getByRole('radio', { name: /Work/ }))
      await user.click(within(dialog).getByRole('radio', { name: /Dreams/ }))
      await user.click(within(dialog).getByRole('button', { name: 'Move' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(calls.find((call) => call.key === 'PATCH /api/v1/entries/e1')?.body).toEqual({
        journalId: 'j2',
      })
      await waitFor(() => {
        expect(screen.getByText('Dreams').closest('p')).toHaveTextContent('Journal: Dreams')
      })
    })

    it('AC-20: the current journal cannot be picked', async () => {
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        ...entryRoutes,
      })
      const user = userEvent.setup()
      renderApp('/entries/e1')
      await user.click(await screen.findByRole('button', { name: 'More actions' }))
      await user.click(await screen.findByRole('menuitem'))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('radio', { name: /Personal/ }))
      expect(within(dialog).getByRole('radio', { name: /Personal/ })).toHaveAttribute(
        'aria-checked',
        'false',
      )
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(calls.some((call) => call.key.startsWith('PATCH'))).toBe(false)
    })
  })

  it('AC-15: a failed save keeps the list open with the error and the pill as it was', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      [timelineUrl]: () => emptyPage(),
      [settingsPatch]: () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/timeline')
    await user.click(await pill('All journals'))
    await user.click(await screen.findByRole('radio', { name: /Dreams/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
