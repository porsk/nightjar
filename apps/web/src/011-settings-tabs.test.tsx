import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { providerRows, usageRows } from './test-browser.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

const basicUser = { ...me, isAdmin: false }

const signedIn = (user: object = me) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(user),
})

const availability = (state: string, engine: { id: string; kind: string }) => ({
  'GET /api/v1/transcription': () => json({ state, engine }),
})

const transcriptionStatus = {
  enabled: true,
  state: 'ready',
  downloadedBytes: 564_000_000,
  totalBytes: 564_000_000,
  backlogCount: 0,
  activeEngine: 'whisper-large-v3-turbo-int8',
  models: [],
  providers: providerRows(),
  usage: usageRows(),
}

const location = () => screen.getByTestId('location').textContent

const tabNames = () =>
  within(screen.getByRole('navigation', { name: 'Settings' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

const password = (name: string) => screen.getByLabelText(name, { selector: 'input' })

describe('011-settings-tabs: tabs', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-1: /settings opens General with eight tabs in order and Settings current in the main navigation', async () => {
    stubApi(signedIn())
    renderApp('/settings')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(location()).toBe('/settings/general')
    expect(tabNames()).toEqual([
      'General',
      'Journals',
      'Stats',
      'Questions',
      'Transcription',
      'Users',
      'Account',
      'About',
    ])
    const strip = screen.getByRole('navigation', { name: 'Settings' })
    expect(within(strip).getByRole('link', { name: 'General' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    for (const nav of screen.getAllByRole('navigation', { name: 'Main navigation' })) {
      expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    }
  })

  it('AC-1: Settings stays current in the main navigation on every tab', async () => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/admin/transcription': () => json(transcriptionStatus),
    })
    renderApp('/settings/transcription')
    await screen.findByRole('switch', { name: 'Transcription' })
    for (const nav of screen.getAllByRole('navigation', { name: 'Main navigation' })) {
      expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    }
  })

  it('AC-2: a tab click changes the path and swaps the content, and each tab opens by its path', async () => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/admin/transcription': () => json(transcriptionStatus),
      'GET /api/v1/admin/users': () => json({ users: [] }),
    })
    const user = userEvent.setup()
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'App language' })

    await user.click(screen.getByRole('link', { name: 'Transcription' }))
    expect(await screen.findByRole('switch', { name: 'Transcription' })).toBeInTheDocument()
    expect(location()).toBe('/settings/transcription')
    expect(screen.queryByRole('radiogroup', { name: 'App language' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Users' }))
    expect(await screen.findByRole('button', { name: 'New user' })).toBeInTheDocument()
    expect(location()).toBe('/settings/users')

    await user.click(screen.getByRole('link', { name: 'Account' }))
    expect(await screen.findByLabelText('Current password')).toBeInTheDocument()
    expect(location()).toBe('/settings/account')
  })

  it.each([
    ['/settings/transcription', 'switch', 'Transcription'],
    ['/settings/users', 'button', 'New user'],
    ['/settings/account', 'button', 'Sign out'],
  ])('AC-2: %s opens straight to its tab', async (path, role, name) => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/admin/transcription': () => json(transcriptionStatus),
      'GET /api/v1/admin/users': () => json({ users: [] }),
    })
    renderApp(path)
    expect(await screen.findByRole(role, { name })).toBeInTheDocument()
    expect(location()).toBe(path)
  })

  it('AC-3: a basic user has General, Journals, Stats, Questions, Account and About only, and admin or unknown tabs land on General', async () => {
    stubApi({
      ...signedIn(basicUser),
      ...availability('off', { id: 'whisper-large-v3-turbo-int8', kind: 'local' }),
    })
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(tabNames()).toEqual(['General', 'Journals', 'Stats', 'Questions', 'Account', 'About'])
  })

  it.each(['/settings/transcription', '/settings/users', '/settings/nope'])(
    'AC-3: %s sends a basic user to General with the history replaced',
    async (path) => {
      stubApi({
        ...signedIn(basicUser),
        ...availability('off', { id: 'whisper-large-v3-turbo-int8', kind: 'local' }),
      })
      renderApp(['/settings/account', path])
      await screen.findByRole('radiogroup', { name: 'App language' })
      expect(location()).toBe('/settings/general')
    },
  )

  it('AC-3: an admin on an unknown tab lands on General too', async () => {
    stubApi(signedIn())
    renderApp('/settings/nope')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(location()).toBe('/settings/general')
  })

  it('AC-4: General lists language, appearance, recording language and time zone in that order', async () => {
    stubApi(signedIn())
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'App language' })
    const labels = [...document.querySelectorAll('.srow > .fl')].map((node) => node.textContent)
    expect(labels).toEqual([
      'App language',
      'Appearance',
      'Default language for recordings',
      'Time zone',
    ])
    expect(screen.queryByRole('heading', { name: /Admin|Personal/ })).not.toBeInTheDocument()
  })
})

