import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { entryBody, recording } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const words = {
  en: ['Rough', 'Low', 'Okay', 'Good', 'Great'],
  hu: ['Nehéz', 'Borongós', 'Rendben', 'Jó', 'Nagyszerű'],
}

const signedIn = (language: 'en' | 'hu' = 'en') => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json({ ...me, uiLanguage: language }),
})

const entry = (mood: number | null = null) => ({ ...entryBody, mood })

const item = (overrides: object = {}) => ({
  id: 'e1',
  entryDate: '2026-11-26',
  createdAt: '2026-11-26T19:42:00.000Z',
  excerpt: 'A walk by the river',
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  journalId: 'j1',
  isFavourite: false,
  promptText: null,
  photoCount: 0,
  firstPhotoId: null,
  mood: null,
  ...overrides,
})

const patches = (calls: { key: string; body: unknown }[]) =>
  calls.filter((call) => call.key.startsWith('PATCH')).map((call) => call.body)

const entryRoutes = (mood: number | null = null) => ({
  'GET /api/v1/entries/e1': () => json(entry(mood)),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
})

describe('013-mood: writer', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  for (const language of ['en', 'hu'] as const) {
    it(`AC-4: the writer offers five labelled faces in ${language}, none picked`, async () => {
      await i18n.changeLanguage(language)
      stubApi(signedIn(language))
      renderApp('/write')
      const group = await screen.findByRole('radiogroup', {
        name: language === 'en' ? 'Mood' : 'Hangulat',
      })
      expect(screen.getByText(language === 'en' ? 'optional' : 'nem kötelező')).toBeInTheDocument()
      const radios = within(group).getAllByRole('radio')
      expect(radios.map((radio) => radio.parentElement?.textContent)).toEqual(words[language])
      for (const radio of radios) expect(radio).not.toBeChecked()
    })
  }

  it('AC-5: a mood picked on a new draft travels with the first save', async () => {
    const calls = stubApi({
      ...signedIn(),
      'POST /api/v1/entries': () => json({ ...entry(4), bodyMd: 'a run' }, 201),
      'GET /api/v1/entries/e1': () => json({ ...entry(4), bodyMd: 'a run' }),
    })
    const user = userEvent.setup()
    renderApp('/write')
    await user.click(await screen.findByRole('radio', { name: 'Good' }))
    await user.type(screen.getByLabelText('Entry text'), 'a run')
    await waitFor(
      () => {
        expect(calls.find((call) => call.key === 'POST /api/v1/entries')?.body).toMatchObject({
          bodyMd: 'a run',
          mood: 4,
        })
      },
      { timeout: 3000 },
    )
  })

  it('AC-5: a mood without any text creates nothing when the user leaves', async () => {
    const calls = stubApi(signedIn())
    const user = userEvent.setup()
    renderApp(['/', '/write'])
    await user.click(await screen.findByRole('radio', { name: 'Good' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(calls.some((call) => call.key === 'POST /api/v1/entries')).toBe(false)
  })

  it('AC-6: on an existing entry a pick saves at once, picking it again saves null', async () => {
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entry(null)),
      'PATCH /api/v1/entries/e1': () => json(entry(2)),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1/edit')
    const low = await screen.findByRole('radio', { name: 'Low' })
    await user.click(low)
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ mood: 2 }])
    })
    expect(low).toBeChecked()
    await user.click(low)
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ mood: 2 }, { mood: null }])
    })
    expect(low).not.toBeChecked()
  })

  it('AC-6: Space on the selected face clears it too', async () => {
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entry(3)),
      'PATCH /api/v1/entries/e1': () => json(entry(null)),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1/edit')
    const okay = await screen.findByRole('radio', { name: 'Okay' })
    expect(okay).toBeChecked()
    okay.focus()
    await user.keyboard(' ')
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ mood: null }])
    })
  })
})

