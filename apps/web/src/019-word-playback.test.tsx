import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentWordIndex, splitWords } from '@nightjar/shared/words'
import './i18n/index.ts'
import { entryBody, recording } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const text = 'one two three four five six'
const times = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100]

const timed = (overrides: object = {}, wordTimes: number[] | null = times, body = text) =>
  recording({
    transcript: { ...recording().transcript, text: body, wordTimes },
    ...overrides,
  })

const signedIn = {
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(me),
  'GET /api/v1/entries/e1': () => json(entryBody),
  'GET /api/v1/entries/e1/photos': () => json([]),
}

const play = vi.fn(() => Promise.resolve())
const pause = vi.fn()
const scrollBy = vi.fn()

/** Makes an audio element look like it plays at a given time, without playing anything. */
function drive(audio: HTMLAudioElement) {
  const state = { time: 0, paused: true, ended: false }
  Object.defineProperty(audio, 'currentTime', {
    get: () => state.time,
    set: (value: number) => {
      state.time = value
    },
    configurable: true,
  })
  Object.defineProperty(audio, 'paused', { get: () => state.paused, configurable: true })
  Object.defineProperty(audio, 'ended', { get: () => state.ended, configurable: true })
  return {
    state,
    at: (seconds: number, event: 'timeupdate' | 'seeked' = 'timeupdate') => {
      act(() => {
        state.time = seconds
        audio.dispatchEvent(new Event(event))
      })
    },
    play: () => {
      act(() => {
        state.paused = false
        audio.dispatchEvent(new Event('play'))
      })
    },
    pause: () => {
      act(() => {
        state.paused = true
        audio.dispatchEvent(new Event('pause'))
      })
    },
    end: () => {
      act(() => {
        state.ended = true
        state.paused = true
        audio.dispatchEvent(new Event('ended'))
      })
    },
  }
}

const marked = (className: string) =>
  [...document.querySelectorAll(`.${className}`)].map((element) => element.textContent)

const open = async (items: object[]) => {
  stubApi({ ...signedIn, 'GET /api/v1/entries/e1/recordings': () => json(items) })
  renderApp('/entries/e1')
  await screen.findAllByTestId('transcript')
  return [...document.querySelectorAll('audio')]
}

