import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promptLibrary } from '@nightjar/shared/prompts'
import './i18n/index.ts'
import { en } from './i18n/en.ts'
import { hu } from './i18n/hu.ts'
import {
  FakeMediaRecorder,
  FakeXhr,
  entryBody,
  installRecorderFakes,
  installXhrFake,
  recording,
} from './test-browser.ts'
import { apiError, json, me, renderApp, stubApi, uploadRoutes } from './test-utils.tsx'

const question = 'Mi volt ma a legjobb öt perc?'
const day = '2026-11-26'
const evening = '2026-11-26T20:14:00Z'
const promptUrl = `GET /api/v1/me/prompt?date=${day}`
const generic = 'Valami hiba történt. Próbáld újra.'

const dora = {
  ...me,
  name: 'Dóra',
  uiLanguage: 'hu',
  lookbacks: false,
  dailyPrompt: true,
  isAdmin: false,
}

const signedIn = (user: object = dora) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(user),
})

const emptyDay = () => json({ items: [], nextCursor: null, total: null })

const homeRoutes = (user: object = dora, text: string | null = question) => ({
  ...signedIn(user),
  [`GET /api/v1/entries?date=${day}`]: emptyDay,
  [promptUrl]: () => json({ text }),
})

const h1 = () => screen.getByRole('heading', { level: 1 })

describe('028-prompts: Ma', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(evening))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-12: the evening hello keeps the name, the question is the heading and the buttons answer it', async () => {
    stubApi(homeRoutes())
    renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: question })).toBeInTheDocument()
    expect(screen.getByText('Jó estét, Dóra! A mai kérdés:')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Másik kérdés' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kérdés nélkül' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Válasz hanggal' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Válasz írásban' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Hangfájl feltöltése' })).toBeInTheDocument()
  })

  it.each([
    ['2026-11-26T06:40:00Z', 'Jó reggelt, Dóra! A mai kérdés:'],
    ['2026-11-26T12:00:00Z', 'Jó napot, Dóra! A mai kérdés:'],
  ])('AC-12: at %s the hello is "%s" with the same question', async (moment, hello) => {
    vi.setSystemTime(new Date(moment))
    stubApi(homeRoutes())
    renderApp('/')
    expect(await screen.findByText(hello)).toBeInTheDocument()
    expect(h1()).toHaveTextContent(question)
  })

  it('AC-13: "Kérdés nélkül" saves the day, shows the 0.7.2 greeting and moves focus to the heading', async () => {
    const calls = stubApi({
      ...homeRoutes(),
      'POST /api/v1/me/prompt/dismiss': () => new Response(null, { status: 204 }),
    })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Kérdés nélkül' }))
    expect(await screen.findByText('Jó estét, Dóra! Milyen volt a napod?')).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'POST /api/v1/me/prompt/dismiss')?.body).toEqual({
      date: day,
    })
    expect(screen.getByRole('link', { name: 'Felvétel indítása' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Inkább írok' })).toBeInTheDocument()
    expect(h1()).toHaveFocus()
  })

  it('AC-13: with the switch off Ma shows the 0.7.2 greeting and asks for no question', async () => {
    const calls = stubApi(homeRoutes({ ...dora, dailyPrompt: false }))
    renderApp('/')
    expect(await screen.findByText('Jó estét, Dóra! Milyen volt a napod?')).toBeInTheDocument()
    expect(calls.some((call) => call.key.includes('/me/prompt'))).toBe(false)
  })

  it('AC-13: a day without a question (answered) shows the 0.7.2 greeting', async () => {
    stubApi(homeRoutes(dora, null))
    renderApp('/')
    expect(await screen.findByText('Jó estét, Dóra! Milyen volt a napod?')).toBeInTheDocument()
  })

  it('AC-14: "Másik kérdés" swaps the question in place', async () => {
    const calls = stubApi({
      ...homeRoutes(),
      'POST /api/v1/me/prompt/next': () => json({ text: 'Mi lepett meg ma?' }),
    })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Másik kérdés' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Mi lepett meg ma?' }),
    ).toBeVisible()
    expect(calls.find((call) => call.key === 'POST /api/v1/me/prompt/next')?.body).toEqual({
      date: day,
    })
  })

  it('AC-14: when "Másik kérdés" fails the old question stays and the error shows', async () => {
    stubApi({
      ...homeRoutes(),
      'POST /api/v1/me/prompt/next': () => apiError(500, 'internal_error'),
    })
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Másik kérdés' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(generic)
    expect(h1()).toHaveTextContent(question)
  })

  it('AC-14: when the question request fails Ma shows the 0.7.2 greeting and no error', async () => {
    stubApi({ ...homeRoutes(), [promptUrl]: () => apiError(500, 'internal_error') })
    renderApp('/')
    expect(await screen.findByText('Jó estét, Dóra! Milyen volt a napod?')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AC-14: while the question is pending past 200 ms a skeleton holds the greeting place', async () => {
    let answer: (response: Response) => void = () => undefined
    stubApi({
      ...homeRoutes(),
      [promptUrl]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    })
    renderApp('/')
    await screen.findByRole('link', { name: 'Felvétel indítása' })
    expect(document.querySelector('.greet-sk')).toBeNull()
    await waitFor(() => {
      expect(document.querySelector('.greet-sk')).not.toBeNull()
    })
    expect(screen.getByRole('heading', { level: 1, name: 'Betöltés…' })).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('status', { name: '' })
        .filter((node) => node.textContent === 'Betöltés…'),
    ).toHaveLength(1)
    act(() => {
      answer(json({ text: question }))
    })
    expect(await screen.findByRole('heading', { level: 1, name: question })).toBeVisible()
    expect(document.querySelector('.greet-sk')).toBeNull()
  })

  it('AC-15: "Válasz írásban" opens the writer with the question', async () => {
    stubApi(homeRoutes())
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Válasz írásban' }))
    expect(await screen.findByRole('heading', { name: 'Új bejegyzés' })).toBeInTheDocument()
    expect((await screen.findByText('A mai kérdés')).closest('.pline')).toHaveTextContent(question)
  })

  it('AC-17: "Válasz hanggal" opens the recorder with the question', async () => {
    installXhrFake()
    installRecorderFakes()
    stubApi(homeRoutes())
    renderApp('/')
    await userEvent.click(await screen.findByRole('link', { name: 'Válasz hanggal' }))
    expect((await screen.findByText('A mai kérdés')).closest('.precq')).toHaveTextContent(question)
  })
})