describe('013-mood: entry page', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-7: right after a recording the card asks how the user feels, above the recordings', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(null) })
    renderApp({ pathname: '/entries/e1', state: { askMood: true } })
    const card = await screen.findByRole('region', { name: 'How are you feeling?' })
    expect(
      within(card).getByRole('heading', { level: 2, name: 'How are you feeling?' }),
    ).toBeInTheDocument()
    expect(within(card).getAllByRole('radio')).toHaveLength(5)
    expect(within(card).getByRole('button', { name: 'Not now' })).toBeInTheDocument()
    const cardBox = card.compareDocumentPosition(await screen.findByText('Recordings'))
    expect(cardBox & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('AC-8: picking a face saves it, closes the card and the chip shows it', async () => {
    let saved: number | null = null
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entry(saved)),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
      'PATCH /api/v1/entries/e1': () => {
        saved = 2
        return json(entry(2))
      },
    })
    const user = userEvent.setup()
    renderApp({ pathname: '/entries/e1', state: { askMood: true } })
    await user.click(await screen.findByRole('radio', { name: 'Low' }))
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'How are you feeling?' })).not.toBeInTheDocument()
    })
    expect(patches(calls)).toEqual([{ mood: 2 }])
    expect(screen.getByRole('button', { name: 'Mood: Low. Change' })).toHaveTextContent('Low')
  })

  it('AC-8: Not now closes the card and saves nothing', async () => {
    const calls = stubApi({ ...signedIn(), ...entryRoutes(null) })
    const user = userEvent.setup()
    renderApp({ pathname: '/entries/e1', state: { askMood: true } })
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('region', { name: 'How are you feeling?' })).not.toBeInTheDocument()
    expect(patches(calls)).toEqual([])
    expect(screen.getByRole('button', { name: 'Add a mood' })).toBeInTheDocument()
  })

  it('AC-9: the flag leaves the history at once, so a reload or Back shows no card', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(null) })
    const first = renderApp({ pathname: '/entries/e1', state: { askMood: true } })
    await screen.findByRole('region', { name: 'How are you feeling?' })
    await waitFor(() => {
      expect(screen.getByTestId('location').dataset['state']).toBe('null')
    })
    first.unmount()
    renderApp('/entries/e1')
    await screen.findByRole('button', { name: 'Add a mood' })
    expect(screen.queryByRole('region', { name: 'How are you feeling?' })).not.toBeInTheDocument()
  })

  it('AC-9: an entry that already has a mood shows no card even after a recording', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(4) })
    renderApp({ pathname: '/entries/e1', state: { askMood: true } })
    await screen.findByRole('button', { name: 'Mood: Good. Change' })
    expect(screen.queryByRole('region', { name: 'How are you feeling?' })).not.toBeInTheDocument()
  })

  it('AC-10: the chip shows the face and word, or a dashed add chip, next to the date button', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(4) })
    const first = renderApp('/entries/e1')
    const chip = await screen.findByRole('button', { name: 'Mood: Good. Change' })
    expect(chip).toHaveTextContent('Good')
    expect(chip.querySelector('svg.fc.tint')).not.toBeNull()
    expect(chip.parentElement).toContainElement(screen.getByRole('button', { name: 'Change date' }))
    first.unmount()

    stubApi({ ...signedIn(), ...entryRoutes(null) })
    renderApp('/entries/e1')
    const add = await screen.findByRole('button', { name: 'Add a mood' })
    expect(add).toHaveTextContent('Mood')
    expect(add).toHaveClass('addm')
  })

  it('AC-11: the chip opens the picker card titled Mood, a pick saves and closes, the same pick clears', async () => {
    let saved: number | null = 4
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entry(saved)),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
      'PATCH /api/v1/entries/e1': () => json(entry(saved)),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')
    await user.click(await screen.findByRole('button', { name: 'Mood: Good. Change' }))
    const card = screen.getByRole('region', { name: 'Mood' })
    expect(within(card).getByRole('radio', { name: 'Good' })).toBeChecked()

    saved = null
    await user.click(within(card).getByRole('radio', { name: 'Good' }))
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ mood: null }])
    })
    expect(await screen.findByRole('button', { name: 'Add a mood' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Mood' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add a mood' }))
    await user.click(
      within(screen.getByRole('region', { name: 'Mood' })).getByRole('button', { name: 'Close' }),
    )
    expect(screen.queryByRole('region', { name: 'Mood' })).not.toBeInTheDocument()
  })

  it('AC-11: a failed save keeps the card open and says so', async () => {
    stubApi({
      ...signedIn(),
      ...entryRoutes(null),
      'PATCH /api/v1/entries/e1': () => json({ error: { code: 'x', message: 'x' } }, 500),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')
    await user.click(await screen.findByRole('button', { name: 'Add a mood' }))
    await user.click(screen.getByRole('radio', { name: 'Great' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.')
    expect(screen.getByRole('region', { name: 'Mood' })).toBeInTheDocument()
  })
})

describe('013-mood: timeline', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const timelineRoute = 'GET /api/v1/entries?limit=30'

  it('AC-12: each card shows a dot, the small face and the word after the time, nothing for none', async () => {
    stubApi({
      ...signedIn(),
      [timelineRoute]: () =>
        json({
          items: [1, 2, 3, 4, 5, null].map((mood, index) =>
            item({ id: `e${String(index)}`, excerpt: `entry ${String(index)}`, mood }),
          ),
          nextCursor: null,
          total: null,
        }),
    })
    renderApp('/timeline')
    const cards = await screen.findAllByRole('link', { name: /entry \d/ })
    expect(cards).toHaveLength(6)
    cards.slice(0, 5).forEach((card, index) => {
      const mark = card.querySelector('.mm') as HTMLElement
      expect(mark).toHaveTextContent(`Mood: ${words.en[index] ?? ''}`)
      expect(mark.querySelector('svg.fc.tint')).not.toBeNull()
      expect(card.querySelector('.sep')).toHaveTextContent('·')
    })
    expect(cards[5]?.querySelector('.mm')).toBeNull()
    expect(cards[5]?.querySelector('.sep')).toBeNull()
  })

  it('AC-12: the Hungarian words show on the cards', async () => {
    await i18n.changeLanguage('hu')
    stubApi({
      ...signedIn('hu'),
      [timelineRoute]: () => json({ items: [item({ mood: 5 })], nextCursor: null, total: null }),
    })
    renderApp('/timeline')
    expect(await screen.findByText('Nagyszerű')).toBeInTheDocument()
    expect(screen.getByText('Hangulat:', { exact: false })).toHaveClass('visually-hidden')
  })

  it('AC-13: a mood changed on the entry page reloads the timeline', async () => {
    let timelineCalls = 0
    stubApi({
      ...signedIn(),
      [timelineRoute]: () => {
        timelineCalls += 1
        return json({
          items: [item({ mood: timelineCalls > 1 ? 5 : null })],
          nextCursor: null,
          total: null,
        })
      },
      ...entryRoutes(null),
      'PATCH /api/v1/entries/e1': () => json(entry(5)),
    })
    const user = userEvent.setup()
    renderApp('/timeline')
    await user.click(await screen.findByText('A walk by the river'))
    await user.click(await screen.findByRole('button', { name: 'Add a mood' }))
    await user.click(screen.getByRole('radio', { name: 'Great' }))
    await user.click(await screen.findByRole('link', { name: 'Back' }))
    expect(await screen.findByText('Great')).toBeInTheDocument()
    expect(timelineCalls).toBeGreaterThan(1)
  })
})

describe('013-mood: picker and colours', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-15: the picker is a radio group named Mood, each face is named by its word, arrows move the pick', async () => {
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entry(3)),
      'PATCH /api/v1/entries/e1': () => json(entry(4)),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1/edit')
    const group = await screen.findByRole('radiogroup', { name: 'Mood' })
    const radios = within(group).getAllByRole('radio')
    expect(radios.map((radio) => radio.getAttribute('value'))).toEqual(['1', '2', '3', '4', '5'])
    expect(screen.getByRole('radio', { name: 'Okay' })).toBeChecked()
    screen.getByRole('radio', { name: 'Okay' }).focus()
    await act(async () => {
      await user.keyboard('{ArrowRight}')
    })
    await waitFor(() => {
      expect(patches(calls)).toEqual([{ mood: 4 }])
    })
  })

  const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8')

  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    return css.slice(start, css.indexOf('}', start))
  }

  const tokens = (text: string): Record<string, string> => {
    const found: Record<string, string> = {}
    for (const [, name = '', value = ''] of text.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)) {
      found[name] = value
    }
    return found
  }

  const darkTokens = tokens(block(':root'))
  const lightTokens = tokens(block(":root[data-theme='light']"))

  const channel = (value: number) => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  }
  const rgb = (hex: string) =>
    [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = rgb(hex).map(channel)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: string, b: string) => {
    const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (high + 0.05) / (low + 0.05)
  }
  const hue = (hex: string) => {
    const [r = 0, g = 0, b = 0] = rgb(hex).map((value) => value / 255)
    const max = Math.max(r, g, b)
    const spread = max - Math.min(r, g, b)
    if (spread === 0) return 0
    const raw =
      max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4
    return (raw * 60 + 360) % 360
  }

  it.each([
    ['dark', darkTokens],
    ['light', lightTokens],
  ])(
    'AC-14: every %s face colour has 3:1 against the surfaces it sits on and none is red',
    (_name, set) => {
      for (const mood of [1, 2, 3, 4, 5]) {
        const colour = set[`mood-${String(mood)}`] ?? ''
        expect(colour, `mood-${String(mood)}`).toMatch(/^#/)
        for (const surface of ['surface', 'surface2', 'bg']) {
          expect(
            contrast(colour, set[surface] ?? ''),
            `${colour} on ${surface}`,
          ).toBeGreaterThanOrEqual(3)
        }
        const degrees = hue(colour)
        expect(degrees > 15 && degrees < 345, `${colour} hue ${String(degrees)}`).toBe(true)
      }
    },
  )

  it('AC-14: the light tokens apply for a chosen light theme and for a light system', () => {
    expect(css).toContain(
      "@media (prefers-color-scheme: light) {\n  :root:not([data-theme='dark'])",
    )
    expect(lightTokens['mood-1']).toBe('#4a5aa8')
    expect(darkTokens['mood-5']).toBe('#f6c35c')
  })
})