describe('011-settings-tabs: appearance', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    delete document.documentElement.dataset['theme']
    localStorage.clear()
    document.head.insertAdjacentHTML('beforeend', '<meta name="theme-color" content="#14122b">')
    document.documentElement.style.setProperty('--bg', '#14122b')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.querySelector('meta[name="theme-color"]')?.remove()
    document.documentElement.style.removeProperty('--bg')
    delete document.documentElement.dataset['theme']
  })

  const appearance = (name: string) =>
    within(screen.getByRole('radiogroup', { name: 'Appearance' })).getByRole('radio', { name })

  it('AC-6: picking Light or Dark sets the theme at once, System follows the device again', async () => {
    let saved = 'light'
    const calls = stubApi({
      ...signedIn(),
      'PATCH /api/v1/me/settings': () => json({ ...me, theme: saved }),
    })
    const user = userEvent.setup()
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'Appearance' })
    expect(appearance('System')).toBeChecked()
    expect(screen.getByText('System follows your device setting.')).toBeInTheDocument()

    document.documentElement.style.setProperty('--bg', '#f7f2fb')
    await user.click(appearance('Light'))
    expect(document.documentElement.dataset['theme']).toBe('light')
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f2fb')
    expect(calls.find((call) => call.key.startsWith('PATCH'))?.body).toEqual({ theme: 'light' })

    saved = 'dark'
    await user.click(appearance('Dark'))
    expect(document.documentElement.dataset['theme']).toBe('dark')

    saved = 'system'
    await user.click(appearance('System'))
    expect(document.documentElement.dataset['theme']).toBeUndefined()
    expect(localStorage.getItem('nightjar.theme')).toBe('system')
  })

  it('AC-6: the browser bar colour follows the system theme while System is picked', async () => {
    const listeners: (() => void)[] = []
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
      removeEventListener: () => undefined,
    }))
    stubApi(signedIn())
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'Appearance' })
    document.documentElement.style.setProperty('--bg', '#f7f2fb')
    for (const listener of listeners) listener()
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f2fb')
  })

  it('AC-8: the saved theme wins over an old cached one and updates the cache', async () => {
    localStorage.setItem('nightjar.theme', 'dark')
    document.documentElement.dataset['theme'] = 'dark'
    stubApi(signedIn({ ...me, theme: 'light' }))
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'Appearance' })
    await waitFor(() => {
      expect(document.documentElement.dataset['theme']).toBe('light')
    })
    expect(localStorage.getItem('nightjar.theme')).toBe('light')
    expect(appearance('Light')).toBeChecked()
  })

  it('AC-8: blocked storage does not stop the theme from applying', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    stubApi(signedIn({ ...me, theme: 'dark' }))
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'Appearance' })
    await waitFor(() => {
      expect(document.documentElement.dataset['theme']).toBe('dark')
    })
  })

  it('AC-9: a failed save puts the earlier theme back and says so', async () => {
    stubApi({
      ...signedIn(),
      'PATCH /api/v1/me/settings': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'Appearance' })
    await user.click(appearance('Dark'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the setting.")
    expect(appearance('System')).toBeChecked()
    expect(document.documentElement.dataset['theme']).toBeUndefined()
  })
})