describe('028-prompts: answering', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(evening))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const withQuestion = (path: string) => ({ pathname: path, state: { prompt: question } })
  const savedEntry = (overrides: object = {}) => ({ ...entryBody, bodyMd: 'szia', ...overrides })
  const entryRoutes = (entry: object) => ({
    'GET /api/v1/entries/e1': () => json(entry),
    'GET /api/v1/entries/e1/recordings': () => json([]),
    'GET /api/v1/entries/e1/photos': () => json([]),
  })
  const writerRoutes = (extra: Record<string, () => Response | Promise<Response>> = {}) => ({
    ...signedIn(),
    [promptUrl]: () => json({ text: question }),
    ...extra,
  })
  const posted = (calls: { key: string }[]) =>
    calls.some((call) => call.key === 'POST /api/v1/entries')
  const textLabel = 'A bejegyzés szövege'

  it('AC-15: the writer shows the question above the text and sends it with the first save', async () => {
    const calls = stubApi(
      writerRoutes({
        'POST /api/v1/entries': () => json(savedEntry({ promptText: question }), 201),
        ...entryRoutes(savedEntry({ promptText: question })),
      }),
    )
    renderApp(withQuestion('/write'))
    const line = await screen.findByText('A mai kérdés')
    expect(line.closest('.pline')).toHaveTextContent(question)
    expect(screen.getByRole('button', { name: 'Kérdés eltávolítása' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(textLabel), { target: { value: 'szia' } })
    await waitFor(
      () => {
        expect(posted(calls)).toBe(true)
      },
      { timeout: 3000 },
    )
    expect(calls.find((call) => call.key === 'POST /api/v1/entries')?.body).toMatchObject({
      bodyMd: 'szia',
      promptText: question,
    })
  })

  it('AC-15: the entry page shows the question as a line above the text, read as "Kérdés: …"', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(savedEntry({ promptText: question })) })
    renderApp('/entries/e1')
    const line = await screen.findByText(question)
    expect(line.closest('.pask')).toHaveTextContent(`Kérdés: ${question}`)
    expect(line.closest('.pask')?.compareDocumentPosition(screen.getByTestId('entry-body'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('AC-15: an entry without a question shows no line', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(savedEntry()) })
    renderApp('/entries/e1')
    await screen.findByTestId('entry-body')
    expect(document.querySelector('.pask')).toBeNull()
  })

  it('AC-16: × before the first save removes the line and sends no question', async () => {
    const calls = stubApi(
      writerRoutes({
        'POST /api/v1/entries': () => json(savedEntry(), 201),
        ...entryRoutes(savedEntry()),
      }),
    )
    renderApp(withQuestion('/write'))
    await userEvent.click(await screen.findByRole('button', { name: 'Kérdés eltávolítása' }))
    expect(screen.queryByText('A mai kérdés')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(textLabel), { target: { value: 'szia' } })
    await waitFor(
      () => {
        expect(posted(calls)).toBe(true)
      },
      { timeout: 3000 },
    )
    expect(calls.find((call) => call.key === 'POST /api/v1/entries')?.body).not.toHaveProperty(
      'promptText',
    )
    expect(calls.some((call) => call.key === 'PATCH /api/v1/entries/e1')).toBe(false)
  })

  it('AC-16: × after the first save clears the question on the entry', async () => {
    const calls = stubApi(
      writerRoutes({
        'POST /api/v1/entries': () => json(savedEntry({ promptText: question }), 201),
        'PATCH /api/v1/entries/e1': () => json(savedEntry()),
        ...entryRoutes(savedEntry({ promptText: question })),
      }),
    )
    renderApp(withQuestion('/write'))
    fireEvent.change(await screen.findByLabelText(textLabel), { target: { value: 'szia' } })
    await screen.findByText(/^Mentve/, undefined, { timeout: 3000 })
    await userEvent.click(screen.getByRole('button', { name: 'Kérdés eltávolítása' }))
    await waitFor(() => {
      expect(calls.some((call) => call.key === 'PATCH /api/v1/entries/e1')).toBe(true)
    })
    expect(calls.find((call) => call.key === 'PATCH /api/v1/entries/e1')?.body).toEqual({
      promptText: null,
    })
    expect(screen.queryByText('A mai kérdés')).not.toBeInTheDocument()
  })

  it('AC-16: the writer opened without a question shows no line', async () => {
    stubApi(signedIn())
    renderApp('/write')
    await screen.findByLabelText(textLabel)
    expect(document.querySelector('.pline')).toBeNull()
  })

  it('AC-16: editing an entry without a question shows no line', async () => {
    stubApi({ ...signedIn(), ...entryRoutes(savedEntry()) })
    renderApp('/entries/e1/edit')
    await screen.findByLabelText(textLabel)
    expect(document.querySelector('.pline')).toBeNull()
  })

  it('AC-16: "Inkább írok" from the 0.7.2 greeting opens the writer without a line', async () => {
    stubApi(homeRoutes({ ...dora, dailyPrompt: false }))
    renderApp('/')
    await userEvent.click(await screen.findByRole('button', { name: 'Inkább írok' }))
    await screen.findByLabelText(textLabel)
    expect(document.querySelector('.pline')).toBeNull()
  })

  describe('recorder', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance', 'Date'] })
      vi.setSystemTime(new Date(evening))
      installXhrFake()
      installRecorderFakes()
    })

    const recorderRoutes = {
      ...signedIn(),
      ...uploadRoutes(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
    }

    const stopRecording = async () => {
      await waitFor(() => {
        expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
      })
      await userEvent.click(screen.getByRole('button', { name: 'Leállítás' }))
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(1)
      })
    }

    it('AC-17: the recorder shows the question above the timer and the upload carries it', async () => {
      const calls = stubApi(recorderRoutes)
      renderApp(withQuestion('/record'))
      const block = (await screen.findByText('A mai kérdés')).closest('.precq')
      expect(block).toHaveTextContent(question)
      expect(block).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Kérdés nélkül' })).not.toBeInTheDocument()
      await stopRecording()
      expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toMatchObject({
        entryDate: day,
        promptText: question,
      })
    })

    it('AC-18: a recorder that did not start from the question shows no block and the upload has no question', async () => {
      const calls = stubApi(recorderRoutes)
      renderApp('/record')
      await screen.findByText('Felvétel folyamatban')
      expect(screen.queryByText('A mai kérdés')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Kérdés nélkül' })).not.toBeInTheDocument()
      await stopRecording()
      expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).not.toHaveProperty(
        'promptText',
      )
    })

    it('AC-18: a recording added to an entry never shows or carries the question', async () => {
      const calls = stubApi(recorderRoutes)
      renderApp({ pathname: '/record', search: '?entry=e1', state: { prompt: question } } as never)
      await screen.findByText('Felvétel folyamatban')
      expect(screen.queryByText('A mai kérdés')).not.toBeInTheDocument()
      await stopRecording()
      expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).not.toHaveProperty(
        'promptText',
      )
    })
  })
})

