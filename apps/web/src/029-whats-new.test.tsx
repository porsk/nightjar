import { type NoteIcon } from '@nightjar/shared/release-notes'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { markUpdateReady, rememberRegistration, resetAppUpdate } from './app-update.ts'
import { Icon, type IconName } from './components/icon.tsx'
import {
  FakeMediaRecorder,
  entryBody,
  installRecorderFakes,
  installXhrFake,
  recording,
} from './test-browser.ts'
import { FakeEventSource } from './test-fakes.ts'
import { journal, pageOf } from './test-journals.ts'
import { answerPart, apiError, json, me, renderApp, stubApi, uploadRoutes } from './test-utils.tsx'
import { useLiveUpdates } from './use-live-updates.ts'
import { forgetShownVersions } from './whats-new-session.ts'

const running = vi.hoisted(() => ({ version: '0.8.0' }))

vi.mock('@nightjar/shared/version', async (original) => ({
  ...(await original<object>()),
  get appVersion() {
    return running.version
  },
}))

const noReply = () => new Response(null, { status: 204 })

const routes = (user: object, extra: Record<string, () => Response | Promise<Response>> = {}) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(user),
  'GET /api/v1/journals': () =>
    json({ journals: [journal({ id: 'j1', name: 'Napló', emoji: null })], total: 1 }),
  'GET /api/v1/transcription': () =>
    json({ state: 'ready', engine: { id: 'whisper', kind: 'local' } }),
  'GET /api/v1/entries?date=2026-11-26': () => pageOf([]),
  'GET /api/v1/entries?limit=30': () => pageOf([]),
  'POST /api/v1/me/whats-new/seen': noReply,
  ...extra,
})

const hu = { ...me, uiLanguage: 'hu', isAdmin: false, lastSeenVersion: '0.7.0' }
const seenCalls = (calls: { key: string; body?: unknown }[]) =>
  calls.filter((call) => call.key === 'POST /api/v1/me/whats-new/seen')

const scrollIntoView = vi.fn()

const noticeOf = async (text: string) =>
  (await screen.findByText(text)).closest<HTMLElement>('.upbar') as HTMLElement

