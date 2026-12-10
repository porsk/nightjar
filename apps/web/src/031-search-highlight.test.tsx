import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { isValidElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { findMatches } from '@nightjar/shared/search-match'
import { markedSlice, markHtml } from './highlight.tsx'
import { entryBody, recording } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

let account: typeof me = me

const times = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100]

const spoken = (text: string, wordTimes: number[] | null = times) =>
  recording({ transcript: { ...recording().transcript, text, wordTimes } })

const entry = (bodyMd: string) => ({ ...entryBody, bodyMd })

const open = async (
  body: string,
  recordings: object[],
  state: unknown = { highlight: 'koltoz' },
  find: () => Promise<unknown> = () => screen.findByTestId('entry-body'),
) => {
  stubApi({
    'GET /api/v1/setup': () => json({ needed: false }),
    'GET /api/v1/me': () => json(account),
    'GET /api/v1/entries/e1': () => json(entry(body)),
    'GET /api/v1/entries/e1/photos': () => json([]),
    'GET /api/v1/entries/e1/recordings': () => json(recordings),
  })
  const view = renderApp({ pathname: '/entries/e1', state })
  await find()
  await waitFor(() => {
    expect(document.querySelector('.rcard') !== null || recordings.length === 0).toBe(true)
  })
  return view
}

const marks = () => [...document.querySelectorAll('mark[data-hit]')].map((mark) => mark.textContent)
const locationState = () => screen.getByTestId('location').dataset['state']

const scrollIntoView = vi.fn()
const play = vi.fn(() => Promise.resolve())

describe('031-search-highlight: entry page', () => {
  beforeEach(async () => {
    account = me
    await i18n.changeLanguage('en')
    scrollIntoView.mockClear()
    Element.prototype.scrollIntoView = scrollIntoView
    HTMLMediaElement.prototype.play = play
    HTMLMediaElement.prototype.pause = vi.fn()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-1: marks the match with its accents as written and shows the chip', async () => {
    await open('Egy hosszú költözésről szóló nap.', [])
    expect(marks()).toEqual(['költöz'])
    expect(screen.getByText('Highlight: koltoz')).toBeInTheDocument()
    expect(screen.getByTestId('entry-body')).toHaveTextContent('Egy hosszú költözésről szóló nap.')
  })

  it('AC-1: the chip is in Hungarian too', async () => {
    account = { ...me, uiLanguage: 'hu' }
    await i18n.changeLanguage('hu')
    await open('Egy hosszú költözésről szóló nap.', [])
    expect(screen.getByText('Kiemelés: koltoz')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kiemelés törlése' })).toBeInTheDocument()
  })

  it('AC-2: marks a word of a transcript and scrolls to it when only the transcript matches', async () => {
    await open('', [spoken('one költözés three four five six')])
    expect(marks()).toEqual(['költöz'])
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
    })
    expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('mark[data-hit]'))
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
  })

  it('AC-2: marks a transcript without word times too', async () => {
    await open('', [spoken('one költözés three', null)])
    expect(within(screen.getByTestId('transcript')).getByText('költöz').tagName).toBe('MARK')
  })

  it('AC-3: marks the text and every transcript, and scrolls to the first mark in page order', async () => {
    await open('A költözés napja', [
      spoken('first költözés here', null),
      spoken('second költözés and költözés again'),
    ])
    expect(marks()).toEqual(['költöz', 'költöz', 'költöz', 'költöz'])
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
    })
    expect(scrollIntoView.mock.contexts[0]).toBe(
      within(screen.getByTestId('entry-body')).getByText('költöz'),
    )
  })

  it('AC-3: scrolls only once while the entry stays open', async () => {
    const { client } = await open('A költözés napja', [])
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
    })
    await client.invalidateQueries()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('AC-4: marks every word of a query', async () => {
    await open('Elmentem a városba, aztán költöztem.', [], { highlight: 'varos koltoz' })
    expect(marks()).toEqual(['város', 'költöz'])
    expect(screen.getByText('Highlight: varos koltoz')).toBeInTheDocument()
  })

  it('AC-5: tapping a marked transcript word plays from that word', async () => {
    const user = userEvent.setup()
    await open('', [spoken('one two three four five six')], { highlight: 'thr' })
    const audio = document.querySelector('audio') as HTMLAudioElement
    let time = 0
    Object.defineProperty(audio, 'currentTime', {
      get: () => time,
      set: (value: number) => {
        time = value
      },
    })
    await user.click(within(screen.getByTestId('transcript')).getByText('thr'))
    expect(audio.currentTime).toBeCloseTo(0.4)
    expect(play).toHaveBeenCalled()
  })

  it('AC-6: the cross removes the marks and the chip and clears the state of the history entry', async () => {
    const user = userEvent.setup()
    await open('A költözés napja', [spoken('költözés', null)])
    expect(locationState()).toContain('koltoz')
    await user.click(screen.getByRole('button', { name: 'Clear highlight' }))
    expect(marks()).toEqual([])
    expect(screen.queryByText('Highlight: koltoz')).not.toBeInTheDocument()
    expect(locationState()).toBe('null')
    expect(screen.getByTestId('entry-body')).toHaveTextContent('A költözés napja')
  })

  it('AC-6: clearing the marks keeps the mark on the word the playback stopped at', async () => {
    const user = userEvent.setup()
    await open('', [spoken('one two three four five six')], { highlight: 'thr' })
    const audio = document.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'currentTime', { value: 0.45, writable: true })
    fireEvent(audio, new Event('seeked'))
    const word = () => document.querySelector('[data-w="2"]')
    await waitFor(() => {
      expect(word()).toHaveClass('w-line')
    })
    await user.click(screen.getByRole('button', { name: 'Clear highlight' }))
    expect(marks()).toEqual([])
    expect(word()).toHaveClass('w-line')
  })

  it('AC-7: no marks and no chip without search words in the state', async () => {
    await open('A költözés napja', [spoken('költözés', null)], null)
    expect(marks()).toEqual([])
    expect(screen.queryByText(/Highlight/)).not.toBeInTheDocument()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('AC-7: no chip and no scroll when nothing on the page matches', async () => {
    await open('Semmi köze hozzá', [spoken('semmi', null)])
    expect(marks()).toEqual([])
    expect(screen.queryByText(/Highlight/)).not.toBeInTheDocument()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('AC-8: links, lists and bold keep working around the marks', async () => {
    await open('**költözés** és [költözés](https://example.test)\n\n- első költözés\n- második', [])
    const body = screen.getByTestId('entry-body')
    expect(marks()).toEqual(['költöz', 'költöz', 'költöz'])
    expect(within(body).getAllByRole('listitem')).toHaveLength(2)
    const link = within(body).getByRole('link')
    expect(link).toHaveAttribute('href', 'https://example.test')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link.querySelector('mark')).not.toBeNull()
    expect(body.querySelector('strong mark')).not.toBeNull()
  })

  it('AC-9: starting a transcript edit removes the marks, and they stay away after saving', async () => {
    const user = userEvent.setup()
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json(me),
      'GET /api/v1/entries/e1': () => json(entry('A költözés napja')),
      'GET /api/v1/entries/e1/photos': () => json([]),
      'GET /api/v1/entries/e1/recordings': () => json([spoken('költözés van', null)]),
      'PATCH /api/v1/recordings/r1/transcript': () =>
        json({ ...spoken('költözés van').transcript, text: 'költözés lett', isUserEdited: true }),
    })
    renderApp({ pathname: '/entries/e1', state: { highlight: 'koltoz' } })
    await screen.findByTestId('transcript')
    expect(marks()).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Edit transcript' }))
    expect(marks()).toEqual([])
    expect(locationState()).toBe('null')
    expect(screen.queryByText('Highlight: koltoz')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('költözés lett')
    expect(marks()).toEqual([])
  })

  it('AC-9: opening the editor removes the marks from the state', async () => {
    const user = userEvent.setup()
    await open('A költözés napja', [])
    await user.click(screen.getByRole('link', { name: 'Edit' }))
    expect(locationState()).toBe('null')
  })

  it('AC-10: the address holds no search words', async () => {
    await open('A költözés napja', [])
    const probe = screen.getByTestId('location')
    expect(probe.textContent).toContain('/entries/e1')
    expect(probe.dataset['search']).toBe('')
    expect(probe.textContent).not.toContain('koltoz')
    expect(JSON.stringify(localStorage)).not.toContain('koltoz')
    expect(JSON.stringify(sessionStorage)).not.toContain('koltoz')
  })
})