describe('028-prompts: Settings > Kérdések', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const own = [
    { id: 'p1', text: 'Mire voltam ma büszke a munkában?', createdAt: '2026-11-20T10:00:00Z' },
    { id: 'p2', text: 'Mit mondott ma Bence, amin nevettem?', createdAt: '2026-11-21T10:00:00Z' },
  ]
  const second = own[1] ?? { id: '', text: '', createdAt: '' }
  const rowName = (text: string) => `Kérdés szerkesztése: ${text}`

  const settingsRoutes = (items: object[] = own, user: object = dora) => ({
    ...signedIn(user),
    'GET /api/v1/prompts': () => json({ prompts: items }),
  })

  const tabNames = (strip: HTMLElement) =>
    within(strip)
      .getAllByRole('link')
      .map((link) => link.textContent)

  it('AC-20: a basic user has Általános, Naplók, Statisztika, Kérdések, Fiók, Névjegy', async () => {
    stubApi(settingsRoutes())
    renderApp('/settings/prompts')
    await screen.findByText('Napi kérdés a Ma oldalon')
    expect(tabNames(screen.getByRole('navigation', { name: 'Beállítások' }))).toEqual([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Fiók',
      'Névjegy',
    ])
  })

  it('AC-20: an admin has Átírás and Felhasználók after Kérdések', async () => {
    stubApi({
      ...settingsRoutes(own, { ...dora, isAdmin: true }),
      'GET /api/v1/transcription': () => json({ state: 'off', engine: { id: 'x', kind: 'local' } }),
    })
    renderApp('/settings/prompts')
    await screen.findByText('Napi kérdés a Ma oldalon')
    expect(tabNames(screen.getByRole('navigation', { name: 'Beállítások' }))).toEqual([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Átírás',
      'Felhasználók',
      'Fiók',
      'Névjegy',
    ])
  })

  it('AC-20: the tab shows the switch on, "Beépített és saját" picked, the hint, the library button and the own questions in order', async () => {
    stubApi(settingsRoutes())
    renderApp('/settings/prompts')
    expect(await screen.findByRole('switch', { name: 'Napi kérdés a Ma oldalon' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Beépített és saját' })).toBeChecked()
    const group = screen.getByRole('radiogroup', { name: 'Honnan jöjjenek a kérdések?' })
    expect(within(group).getAllByRole('radio')).toHaveLength(2)
    expect(
      screen.getByText('A beépített kérdések a felület nyelvén jönnek: 30 magyar és 30 angol.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Beépített kérdések megnézése' })).toBeInTheDocument()
    const rows = await screen.findAllByRole('button', { name: /^Kérdés szerkesztése: / })
    expect(rows.map((row) => row.textContent)).toEqual(own.map((item) => item.text))
    expect(screen.getByRole('link', { name: 'Kérdések' })).toHaveAttribute('aria-current', 'page')
  })

  it('AC-21: turning the switch off saves dailyPrompt and the switch follows', async () => {
    const calls = stubApi({
      ...settingsRoutes(),
      'PATCH /api/v1/me/settings': () => json({ ...dora, dailyPrompt: false }),
    })
    renderApp('/settings/prompts')
    const toggle = await screen.findByRole('switch', { name: 'Napi kérdés a Ma oldalon' })
    await userEvent.click(toggle)
    await waitFor(() => {
      expect(toggle).not.toBeChecked()
    })
    expect(calls.find((call) => call.key === 'PATCH /api/v1/me/settings')?.body).toEqual({
      dailyPrompt: false,
    })
  })

  it('AC-21: when saving fails the switch goes back and the message shows', async () => {
    stubApi({
      ...settingsRoutes(),
      'PATCH /api/v1/me/settings': () => apiError(500, 'internal_error'),
    })
    renderApp('/settings/prompts')
    const toggle = await screen.findByRole('switch', { name: 'Napi kérdés a Ma oldalon' })
    await userEvent.click(toggle)
    expect(await screen.findByRole('alert')).toHaveTextContent(hu.settings.saveFailed)
    expect(toggle).toBeChecked()
  })

  it('AC-21: with "Csak a saját" and no own questions the hint and the empty block show; the source saves', async () => {
    const calls = stubApi({
      ...settingsRoutes([], { ...dora, promptSource: 'own' }),
      'PATCH /api/v1/me/settings': () => json({ ...dora, promptSource: 'all' }),
    })
    renderApp('/settings/prompts')
    expect(
      await screen.findByText('Amíg nincs saját kérdésed, a beépítettekből kapsz.'),
    ).toBeInTheDocument()
    expect(await screen.findByText('Még nincs saját kérdésed')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Beépített és saját' }))
    expect(calls.find((call) => call.key === 'PATCH /api/v1/me/settings')?.body).toEqual({
      promptSource: 'all',
    })
  })

  it('AC-21: the arrow keys switch the source and save it', async () => {
    const calls = stubApi({
      ...settingsRoutes(),
      'PATCH /api/v1/me/settings': () => json({ ...dora, promptSource: 'own' }),
    })
    renderApp('/settings/prompts')
    const first = await screen.findByRole('radio', { name: 'Beépített és saját' })
    first.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(calls.find((call) => call.key === 'PATCH /api/v1/me/settings')?.body).toEqual({
      promptSource: 'own',
    })
    expect(screen.getByRole('radio', { name: 'Csak a saját' })).toHaveFocus()
  })

  it('AC-22: the counter follows the typing, the field takes 200 characters and Mentés adds the row', async () => {
    let items = [...own]
    const added = { id: 'p3', text: 'Mit engedtem el?', createdAt: '2026-11-22T10:00:00Z' }
    const calls = stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () => json({ prompts: items }),
      'POST /api/v1/prompts': () => {
        items = [...items, added]
        return json(added, 201)
      },
    })
    renderApp('/settings/prompts')
    await userEvent.click(await screen.findByRole('button', { name: 'Új kérdés' }))
    const field = await screen.findByLabelText('Kérdés')
    expect(field).toHaveAttribute('maxlength', '200')
    await userEvent.type(field, 'Mi az, amit ezen a héten végre elengedtem?')
    expect(screen.getByText('42 / 200')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mentés' }))
    expect(calls.find((call) => call.key === 'POST /api/v1/prompts')?.body).toEqual({
      text: 'Mi az, amit ezen a héten végre elengedtem?',
    })
    expect(await screen.findByRole('button', { name: rowName(added.text) })).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('AC-22: a duplicate shows the error on the field and only spaces show the required message', async () => {
    stubApi({
      ...settingsRoutes(),
      'POST /api/v1/prompts': () => apiError(409, 'prompt_taken'),
    })
    renderApp('/settings/prompts')
    await userEvent.click(await screen.findByRole('button', { name: 'Új kérdés' }))
    const field = await screen.findByLabelText('Kérdés')
    await userEvent.type(field, 'mire voltam ma büszke a munkában?')
    await userEvent.click(screen.getByRole('button', { name: 'Mentés' }))
    const message = await screen.findByText('Ez a kérdés már szerepel a saját kérdéseid között.')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.getAttribute('aria-describedby')).toContain(message.parentElement?.id ?? '-')
    await userEvent.clear(field)
    await userEvent.type(field, '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Mentés' }))
    expect(await screen.findByText(hu.field.error.required)).toBeInTheDocument()
  })

  it('AC-23: editing saves the new text and the row shows it', async () => {
    let items = [...own]
    const changed = { ...second, text: 'Mi nevettetett meg ma?' }
    const calls = stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () => json({ prompts: items }),
      'PATCH /api/v1/prompts/p2': () => {
        items = items.map((item) => (item.id === 'p2' ? changed : item))
        return json(changed)
      },
    })
    renderApp('/settings/prompts')
    await userEvent.click(await screen.findByRole('button', { name: rowName(second.text) }))
    const field = await screen.findByLabelText('Kérdés')
    expect(screen.getByRole('heading', { name: 'Kérdés szerkesztése' })).toBeInTheDocument()
    await userEvent.clear(field)
    await userEvent.type(field, changed.text)
    await userEvent.click(screen.getByRole('button', { name: 'Mentés' }))
    expect(await screen.findByRole('button', { name: rowName(changed.text) })).toBeVisible()
    expect(calls.find((call) => call.key === 'PATCH /api/v1/prompts/p2')?.body).toEqual({
      text: changed.text,
    })
  })

  it('AC-23: "Kérdés törlése" asks first, Törlés removes the row', async () => {
    let items = [...own]
    const calls = stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () => json({ prompts: items }),
      'DELETE /api/v1/prompts/p2': () => {
        items = items.filter((item) => item.id !== 'p2')
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/settings/prompts')
    await userEvent.click(await screen.findByRole('button', { name: rowName(second.text) }))
    await userEvent.click(await screen.findByRole('button', { name: 'Kérdés törlése' }))
    const alert = await screen.findByRole('alertdialog', { name: 'Törlöd ezt a kérdést?' })
    expect(alert).toHaveTextContent(`„${second.text}”`)
    expect(alert).toHaveTextContent(
      'A korábbi bejegyzéseknél, amelyek erre válaszoltak, a kérdés megmarad.',
    )
    await userEvent.click(within(alert).getByRole('button', { name: 'Törlés' }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: rowName(second.text) })).not.toBeInTheDocument()
    })
    expect(calls.some((call) => call.key === 'DELETE /api/v1/prompts/p2')).toBe(true)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('AC-14: editing or deleting an own question marks the cached daily question stale', async () => {
    let items = [...own]
    stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () => json({ prompts: items }),
      'PATCH /api/v1/prompts/p2': () => json({ ...second, text: 'Mi nevettetett meg ma?' }),
      'DELETE /api/v1/prompts/p2': () => {
        items = items.filter((item) => item.id !== 'p2')
        return new Response(null, { status: 204 })
      },
    })
    const { client } = renderApp('/settings/prompts')
    const cached = () => client.getQueryState(['prompt', day])?.isInvalidated
    client.setQueryData(['prompt', day], second.text)
    await userEvent.click(await screen.findByRole('button', { name: rowName(second.text) }))
    await userEvent.type(await screen.findByLabelText('Kérdés'), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Mentés' }))
    await waitFor(() => {
      expect(cached()).toBe(true)
    })

    client.setQueryData(['prompt', day], second.text)
    expect(cached()).toBe(false)
    await userEvent.click(await screen.findByRole('button', { name: rowName(second.text) }))
    await userEvent.click(await screen.findByRole('button', { name: 'Kérdés törlése' }))
    const alert = await screen.findByRole('alertdialog')
    await userEvent.click(within(alert).getByRole('button', { name: 'Törlés' }))
    await waitFor(() => {
      expect(cached()).toBe(true)
    })
  })

  it('AC-24: the library dialog lists 30 questions under the five themes in Hungarian and × closes it', async () => {
    stubApi(settingsRoutes())
    renderApp('/settings/prompts')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Beépített kérdések megnézése' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Beépített kérdések' })
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['A mai nap', 'Te magad', 'Emberek', 'Visszanézve', 'Előre'])
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(30)
    expect(within(dialog).getByText(promptLibrary.hu[0]?.items[0]?.text ?? '')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bezárás' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('AC-24: in English the list uses the English headings and questions', async () => {
    await i18n.changeLanguage('en')
    stubApi(settingsRoutes(own, { ...dora, uiLanguage: 'en' }))
    renderApp('/settings/prompts')
    await userEvent.click(await screen.findByRole('button', { name: 'See the built-in questions' }))
    const dialog = await screen.findByRole('dialog', { name: 'Built-in questions' })
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['Today', 'You', 'People', 'Looking back', 'Ahead'])
    expect(within(dialog).getByText(promptLibrary.en[0]?.items[0]?.text ?? '')).toBeInTheDocument()
  })

  it('AC-25: while the own questions load past 200 ms the list shows a skeleton with one hidden "Betöltés…"', async () => {
    stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () => new Promise<Response>(() => undefined),
    })
    renderApp('/settings/prompts')
    await screen.findByText('Napi kérdés a Ma oldalon')
    const busy = await waitFor(() => {
      const found = document.querySelector('.skel[aria-busy="true"]')
      if (!found) throw new Error('no skeleton yet')
      return found as HTMLElement
    })
    expect(within(busy).getAllByText('Betöltés…')).toHaveLength(1)
  })

  it('AC-25: when the own questions fail the list shows the generic error with a retry', async () => {
    let fail = true
    stubApi({
      ...settingsRoutes(),
      'GET /api/v1/prompts': () =>
        fail ? apiError(500, 'internal_error') : json({ prompts: own }),
    })
    renderApp('/settings/prompts')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(generic)
    fail = false
    await userEvent.click(within(alert).getByRole('button', { name: 'Újrapróbálás' }))
    expect(await screen.findAllByRole('button', { name: /^Kérdés szerkesztése: / })).toHaveLength(2)
  })
})