describe('029-whats-new: the notice', () => {
  beforeEach(async () => {
    running.version = '0.8.0'
    forgetShownVersions()
    resetAppUpdate()
    scrollIntoView.mockClear()
    Element.prototype.scrollIntoView = scrollIntoView
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetAppUpdate()
  })

  it('AC-6: shows the newest version once, and Újdonságok opens that card in Névjegy and sends the version', async () => {
    const calls = stubApi(routes(hu))
    const user = userEvent.setup()
    const { client, unmount } = renderApp('/')
    const bar = await noticeOf('Új verzió: 0.8')
    expect(bar.closest('.upstatus')).toHaveAttribute('role', 'status')
    expect(within(bar).getByRole('button', { name: 'Bezárás' })).toBeInTheDocument()
    await user.click(within(bar).getByRole('button', { name: 'Újdonságok' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/settings/about')
    })
    await screen.findByRole('heading', { name: 'Újdonságok' })
    const card = document.getElementById('v-0.8.0') as HTMLElement
    expect(card).toHaveClass('fresh')
    expect(within(card).getByText('Új')).toBeInTheDocument()
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled()
    })
    expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
    expect(seenCalls(calls)).toEqual([
      { key: 'POST /api/v1/me/whats-new/seen', body: { version: '0.8.0' } },
    ])
    unmount()
    // a reload gets the stored version from the server
    stubApi(routes({ ...hu, lastSeenVersion: '0.8.0' }))
    renderApp('/')
    await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét)/ })
    expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
    client.clear()
  })

  it('AC-7: with skipped versions the notice names the newest, and Névjegy marks every unseen card, admin lines for admins only', async () => {
    stubApi(routes({ ...hu, lastSeenVersion: '0.6.0' }))
    const user = userEvent.setup()
    const first = renderApp('/')
    const bar = await noticeOf('Új verzió: 0.8')
    await user.click(within(bar).getByRole('button', { name: 'Újdonságok' }))
    await screen.findByRole('heading', { name: 'Újdonságok' })
    expect(document.getElementById('v-0.8.0')).toHaveClass('fresh')
    expect(document.getElementById('v-0.7.0')).toHaveClass('fresh')
    expect(document.getElementById('v-0.6.0')).not.toHaveClass('fresh')
    expect(screen.queryByText('Rendszergazdáknak')).not.toBeInTheDocument()
    first.unmount()
    forgetShownVersions()
    stubApi(routes({ ...hu, lastSeenVersion: '0.6.0', isAdmin: true }))
    renderApp('/')
    const adminBar = await noticeOf('Új verzió: 0.8')
    await user.click(within(adminBar).getByRole('button', { name: 'Újdonságok' }))
    await screen.findByRole('heading', { name: 'Újdonságok' })
    expect(screen.getAllByText('Rendszergazdáknak').length).toBeGreaterThan(0)
  })

  it.each(['/write', '/upload', '/record'])(
    'AC-8: no notice on %s, it shows once the user is on Ma',
    async (path) => {
      stubApi(routes(hu))
      const user = userEvent.setup()
      renderApp(path)
      await waitFor(() => {
        expect(screen.getByTestId('location')).toHaveTextContent(path)
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
      await user.click((await screen.findAllByRole('link', { name: 'Ma' }))[0] as HTMLElement)
      expect(await screen.findByText('Új verzió: 0.8')).toBeInTheDocument()
    },
  )

  it('AC-8: a new account starts at the running version, so the intro and Ma show no notice', async () => {
    stubApi(routes({ ...hu, introSeen: false, lastSeenVersion: '0.8.0' }))
    const user = userEvent.setup()
    renderApp('/')
    await user.click(await screen.findByRole('button', { name: 'Kihagyom most' }))
    await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét)/ })
    expect(screen.queryByText(/^Új verzió:/)).not.toBeInTheDocument()
  })

  it('AC-8: a user who is behind sees nothing on the intro', async () => {
    stubApi(routes({ ...hu, introSeen: false }))
    renderApp('/')
    await screen.findByRole('button', { name: 'Kihagyom most' })
    expect(screen.queryByText(/^Új verzió:/)).not.toBeInTheDocument()
  })

  it('AC-9: the cross hides the notice, marks it seen and stays on the page', async () => {
    const calls = stubApi(routes(hu))
    const user = userEvent.setup()
    renderApp('/')
    const bar = await noticeOf('Új verzió: 0.8')
    await user.click(within(bar).getByRole('button', { name: 'Bezárás' }))
    await waitFor(() => {
      expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
    })
    expect(screen.getByTestId('location')).toHaveTextContent('/')
    expect(screen.getByTestId('location')).not.toHaveTextContent('/settings')
    expect(seenCalls(calls)[0]?.body).toEqual({ version: '0.8.0' })
  })

  it('AC-9: with the seen call failing the notice closes and shows again after a restart', async () => {
    stubApi(routes(hu, { 'POST /api/v1/me/whats-new/seen': () => apiError(500, 'internal_error') }))
    const user = userEvent.setup()
    const first = renderApp('/')
    const bar = await noticeOf('Új verzió: 0.8')
    await user.click(within(bar).getByRole('button', { name: 'Bezárás' }))
    await waitFor(() => {
      expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
    })
    first.unmount()
    stubApi(routes(hu))
    renderApp('/')
    expect(await screen.findByText('Új verzió: 0.8')).toBeInTheDocument()
  })

  it.each([
    ['equal to the running version', '0.8.0', '0.8.0'],
    ['a patch above with no entry', '0.8.0', '0.8.1'],
  ])('AC-9: no notice and no seen call when the user is %s', async (_name, seen, app) => {
    running.version = app
    const calls = stubApi(routes({ ...hu, lastSeenVersion: seen }))
    renderApp('/')
    await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét)/ })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText(/^Új verzió:/)).not.toBeInTheDocument()
    expect(seenCalls(calls)).toHaveLength(0)
  })

  it('AC-13: when the update bar is due too, only the update bar shows', async () => {
    stubApi(routes(hu))
    renderApp('/')
    await screen.findByText('Új verzió: 0.8')
    act(() => {
      markUpdateReady()
    })
    expect(await screen.findByText('Új verzió érhető el.')).toBeInTheDocument()
    expect(screen.queryByText('Új verzió: 0.8')).not.toBeInTheDocument()
  })

  it('AC-16: the notice is in English', async () => {
    await i18n.changeLanguage('en')
    stubApi(routes({ ...hu, uiLanguage: 'en' }))
    renderApp('/')
    const bar = await noticeOf('New version: 0.8')
    expect(within(bar).getByRole('button', { name: "What's new" })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })
})