describe('031-search-highlight: search results', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-1: a result opens the entry with the searched words in the navigation state', async () => {
    const user = userEvent.setup()
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json(me),
      'POST /api/v1/search': () =>
        json({
          total: 1,
          results: [
            {
              entryId: 'e1',
              entryDate: '2026-11-26',
              createdAt: '2026-11-26T19:42:00.000Z',
              source: 'text',
              snippet: 'a <mark>költöz</mark>és',
              journalId: 'j1',
              isFavourite: false,
              photoCount: 0,
              firstPhotoId: null,
            },
          ],
        }),
      'GET /api/v1/entries/e1': () => json(entry('költözés')),
      'GET /api/v1/entries/e1/photos': () => json([]),
      'GET /api/v1/entries/e1/recordings': () => json([]),
    })
    renderApp('/search')
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Search' }), {
      target: { value: 'koltoz' },
    })
    await user.click(await screen.findByRole('link', { name: /költöz/ }))
    await screen.findByTestId('entry-body')
    expect(locationState()).toContain('"highlight":"koltoz"')
    expect(screen.getByTestId('location').dataset['search']).toBe('')
  })
})

describe('031-search-highlight: marking rendered HTML', () => {
  it('AC-8: only text nodes change, and a match never crosses an element', () => {
    const { html, hits } = markHtml(
      '<p>költ<b>özés</b> a <a href="/x">költözés</a> <code>x</code></p>',
      'koltozes',
    )
    expect(hits).toBe(1)
    expect(html).toBe(
      '<p>költ<b>özés</b> a <a href="/x"><mark data-hit="">költözés</mark></a> <code>x</code></p>',
    )
  })

  it('AC-4: marks several words and leaves the HTML alone without a match or a query', () => {
    expect(markHtml('<p>ab cd ab</p>', 'ab cd').hits).toBe(3)
    const plain = '<p>nothing</p>'
    expect(markHtml(plain, 'zz')).toEqual({ html: plain, hits: 0 })
    expect(markHtml(plain, undefined)).toEqual({ html: plain, hits: 0 })
  })

  it('AC-2: marks a transcript with 20000 words and many matches', () => {
    const text = 'ab '.repeat(20000)
    const ranges = findMatches(text, 'ab')
    let at = 0
    const words = Array.from({ length: 20000 }, () => {
      const word = markedSlice(text, at, at + 2, ranges)
      at += 3
      return word
    })
    const marked = words.flat().filter((word) => isValidElement(word) && word.type === 'mark')
    expect(marked).toHaveLength(20000)
  })
})