describe('028-prompts: English', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(evening))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-26: Ma reads "Good evening, Dóra. Today\'s question:" with the English buttons', async () => {
    stubApi(
      homeRoutes({ ...dora, uiLanguage: 'en' }, 'What was the best five minutes of your day?'),
    )
    renderApp('/')
    expect(await screen.findByText("Good evening, Dóra. Today's question:")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Another question' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'No question' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Answer by voice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Answer in writing' })).toBeInTheDocument()
  })

  it('AC-26: Settings reads Questions, Daily question on Today, Built-in and my own, My questions, New question', async () => {
    stubApi({
      ...signedIn({ ...dora, uiLanguage: 'en' }),
      'GET /api/v1/prompts': () => json({ prompts: [] }),
    })
    renderApp('/settings/prompts')
    expect(await screen.findByRole('link', { name: 'Questions' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Daily question on Today' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Built-in and my own' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Only my own' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'My questions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New question' })).toBeInTheDocument()
  })

  it('AC-26: every new key exists in hu and en', () => {
    const keys = (tree: object, prefix = ''): string[] =>
      Object.entries(tree).flatMap(([key, value]) =>
        typeof value === 'object' && value !== null
          ? keys(value as object, `${prefix}${key}.`)
          : [`${prefix}${key}`],
      )
    const wanted = (list: string[]) =>
      list.filter((key) => /^(home\.prompt|prompt|prompts)\./.test(key))
    expect(wanted(keys(en))).toEqual(wanted(keys(hu)))
    expect(wanted(keys(en)).length).toBeGreaterThan(30)
    for (const key of ['error.prompt_taken', 'settings.tabs.prompts']) {
      expect(keys(en)).toContain(key)
      expect(keys(hu)).toContain(key)
    }
  })
})