describe('029-whats-new: Settings › About', () => {
  beforeEach(async () => {
    running.version = '0.7.4'
    forgetShownVersions()
    await i18n.changeLanguage('hu')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const tabNames = () =>
    within(screen.getByRole('navigation', { name: 'Beállítások' }))
      .getAllByRole('link')
      .map((link) => link.textContent)

  it('AC-10: Névjegy is the last tab and shows the version, the source and the licence', async () => {
    running.version = '0.8.0'
    stubApi(routes({ ...hu, lastSeenVersion: '0.8.0' }))
    renderApp('/settings/about')
    await screen.findByText('Nightjar 0.8.0')
    expect(tabNames().at(-1)).toBe('Névjegy')
    expect(tabNames()).toEqual([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Fiók',
      'Névjegy',
    ])
    const link = screen.getByRole('link', { name: /github\.com\/porsk\/nightjar/ })
    expect(link).toHaveAttribute('href', 'https://github.com/porsk/nightjar')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText('Forráskód')).toBeInTheDocument()
    expect(screen.getByText('AGPL-3.0')).toBeInTheDocument()
  })

  it('AC-10: an admin has Névjegy after Fiók', async () => {
    stubApi(routes({ ...hu, isAdmin: true, lastSeenVersion: '0.7.4' }))
    renderApp('/settings/about')
    await screen.findByText('Nightjar 0.7.4')
    expect(tabNames()).toEqual([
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

  it('AC-11: the history lists the versions up to the running one, newest first, without admin lines for a basic user', async () => {
    stubApi(routes({ ...hu, lastSeenVersion: '0.7.4' }))
    renderApp('/settings/about')
    await screen.findByRole('heading', { name: 'Újdonságok' })
    const cards = screen.getAllByRole('heading', { level: 3 })
    expect(cards.map((card) => card.textContent)).toEqual(['0.7.0', '0.6.0', '0.5.0'])
    const first = cards[0]?.closest('section') as HTMLElement
    expect(within(first).getByText('2026. december 4.')).toBeInTheDocument()
    expect(within(first).getAllByRole('listitem')).toHaveLength(4)
    expect(screen.queryByText('Rendszergazdáknak')).not.toBeInTheDocument()
    expect(screen.queryByText('Új')).not.toBeInTheDocument()
  })

  it('AC-11: an admin sees the admin lines with their tag', async () => {
    stubApi(routes({ ...hu, isAdmin: true, lastSeenVersion: '0.7.4' }))
    renderApp('/settings/about')
    await screen.findByRole('heading', { name: 'Újdonságok' })
    expect(screen.getAllByText('Rendszergazdáknak')).toHaveLength(3)
    expect(screen.getAllByRole('heading', { level: 3 })[0]?.closest('section')).toHaveTextContent(
      'Felhasználók:',
    )
  })

  it('AC-11: the version the notice named this session carries the Új mark', async () => {
    stubApi(routes({ ...hu, lastSeenVersion: '0.6.0' }))
    const user = userEvent.setup()
    renderApp('/')
    const bar = await noticeOf('Új verzió: 0.7')
    await user.click(within(bar).getByRole('button', { name: 'Bezárás' }))
    await user.click(screen.getAllByRole('link', { name: 'Beállítások' })[0] as HTMLElement)
    await user.click(await screen.findByRole('link', { name: 'Névjegy' }))
    await screen.findByRole('heading', { name: 'Újdonságok' })
    const cards = screen.getAllByRole('heading', { level: 3 }).map((h) => h.closest('section'))
    expect(within(cards[0] as HTMLElement).getByText('Új')).toBeInTheDocument()
    expect(within(cards[1] as HTMLElement).queryByText('Új')).not.toBeInTheDocument()
    expect(within(cards[2] as HTMLElement).queryByText('Új')).not.toBeInTheDocument()
  })

  it('AC-12: Általános has no Súgó block and Névjegy has the Bemutató row', async () => {
    stubApi(routes({ ...hu, lastSeenVersion: '0.7.4' }))
    const user = userEvent.setup()
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'A felület nyelve' })
    expect(screen.queryByRole('heading', { name: 'Súgó' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Névjegy' }))
    expect(await screen.findByRole('heading', { name: 'Súgó' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Bemutató/ })).toHaveAttribute('href', '/intro')
  })

  it('AC-16: Névjegy is in English', async () => {
    await i18n.changeLanguage('en')
    stubApi(routes({ ...hu, uiLanguage: 'en', lastSeenVersion: '0.7.4' }))
    renderApp('/settings/about')
    expect(await screen.findByRole('link', { name: 'About' })).toBeInTheDocument()
    expect(screen.getByText('Source code')).toBeInTheDocument()
    expect(screen.getByText('Licence')).toBeInTheDocument()
    expect(screen.getByText('Version')).toBeInTheDocument()
    expect(screen.getByText('December 4, 2026')).toBeInTheDocument()
    expect(screen.getByText('Mood:', { selector: 'b' })).toBeInTheDocument()
  })
})

describe('029-whats-new: the update bar', () => {
  beforeEach(async () => {
    running.version = '0.7.4'
    resetAppUpdate()
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetAppUpdate()
  })

  const findBar = async () =>
    (await screen.findByText('A new version is available.')).closest<HTMLElement>(
      '[role=status]',
    ) as HTMLElement

  const statusRegion = () => document.querySelector<HTMLElement>('.upstatus[role=status]')

  const signedIn = () => stubApi(routes({ ...me, lastSeenVersion: '0.7.4' }))

  it('AC-13: the bar shows when a new version is waiting and Reload reloads, never before', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { href: window.location.href, reload })
    signedIn()
    const user = userEvent.setup()
    renderApp('/timeline')
    await screen.findByRole('heading', { name: 'Timeline' })
    expect(screen.queryByText('A new version is available.')).not.toBeInTheDocument()
    expect(statusRegion()).toBeEmptyDOMElement()
    act(() => {
      markUpdateReady()
    })
    const bar = await findBar()
    expect(statusRegion()).toContainElement(bar.querySelector('.upbar'))
    expect(within(bar).getByText('A new version is available.')).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
    await user.click(within(bar).getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('AC-13: the desktop bar has the second line, the phone bar does not', async () => {
    signedIn()
    const phone = renderApp('/timeline')
    await screen.findByRole('heading', { name: 'Timeline' })
    act(() => {
      markUpdateReady()
    })
    expect(await findBar()).not.toHaveTextContent('Reload to start using it.')
    phone.unmount()
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }))
    renderApp('/timeline')
    expect(await findBar()).toHaveTextContent('Reload to start using it.')
  })

  it('AC-14: no bar on /record, and the entry page shows it after Stop', async () => {
    installRecorderFakes()
    installXhrFake()
    stubApi(
      routes(
        { ...me, lastSeenVersion: '0.7.4' },
        {
          ...uploadRoutes(),
          'GET /api/v1/entries/e1': () => json(entryBody),
          'GET /api/v1/entries/e1/recordings': () => json([recording()]),
        },
      ),
    )
    const user = userEvent.setup()
    renderApp('/record')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    act(() => {
      markUpdateReady()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText('A new version is available.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await answerPart(0)
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1')
    })
    expect(await findBar()).toHaveTextContent('A new version is available.')
  })

  it('AC-15: a reopened stream asks the browser for a new sw.js once, the first open does not', async () => {
    vi.useFakeTimers()
    const update = vi.fn(() => Promise.resolve())
    rememberRegistration({ update } as unknown as ServiceWorkerRegistration)
    const client = new QueryClient()
    renderHook(useLiveUpdates, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    const stream = () => FakeEventSource.instances.at(-1)
    act(() => stream()?.emit('open', {}))
    expect(update).not.toHaveBeenCalled()
    act(() => stream()?.emit('error', {}))
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    act(() => stream()?.emit('open', {}))
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('AC-16: the bar is in English', async () => {
    signedIn()
    renderApp('/timeline')
    await screen.findByRole('heading', { name: 'Timeline' })
    act(() => {
      markUpdateReady()
    })
    const bar = await findBar()
    expect(within(bar).getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })
})

describe('029-whats-new: icons', () => {
  const noteIcons: Record<NoteIcon, true> = {
    smile: true,
    sun: true,
    dl: true,
    key: true,
    users: true,
    user: true,
    book: true,
    star: true,
    filter: true,
    move: true,
    photo: true,
    hl: true,
    upload: true,
    chart: true,
    cal: true,
    hist: true,
    bulb: true,
    pen: true,
    spark: true,
  }

  it('AC-4: every NoteIcon exists in the web Icon set', () => {
    const everyNoteIconIsAnIconName: [Exclude<NoteIcon, IconName>] extends [never] ? true : false =
      true
    expect(everyNoteIconIsAnIconName).toBe(true)
    for (const name of Object.keys(noteIcons) as NoteIcon[]) {
      const { container } = render(<Icon name={name} />)
      expect(container.querySelector('path')?.getAttribute('d'), name).toMatch(/\S/)
    }
  })
})