describe('019-word-playback: the entry page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    HTMLMediaElement.prototype.play = play
    HTMLMediaElement.prototype.pause = pause
    play.mockClear()
    pause.mockClear()
    scrollBy.mockClear()
    window.scrollBy = scrollBy
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-12: the word being spoken, and only it, is marked, the mark moves, and it is gone at the end', async () => {
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.85)
    expect(marked('w-now')).toEqual(['five'])
    player.at(1.05)
    expect(marked('w-now')).toEqual(['six'])
    expect(marked('w-line')).toEqual([])
    player.end()
    expect(marked('w-now')).toEqual([])
    expect(marked('w-line')).toEqual([])
  })

  it('AC-12: the current word is the last one that started, so it stays through a pause between words', () => {
    expect(currentWordIndex(times, -1)).toBe(-1)
    expect(currentWordIndex(times, 0)).toBe(0)
    expect(currentWordIndex(times, 150)).toBe(0)
    expect(currentWordIndex(times, 200)).toBe(1)
    expect(currentWordIndex(times, 99_999)).toBe(5)
    expect(currentWordIndex([], 5)).toBe(-1)
    expect(splitWords('  a  b\nc ').map((word) => word.text)).toEqual(['a', 'b', 'c'])
  })

  it('AC-13: paused mid-way a thin line stays under the word, and it moves when the slider moves', async () => {
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.85)
    player.pause()
    expect(marked('w-line')).toEqual(['five'])
    expect(marked('w-now')).toEqual([])
    player.at(0.25, 'seeked')
    expect(marked('w-line')).toEqual(['two'])
  })

  it('AC-14: tapping a word seeks to its start and plays, also from paused', async () => {
    const wordTimes = [0, 100, 200, 300, 9200, 9500, 9600, 9900, 10_000, 10_100, 10_200, 10_300]
    const [audio] = await open([timed({}, wordTimes)])
    const player = drive(audio as HTMLAudioElement)
    await userEvent.click(screen.getByText('three'))
    expect(player.state.time).toBe(9.2)
    expect(play).toHaveBeenCalledTimes(1)
    expect(screen.getByText('0:09')).toBeInTheDocument()
    await userEvent.click(screen.getByText('two'))
    expect(player.state.time).toBe(0.2)
    expect(play).toHaveBeenCalledTimes(2)
  })

  it('AC-14: a click that ends a text selection does not seek', async () => {
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    const paragraph = screen.getByTestId('transcript')
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'two three',
      anchorNode: paragraph.firstChild,
    } as unknown as Selection)
    await userEvent.click(screen.getByText('three'))
    expect(player.state.time).toBe(0)
    expect(play).not.toHaveBeenCalled()
  })

  it('AC-14: on a screen with a mouse, hovering a word shows its start time', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('hover: hover'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    await open([
      timed({}, [0, 100, 200, 300, 65_000, 65_100, 65_200, 65_300, 65_400, 65_500, 65_600, 65_700]),
    ])
    await userEvent.hover(screen.getByText('three'))
    expect(screen.getByText('1:05')).toBeInTheDocument()
  })

  it('AC-15: starting a second recording pauses the first, which keeps its place and its line', async () => {
    const [first, second] = await open([timed(), timed({ id: 'r2' })])
    const one = drive(first as HTMLAudioElement)
    drive(second as HTMLAudioElement)
    one.play()
    one.at(0.85)
    pause.mockClear()
    fireEvent(second as HTMLAudioElement, new Event('play'))
    expect(pause).toHaveBeenCalledTimes(1)
    one.pause()
    expect(one.state.time).toBe(0.85)
    expect(
      within(
        document.querySelectorAll<HTMLElement>('[data-testid="recording-card"]')[0] as HTMLElement,
      ).getByText('five'),
    ).toHaveClass('w-line')
  })

  it('AC-16: following scrolls the spoken word into view, a user scroll stops it and shows the pill, the pill brings it back', async () => {
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const index = Number(this.dataset['w'] ?? -1)
      const top = index >= 3 ? 1500 : 100
      return {
        top,
        bottom: top + 20,
        left: 0,
        right: 10,
        width: 10,
        height: 20,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }
    })
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.65)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Back to playback' })).not.toBeInTheDocument()

    act(() => {
      window.dispatchEvent(new WheelEvent('wheel'))
    })
    player.at(0.85)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    const pill = await screen.findByRole('button', { name: 'Back to playback' })
    expect(document.activeElement).not.toBe(pill)
    await userEvent.click(pill)
    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Back to playback' })).not.toBeInTheDocument()
    player.at(1.05)
    expect(scrollBy).toHaveBeenCalledTimes(3)

    act(() => {
      window.dispatchEvent(new TouchEvent('touchmove'))
    })
    await screen.findByRole('button', { name: 'Back to playback' })
    player.pause()
    expect(screen.queryByRole('button', { name: 'Back to playback' })).not.toBeInTheDocument()
  })

  it('AC-16: dragging the seek slider is not a user scroll, so following goes on', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const top = Number(this.dataset['w'] ?? -1) >= 3 ? 1500 : 100
      return {
        top,
        bottom: top + 20,
        left: 0,
        right: 10,
        width: 10,
        height: 20,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }
    })
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.65)
    act(() => {
      screen.getByRole('slider').dispatchEvent(new TouchEvent('touchmove', { bubbles: true }))
    })
    player.at(0.85)
    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Back to playback' })).not.toBeInTheDocument()
  })

  it('AC-16: with reduced motion the scroll is instant', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const top = Number(this.dataset['w'] ?? -1) >= 3 ? 1500 : 100
      return {
        top,
        bottom: top + 20,
        left: 0,
        right: 10,
        width: 10,
        height: 20,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }
    })
    const [audio] = await open([timed()])
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.65)
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
  })

  it('AC-17: a transcript without times plays as today: no spans, no seeking, and the menu says transcribing again adds them', async () => {
    stubApi({
      ...signedIn,
      'GET /api/v1/entries/e1/recordings': () => json([timed({}, null)]),
      'GET /api/v1/transcription': () =>
        json({ state: 'ready', engine: { id: 'fake', kind: 'local' } }),
    })
    renderApp('/entries/e1')
    await screen.findByTestId('transcript')
    expect(document.querySelectorAll('[data-w]')).toHaveLength(0)
    expect(screen.getByTestId('transcript')).not.toHaveClass('timed')
    await userEvent.click(screen.getByRole('button', { name: 'Recording actions' }))
    expect(
      await screen.findByText('In the new transcript, playback follows the words too.'),
    ).toBeInTheDocument()
  })

  it('AC-17: a timed transcript has no such line in the menu', async () => {
    stubApi({
      ...signedIn,
      'GET /api/v1/entries/e1/recordings': () => json([timed()]),
      'GET /api/v1/transcription': () =>
        json({ state: 'ready', engine: { id: 'fake', kind: 'local' } }),
    })
    renderApp('/entries/e1')
    await screen.findByTestId('transcript')
    await userEvent.click(screen.getByRole('button', { name: 'Recording actions' }))
    await screen.findByRole('menuitem', { name: 'Transcribe again' })
    expect(
      screen.queryByText('In the new transcript, playback follows the words too.'),
    ).not.toBeInTheDocument()
  })

  it('AC-18: after saving an edit the new word is marked from the times in the answer', async () => {
    const edited = 'one two three FOUR five six'
    stubApi({
      ...signedIn,
      'GET /api/v1/entries/e1/recordings': () => json([timed()]),
      'PATCH /api/v1/recordings/r1/transcript': () =>
        json({
          ...timed().transcript,
          text: edited,
          isUserEdited: true,
          wordTimes: times,
          updatedAt: '2026-11-26T19:50:00.000Z',
        }),
    })
    renderApp('/entries/e1')
    await screen.findByTestId('transcript')
    await userEvent.click(screen.getByRole('button', { name: 'Edit transcript' }))
    const box = await screen.findByRole('textbox', { name: 'Edit transcript' })
    await userEvent.clear(box)
    await userEvent.type(box, edited)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.getByTestId('transcript')).toHaveTextContent(edited)
    })
    const player = drive(document.querySelector('audio') as HTMLAudioElement)
    player.play()
    player.at(0.65)
    expect(marked('w-now')).toEqual(['FOUR'])
    player.at(0.85)
    expect(marked('w-now')).toEqual(['five'])
  })

  it('AC-19: no word is a Tab stop, the text is exactly the transcript, nothing announces the mark, and the pill is a button that does not take focus', async () => {
    const body = 'one  two\nthree four five six'
    const [audio] = await open([timed({}, times, body)])
    const paragraph = screen.getByTestId('transcript')
    expect(paragraph.textContent).toBe(body)
    for (const word of paragraph.querySelectorAll('[data-w]')) {
      expect(word.getAttribute('tabindex')).toBeNull()
      expect(word.tagName).toBe('SPAN')
    }
    const player = drive(audio as HTMLAudioElement)
    player.play()
    player.at(0.85)
    expect(paragraph.querySelector('[aria-current], [aria-live]')).toBeNull()
    expect(paragraph.closest('[aria-live]')).toBeNull()
    expect(paragraph.textContent).toBe(body)
  })

  it('AC-20: a 25,000 word transcript with times is under 700 KB and its words are built once while the mark moves', async () => {
    const count = 25_000
    const body = Array.from({ length: count }, (_, index) => `w${String(index)}`).join(' ')
    const spans = Array.from({ length: count }, (_, index) => [
      index * 430,
      index * 430 + 400,
    ]).flat()
    expect(JSON.stringify([timed({}, spans, body)]).length).toBeLessThan(700_000)
    const [audio] = await open([timed({}, spans, body)])
    const before = document.querySelector('[data-w="10"]')
    expect(document.querySelectorAll('[data-w]')).toHaveLength(count)
    const player = drive(audio as HTMLAudioElement)
    player.play()
    for (const second of [1, 2, 3, 4]) player.at(second)
    expect(document.querySelector('[data-w="10"]')).toBe(before)
    expect(marked('w-now')).toEqual(['w9'])
  }, 60_000)
})
