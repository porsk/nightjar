import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { Dialog } from './components/dialog.tsx'
import { hoursLeft } from './demo.ts'
import { mountChallenge, tokenWaitMs } from './turnstile.ts'
import {
  FakeMediaRecorder,
  FakeXhr,
  entryBody,
  installRecorderFakes,
  installXhrFake,
  microphone,
  recording,
  uploadState,
} from './test-browser.ts'
import { apiError, greeting, json, me, renderApp, stubApi, uploadRoutes } from './test-utils.tsx'
import { createQueryClient } from './query-client.ts'
import { meQuery } from './api.ts'

const now = new Date('2026-11-26T20:00:00Z')
const hoursFromNow = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString()

const guest = (overrides: object = {}) => ({
  ...me,
  id: 'g1',
  username: 'guest-ab12cd34',
  name: 'Guest',
  isAdmin: false,
  guestExpiresAt: hoursFromNow(23.5),
  ...overrides,
})

const status = (overrides: Record<string, unknown> = {}) => ({
  expiresAt: hoursFromNow(23.5),
  limits: {
    maxRecordingMs: 60_000,
    maxUploadBytes: 10_485_760,
    entries: { used: 0, max: 5 },
    recordings: { used: 0, max: 5 },
    photos: { used: 0, max: 5 },
  },
  transcriptionPaused: false,
  heldRecordingIds: [] as string[],
  ...overrides,
})

const withLimits = (limits: Record<string, { used: number; max: number }>) => {
  const base = status()
  return status({ limits: { ...base.limits, ...limits } })
}

const demoSetup = {
  'GET /api/v1/setup': () => json({ needed: false, demo: { turnstileSiteKey: 'site' } }),
}

const home = {
  'GET /api/v1/entries?date=2026-11-26': () => json({ items: [], nextCursor: null, total: null }),
  'GET /api/v1/lookbacks?date=2026-11-26': () => json({ lookbacks: [] }),
}

const guestRoutes = (user: object = guest(), demo: object = status()) => ({
  ...demoSetup,
  'GET /api/v1/me': () => json(user),
  'GET /api/v1/demo/status': () => json(demo),
  ...home,
})

interface Widget {
  options: Parameters<NonNullable<typeof window.turnstile>['render']>[1]
}

/** A stand-in for Cloudflare's script: `release` hands out the token whenever the test wants. */
function installTurnstile(options: { instantly?: boolean } = {}) {
  const widgets: Widget[] = []
  const remove = vi.fn()
  window.turnstile = {
    render: (_container, config) => {
      widgets.push({ options: config })
      if (options.instantly !== false) config.callback('tok-1')
      return `w${String(widgets.length)}`
    },
    reset: vi.fn(),
    remove,
  }
  return { widgets, remove }
}

const signedOutRoutes = (extra: Record<string, () => Response | Promise<Response>> = {}) => ({
  ...demoSetup,
  'GET /api/v1/me': () => apiError(401, 'unauthorized'),
  ...extra,
})