describe('011-settings-tabs: account and password', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const fill = async (
    user: ReturnType<typeof userEvent.setup>,
    values: { current?: string; next?: string; again?: string },
  ) => {
    if (values.current !== undefined) await user.type(password('Current password'), values.current)
    if (values.next !== undefined) await user.type(password('New password'), values.next)
    if (values.again !== undefined) await user.type(password('New password again'), values.again)
  }

  const submit = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Change password' }))

  it('AC-10: the Account tab shows the name, the username with Sign out and the password form', async () => {
    stubApi(signedIn())
    renderApp('/settings/account')
    expect(await screen.findByLabelText('What should we call you?')).toHaveValue('Örs')
    expect(screen.getByText('owner')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Change password' })).toBeInTheDocument()
    expect(password('Current password')).toHaveAttribute('autocomplete', 'current-password')
    expect(password('New password')).toHaveAttribute('autocomplete', 'new-password')
    expect(password('New password again')).toHaveAttribute('autocomplete', 'new-password')
    expect(screen.getByText('At least 8 characters.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument()
  })

  it('AC-11: a valid form sends both passwords, clears the fields and says it worked', async () => {
    const calls = stubApi({
      ...signedIn(),
      'POST /api/v1/me/password': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    renderApp('/settings/account')
    await screen.findByLabelText('Current password')
    await fill(user, { current: 'old password', next: 'brand new one', again: 'brand new one' })
    await submit(user)
    expect(await within(screen.getByRole('main')).findByRole('status')).toHaveTextContent(
      'Your password has been changed.',
    )
    expect(calls.find((call) => call.key.startsWith('POST'))?.body).toEqual({
      currentPassword: 'old password',
      newPassword: 'brand new one',
    })
    expect(password('Current password')).toHaveValue('')
    expect(password('New password')).toHaveValue('')
    expect(password('New password again')).toHaveValue('')
  })

  it('AC-12: a wrong current password shows the error under that field and moves focus there', async () => {
    stubApi({
      ...signedIn(),
      'POST /api/v1/me/password': () => apiError(400, 'wrong_current_password'),
    })
    const user = userEvent.setup()
    renderApp('/settings/account')
    await screen.findByLabelText('Current password')
    await fill(user, { current: 'nope nope', next: 'brand new one', again: 'brand new one' })
    await submit(user)
    const field = password('Current password')
    expect(await screen.findByText('The current password is wrong.')).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('The current password is wrong.')
    await waitFor(() => {
      expect(field).toHaveFocus()
    })
  })

  it('AC-13: an empty field, a short password or two different passwords send nothing', async () => {
    const calls = stubApi(signedIn())
    const user = userEvent.setup()
    renderApp('/settings/account')
    await screen.findByLabelText('Current password')

    await submit(user)
    expect(await screen.findAllByText('This field is required.')).toHaveLength(3)
    expect(screen.queryByText('The current password is wrong.')).not.toBeInTheDocument()

    await fill(user, { current: 'old password', next: 'short', again: 'short' })
    await submit(user)
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument()

    await user.clear(password('New password'))
    await user.clear(password('New password again'))
    await fill(user, { next: 'brand new one', again: 'brand new two' })
    await submit(user)
    expect(await screen.findByText("The passwords don't match.")).toBeInTheDocument()
    expect(calls.some((call) => call.key.startsWith('POST'))).toBe(false)
  })

  it('AC-15: too many tries show the wait message', async () => {
    stubApi({
      ...signedIn(),
      'POST /api/v1/me/password': () => apiError(429, 'too_many_attempts'),
    })
    const user = userEvent.setup()
    renderApp('/settings/account')
    await screen.findByLabelText('Current password')
    await fill(user, { current: 'old password', next: 'brand new one', again: 'brand new one' })
    await submit(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Wait a minute and try again.',
    )
  })
})

describe('011-settings-tabs: where transcription runs', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const row = async () => {
    const label = await screen.findByText('Transcription', { selector: '.fl' })
    return within(label.parentElement as HTMLElement)
  }

  it('AC-16: a basic user is told in one line where transcription runs', async () => {
    stubApi({
      ...signedIn(basicUser),
      ...availability('ready', { id: 'whisper-large-v3-turbo-int8', kind: 'local' }),
    })
    renderApp('/settings/general')
    expect(
      (await row()).getByText('Recordings are transcribed on your own server (Turbo).'),
    ).toBeInTheDocument()
  })

  it('AC-16: it says so when transcription is off', async () => {
    stubApi({
      ...signedIn(basicUser),
      ...availability('off', { id: 'whisper-large-v3-turbo-int8', kind: 'local' }),
    })
    renderApp('/settings/general')
    expect((await row()).getByText('Transcription is off.')).toBeInTheDocument()
  })

  it('AC-16: a cloud engine is named and shown with the cloud icon', async () => {
    stubApi({
      ...signedIn(basicUser),
      ...availability('ready', { id: 'soniox', kind: 'cloud' }),
    })
    renderApp('/settings/general')
    const found = await row()
    expect(
      found.getByText('Recordings are transcribed by a cloud service (Soniox).'),
    ).toBeInTheDocument()
    expect(document.querySelector('.srow > .info svg')).not.toBeNull()
  })

  it('AC-16: an admin does not see the row', async () => {
    const calls = stubApi(signedIn())
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(screen.queryByText('Transcription', { selector: '.fl' })).not.toBeInTheDocument()
    expect(calls.some((call) => call.key === 'GET /api/v1/transcription')).toBe(false)
  })
})