describe('030-demo: sign-in', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
    delete window.turnstile
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('AC-3: without demo mode the sign-in page is the plain form', async () => {
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => apiError(401, 'unauthorized'),
    })
    renderApp('/login')
    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try it' })).not.toBeInTheDocument()
  })

  it('AC-3: in demo mode "Try it" comes first and the form sits behind "Sign in"', async () => {
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    expect(await screen.findByRole('button', { name: 'Try it' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })

  it('AC-5: picking English posts the language, the time zone and the token, then lands on Ma with the banner', async () => {
    const { widgets } = installTurnstile()
    let signedIn = false
    const calls = stubApi({
      ...demoSetup,
      'GET /api/v1/me': () => (signedIn ? json(guest()) : apiError(401, 'unauthorized')),
      'POST /api/v1/demo/guests': () => {
        signedIn = true
        return json(guest(), 201)
      },
      'GET /api/v1/demo/status': () => json(status()),
      ...home,
    })
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    const popup = await screen.findByRole('dialog', { name: 'Which language?' })
    expect(widgets).toHaveLength(1)
    await user.click(within(popup).getByRole('button', { name: /English/ }))

    expect(await screen.findByRole('heading', { name: greeting })).toHaveTextContent('Guest')
    expect(screen.getByRole('region', { name: 'Demo' })).toHaveTextContent(
      'Demo·deleted in 23 hours·Start over',
    )
    const post = calls.find((call) => call.key === 'POST /api/v1/demo/guests')
    expect(post?.body).toEqual({
      language: 'en',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      token: 'tok-1',
    })
    expect(localStorage.getItem('demoGuest')).toBe('1')
  })

  it('AC-6: picking Magyar makes a Hungarian guest', async () => {
    installTurnstile()
    let signedIn = false
    const calls = stubApi({
      ...demoSetup,
      'GET /api/v1/me': () =>
        signedIn
          ? json(guest({ uiLanguage: 'hu', name: 'Vendég' }))
          : apiError(401, 'unauthorized'),
      'POST /api/v1/demo/guests': () => {
        signedIn = true
        return json(guest({ uiLanguage: 'hu', name: 'Vendég' }), 201)
      },
      'GET /api/v1/demo/status': () => json(status()),
      ...home,
    })
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /Magyar/ }),
    )

    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Vendég/ }),
    ).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'POST /api/v1/demo/guests')?.body).toMatchObject({
      language: 'hu',
    })
    expect(screen.getByRole('region', { name: 'Demó' })).toHaveTextContent('23 óra múlva törlődik')
  })

  it('AC-5: a pick waits for the token, with loading bars, and posts once it arrives', async () => {
    const { widgets } = installTurnstile({ instantly: false })
    let signedIn = false
    const calls = stubApi({
      ...demoSetup,
      'GET /api/v1/me': () => (signedIn ? json(guest()) : apiError(401, 'unauthorized')),
      'POST /api/v1/demo/guests': () => {
        signedIn = true
        return json(guest(), 201)
      },
      'GET /api/v1/demo/status': () => json(status()),
      ...home,
    })
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Which language?' })).getByRole('button', {
        name: /English/,
      }),
    )

    expect(
      await screen.findByRole('dialog', { name: 'Getting your sample journal ready…' }),
    ).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'POST /api/v1/demo/guests')).toBe(false)

    act(() => {
      widgets[0]?.options.callback('late-token')
    })
    expect(await screen.findByRole('heading', { name: greeting })).toBeInTheDocument()
    expect(calls.find((call) => call.key === 'POST /api/v1/demo/guests')?.body).toMatchObject({
      token: 'late-token',
    })
  })

  it('AC-5: Escape and the cross close the popup and take the check away', async () => {
    const { remove } = installTurnstile()
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await screen.findByRole('dialog', { name: 'Which language?' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Try it' }))
    await user.click(await screen.findByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['AC-7', 400, 'demo_bot_check_failed', 'The check didn’t go through.', 'Try again'],
    ['AC-8', 429, 'too_many_attempts', 'Too many tries came from this network.', 'Try it'],
    ['AC-9', 429, 'demo_full', 'The demo is full for today.', 'Try it'],
    ['server', 500, 'internal_error', 'We couldn’t start it just now.', 'Try again'],
  ])('%s: %s %s shows its line', async (_ac, status_, code, line, button) => {
    installTurnstile()
    stubApi(signedOutRoutes({ 'POST /api/v1/demo/guests': () => apiError(status_, code) }))
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(line)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const again = screen.getByRole('button', { name: button })
    if (code === 'demo_full') expect(again).toHaveAttribute('aria-disabled', 'true')
    else expect(again).not.toHaveAttribute('aria-disabled')
  })

  it('AC-7: a check that never loads shows the check line', async () => {
    window.turnstile = {
      render: (_container, config) => {
        config['error-callback']()
        return 'w1'
      },
      reset: vi.fn(),
      remove: vi.fn(),
    }
    const calls = stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('The check didn’t go through.')
    expect(calls.some((call) => call.key === 'POST /api/v1/demo/guests')).toBe(false)
  })

  it('AC-5: while the check has no token yet the popup closes on Escape without an error line', async () => {
    const { remove } = installTurnstile({ instantly: false })
    const calls = stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )
    const waiting = await screen.findByRole('dialog', {
      name: 'Getting your sample journal ready…',
    })
    expect(waiting).toContainElement(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Getting your sample journal ready…' }),
      )
    })

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(calls.some((call) => call.key === 'POST /api/v1/demo/guests')).toBe(false)
  })

  it('AC-5: once the guest is being made the popup cannot be closed', async () => {
    installTurnstile()
    stubApi(signedOutRoutes({ 'POST /api/v1/demo/guests': () => new Promise<Response>(() => {}) }))
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )
    await screen.findByRole('status')
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['unsupported-callback', 'The check didn’t go through.'],
    ['timeout-callback', 'The check didn’t go through.'],
  ] as const)('AC-7: the check calling %s shows the check line', async (callback, line) => {
    window.turnstile = {
      render: (_container, config) => {
        config[callback]()
        return 'w1'
      },
      reset: vi.fn(),
      remove: vi.fn(),
    }
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(line)
  })

  it('AC-7: a check whose render throws shows the check line', async () => {
    window.turnstile = {
      render: () => {
        throw new Error('bad site key')
      },
      reset: vi.fn(),
      remove: vi.fn(),
    }
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('The check didn’t go through.')
  })

  it('AC-7: a network error while making the guest shows the server line, not the check line', async () => {
    installTurnstile()
    stubApi(
      signedOutRoutes({
        'POST /api/v1/demo/guests': () => Promise.reject(new TypeError('Failed to fetch')),
      }),
    )
    const user = userEvent.setup()
    renderApp('/login')

    await user.click(await screen.findByRole('button', { name: 'Try it' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /English/ }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t start it just now.')
  })

  it('AC-24: a browser whose guest is gone sees "Your demo ended", and "New demo" opens the popup', async () => {
    installTurnstile()
    localStorage.setItem('demoGuest', '1')
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    expect(
      await screen.findByRole('heading', { name: 'Your demo ended and everything was deleted.' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New demo' }))

    expect(await screen.findByRole('dialog', { name: 'Which language?' })).toBeInTheDocument()
    expect(localStorage.getItem('demoGuest')).toBeNull()
  })

  it('AC-24: the ended screen still has the way to the normal sign-in', async () => {
    localStorage.setItem('demoGuest', '1')
    stubApi(signedOutRoutes())
    const user = userEvent.setup()
    renderApp('/login')

    await screen.findByRole('heading', { name: 'Your demo ended and everything was deleted.' })
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
  })
})

describe('030-demo: banner and start over', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-22: the banner rounds the hours down and says "less than 1 hour" under an hour', () => {
    expect(hoursLeft(hoursFromNow(23.9), now.getTime())).toBe(23)
    expect(hoursLeft(hoursFromNow(0.4), now.getTime())).toBe(0)
    expect(hoursLeft(hoursFromNow(-1), now.getTime())).toBe(0)
  })

  it('AC-22: Ma shows the banner in English', async () => {
    stubApi(guestRoutes())
    renderApp('/')
    expect(await screen.findByRole('region', { name: 'Demo' })).toHaveTextContent(
      'Demo·deleted in 23 hours·Start over',
    )
  })

  it('AC-22: Ma shows the banner in Hungarian', async () => {
    await i18n.changeLanguage('hu')
    stubApi(guestRoutes(guest({ uiLanguage: 'hu', name: 'Vendég' })))
    renderApp('/')
    expect(await screen.findByRole('region', { name: 'Demó' })).toHaveTextContent(
      'Demó·23 óra múlva törlődik·Újrakezdés',
    )
  })

  it('AC-22: under an hour it says so', async () => {
    stubApi(guestRoutes(guest({ guestExpiresAt: hoursFromNow(0.5) })))
    renderApp('/')
    expect(await screen.findByRole('region', { name: 'Demo' })).toHaveTextContent(
      'deleted in less than 1 hour',
    )
  })

  it('AC-22: a real account has no banner', async () => {
    stubApi({ ...demoSetup, 'GET /api/v1/me': () => json(me), ...home })
    renderApp('/')
    await screen.findByRole('heading', { name: greeting })
    expect(screen.queryByRole('region', { name: 'Demo' })).not.toBeInTheDocument()
  })

  it('AC-22: the banner is not on the recorder, which shows the time left instead', async () => {
    installRecorderFakes()
    stubApi(guestRoutes())
    renderApp('/record')
    expect(await screen.findByText('Recording')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Demo' })).not.toBeInTheDocument()
    expect(
      screen.getByText('Demo: a recording is 1 minute at most. deleted in 23 hours'),
    ).toBeInTheDocument()
  })

  it('AC-23: "Start over" asks, posts the restart and shows the new sample journal', async () => {
    let restarted = false
    const calls = stubApi({
      ...guestRoutes(),
      'GET /api/v1/me': () => json(restarted ? guest({ id: 'g2' }) : guest()),
      'POST /api/v1/demo/restart': () => {
        restarted = true
        return json(guest({ id: 'g2' }), 201)
      },
    })
    const user = userEvent.setup()
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: 'Start over' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Start over?' })
    expect(dialog).toHaveTextContent('Everything is deleted and you get a new sample journal.')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(calls.some((call) => call.key === 'POST /api/v1/demo/restart')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Start over' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Start over' }),
    )

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    expect(calls.some((call) => call.key === 'POST /api/v1/demo/restart')).toBe(true)
    expect(screen.getByRole('region', { name: 'Demo' })).toBeInTheDocument()
  })
})

describe('030-demo: start over race', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('AC-23: start over ends signed in as the new guest even when a me refetch fails with 401 on the way', async () => {
    const client = createQueryClient()
    let restarted = false
    let restarting = false
    stubApi({
      ...guestRoutes(),
      'GET /api/v1/me': async () => {
        if (!restarting) return json(restarted ? guest({ id: 'g2' }) : guest())
        // asked with the old cookie: it fails after the restart reply has arrived
        await new Promise((resolve) => setTimeout(resolve, 30))
        return apiError(401, 'unauthorized')
      },
      'POST /api/v1/demo/restart': () => {
        restarting = true
        void client.invalidateQueries({ queryKey: meQuery.queryKey })
        restarted = true
        return json(guest({ id: 'g2' }), 201)
      },
    })
    localStorage.setItem('nightjar.upload.g1', JSON.stringify({ uploadId: 'u' }))
    const user = userEvent.setup()
    renderApp('/', client)

    await user.click(await screen.findByRole('button', { name: 'Start over' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Start over' }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    await new Promise((resolve) => setTimeout(resolve, 80))

    expect(screen.getByRole('region', { name: 'Demo' })).toBeInTheDocument()
    expect(client.getQueryData<{ id: string }>(meQuery.queryKey)?.id).toBe('g2')
    expect(localStorage.getItem('nightjar.upload.g1')).toBeNull()
  })

  it('AC-24: signing in with a password forgets the guest flag', async () => {
    localStorage.setItem('demoGuest', '1')
    let signedIn = false
    stubApi({
      ...signedOutRoutes(),
      'GET /api/v1/me': () => (signedIn ? json(me) : apiError(401, 'unauthorized')),
      'POST /api/v1/auth/sign-in/username': () => {
        signedIn = true
        return json(me)
      },
      ...home,
    })
    const user = userEvent.setup()
    renderApp('/login')
    await screen.findByRole('heading', { name: 'Your demo ended and everything was deleted.' })
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.type(await screen.findByLabelText('Username'), 'owner')
    await user.type(screen.getByLabelText('Password'), 'secret-pass')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    await screen.findByRole('heading', { name: greeting })
    expect(localStorage.getItem('demoGuest')).toBeNull()
  })
})

describe('030-demo: recorder limit', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['performance', 'Date'] })
    vi.setSystemTime(now)
    installXhrFake()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    microphone.level = 0
  })

  it('AC-14: "10 sec left" shows from 0:50 and at 1:00 the recording stops and saves with the note', async () => {
    installRecorderFakes()
    stubApi({
      ...guestRoutes(),
      ...uploadRoutes(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
    })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await screen.findByRole('progressbar')
    expect(screen.getByText('60 sec left')).not.toBeVisible()

    vi.advanceTimersByTime(50_500)
    await waitFor(() => {
      expect(screen.getByText('10 sec left')).toBeVisible()
    })

    vi.advanceTimersByTime(10_000)
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
  })

  const recorderRoutes = (extra: Record<string, () => Response | Promise<Response>> = {}) => ({
    ...guestRoutes(),
    ...uploadRoutes(),
    'GET /api/v1/entries/e1': () => json(entryBody),
    'GET /api/v1/entries/e1/recordings': () => json([recording()]),
    ...extra,
  })

  it('AC-14: the recording stops half a second before the limit so the saved length fits', async () => {
    installRecorderFakes()
    stubApi(recorderRoutes())
    renderApp('/record')
    await screen.findByRole('progressbar')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    vi.advanceTimersByTime(59_000)
    expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    vi.advanceTimersByTime(700)
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
    })
  })

  it('AC-14: a guest whose status has not loaded still stops at one minute, not at three hours', async () => {
    installRecorderFakes()
    stubApi(recorderRoutes({ 'GET /api/v1/demo/status': () => new Promise<Response>(() => {}) }))
    renderApp('/record')
    await screen.findByRole('progressbar')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    vi.advanceTimersByTime(59_000)
    expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    vi.advanceTimersByTime(700)
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
    })
  })
})

describe('030-demo: limits', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-16: with 5 new entries the write button stays and shows the message instead of opening the writer', async () => {
    stubApi(guestRoutes(guest(), withLimits({ entries: { used: 5, max: 5 } })))
    const user = userEvent.setup()
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: "I'd rather write" }))
    expect(await screen.findByTestId('limit-entries')).toHaveTextContent(
      'You’ve made 5 new entries.Delete one, or start over.',
    )
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  })

  it('AC-16: with room left the write button opens the writer', async () => {
    stubApi(guestRoutes(guest(), withLimits({ entries: { used: 4, max: 5 } })))
    const user = userEvent.setup()
    renderApp('/')

    await user.click(await screen.findByRole('button', { name: "I'd rather write" }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/write')
    })
  })

  it('AC-17: with 5 new entries the record and upload buttons show the entry message', async () => {
    stubApi(guestRoutes(guest(), withLimits({ entries: { used: 5, max: 5 } })))
    const user = userEvent.setup()
    renderApp('/')

    await user.click(await screen.findByRole('link', { name: 'Start recording' }))
    expect(await screen.findByTestId('limit-entries')).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Upload an audio file' }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  })

  it('AC-17: the sidebar message goes away when the page changes', async () => {
    stubApi(guestRoutes(guest(), withLimits({ entries: { used: 5, max: 5 } })))
    const user = userEvent.setup()
    renderApp('/settings/general')

    const side = (await screen.findAllByRole('navigation', { name: 'Main navigation' }))[0]
    if (!side) throw new Error('no sidebar')
    await user.click(within(side).getByRole('link', { name: 'New recording' }))
    expect(await screen.findByTestId('limit-entries')).toBeInTheDocument()

    await user.click(within(side).getByRole('link', { name: 'Today' }))
    await waitFor(() => {
      expect(screen.queryByTestId('limit-entries')).not.toBeInTheDocument()
    })
  })

  it('AC-17: with 5 new recordings the record and upload buttons show the message', async () => {
    stubApi(guestRoutes(guest(), withLimits({ recordings: { used: 5, max: 5 } })))
    const user = userEvent.setup()
    renderApp('/')

    await user.click(await screen.findByRole('link', { name: 'Start recording' }))
    expect(await screen.findByTestId('limit-recordings')).toHaveTextContent(
      'You’ve made 5 new recordings.',
    )
    await user.click(screen.getByRole('link', { name: 'Upload an audio file' }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/)
  })

  it('AC-17: with 5 new photos "Add photo" shows the message', async () => {
    stubApi({
      ...guestRoutes(guest(), withLimits({ photos: { used: 5, max: 5 } })),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([]),
      'GET /api/v1/entries/e1/photos': () => json({ photos: [] }),
    })
    const user = userEvent.setup()
    renderApp('/entries/e1')

    await user.click(await screen.findByRole('button', { name: 'Add photos' }))
    expect(await screen.findByTestId('limit-photos')).toHaveTextContent(
      'You’ve reached 5 photos.The demo has room for no more.',
    )
  })

  it('AC-15: an audio file over 10 MB shows the demo message before uploading', async () => {
    stubApi({ ...guestRoutes(), 'GET /api/v1/journals': () => json({ journals: [], total: 0 }) })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { container } = renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    const input = container.querySelector('input[type="file"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('no file input')
    await user.upload(
      input,
      new File([new Uint8Array(10_485_761)], 'long.m4a', { type: 'audio/mp4' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is too big. In the demo a file can be 10 MB at most.',
    )
  })

  it('AC-15: a guest gets the demo message for a server refusal even before the status has loaded', async () => {
    localStorage.setItem(
      'nightjar.upload.g1',
      JSON.stringify({ uploadId: 'u1', name: 'long.m4a', size: 3_200_000, language: 'en' }),
    )
    stubApi({
      ...guestRoutes(),
      'GET /api/v1/demo/status': () => new Promise<Response>(() => {}),
      'GET /api/v1/journals': () => json({ journals: [], total: 0 }),
      'GET /api/v1/uploads/u1': () =>
        json(uploadState({ status: 'failed', error: 'recording_too_long' })),
    })
    renderApp('/upload')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This audio is longer than 1 minute. In the demo you can upload up to 1 minute of audio.',
    )
    localStorage.clear()
  })

  it('AC-19: a pending recording the day’s budget cannot fit says it continues tomorrow', async () => {
    stubApi({
      ...guestRoutes(guest(), status({ transcriptionPaused: true, heldRecordingIds: ['r1'] })),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () =>
        json([recording({ status: 'pending', transcript: null })]),
      'GET /api/v1/entries/e1/photos': () => json({ photos: [] }),
    })
    renderApp('/entries/e1')

    expect(
      await screen.findByText(
        'We’re not writing down more voice in the demo today. We’ll continue tomorrow.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText('Transcribing…')).not.toBeInTheDocument()
  })

  it('AC-19: a queued recording does not show the paused line while others are held', async () => {
    stubApi({
      ...guestRoutes(guest(), status({ transcriptionPaused: true, heldRecordingIds: ['other'] })),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () =>
        json([recording({ status: 'pending', transcript: null })]),
      'GET /api/v1/entries/e1/photos': () => json({ photos: [] }),
    })
    renderApp('/entries/e1')
    expect(await screen.findByText('Transcribing…')).toBeInTheDocument()
    expect(screen.queryByText(/We’ll continue tomorrow/)).not.toBeInTheDocument()
  })

  it('AC-19: without the pause a pending recording shows the waiting line', async () => {
    stubApi({
      ...guestRoutes(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () =>
        json([recording({ status: 'pending', transcript: null })]),
      'GET /api/v1/entries/e1/photos': () => json({ photos: [] }),
    })
    renderApp('/entries/e1')
    expect(await screen.findByText('Transcribing…')).toBeInTheDocument()
  })
})

describe('030-demo: guest settings', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-25: a guest sees six tabs and none of the admin ones', async () => {
    stubApi(guestRoutes())
    renderApp('/settings/general')
    const tabs = await screen.findByRole('navigation', { name: 'Settings' })
    expect(
      within(tabs)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['General', 'Journals', 'Stats', 'Questions', 'Account', 'About'])
  })

  it('AC-25: Account shows the guest line and Start over, no name, password or sign-out', async () => {
    stubApi(guestRoutes())
    renderApp('/settings/account')

    expect(await screen.findByText('Guest account')).toBeInTheDocument()
    expect(screen.getByText('Deleted in 23 hours')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Start over' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument()
    expect(screen.queryByText('Change password')).not.toBeInTheDocument()
  })

  it('AC-25: a real account keeps its tabs and the sign-out button', async () => {
    stubApi({
      ...demoSetup,
      'GET /api/v1/me': () => json(me),
    })
    renderApp('/settings/account')
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    const tabs = screen.getByRole('navigation', { name: 'Settings' })
    expect(within(tabs).getByRole('link', { name: 'Users' })).toBeInTheDocument()
  })
})

describe('030-demo: bot check helper', () => {
  afterEach(() => {
    vi.useRealTimers()
    delete window.turnstile
  })

  it('AC-7: the widget is made without its own hidden response field', async () => {
    const { widgets } = installTurnstile()
    const challenge = mountChallenge(document.createElement('div'), 'site')
    await expect(challenge.token()).resolves.toBe('tok-1')
    expect(widgets[0]?.options['response-field']).toBe(false)
    challenge.destroy()
  })

  it('AC-7: a token that does not arrive within the wait fails the pick', async () => {
    installTurnstile({ instantly: false })
    const challenge = mountChallenge(document.createElement('div'), 'site')
    await vi.waitFor(() => {
      expect(window.turnstile).toBeDefined()
    })
    vi.useFakeTimers()
    const waiting = challenge.token()
    const settled = expect(waiting).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(tokenWaitMs)
    await settled
    challenge.destroy()
  })
})

describe('030-demo: dialog focus', () => {
  it('AC-5: Tab wraps inside the dialog and skips hidden fields', async () => {
    const user = userEvent.setup()
    render(
      <Dialog role="dialog" title="Sheet" onClose={() => undefined}>
        <button type="button">first</button>
        <button type="button">last</button>
        <input type="hidden" name="cf-turnstile-response" />
      </Dialog>,
    )
    const last = screen.getByRole('button', { name: 'last' })
    last.focus()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'first' }))
  })
})
