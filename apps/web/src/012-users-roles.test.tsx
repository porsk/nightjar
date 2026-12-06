import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { entryBody, recording } from './test-browser.ts'
import { FakeEventSource } from './test-fakes.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

const usersRoute = 'GET /api/v1/admin/users'

const owner = {
  id: 'u1',
  name: 'Örs',
  username: 'owner',
  isAdmin: true,
  createdAt: '2026-11-12T10:00:00.000Z',
  lastSignInAt: null,
}
const anna = {
  id: 'u2',
  name: 'Anna',
  username: 'anna',
  isAdmin: false,
  createdAt: '2026-11-20T10:00:00.000Z',
  lastSignInAt: null,
}
const bence = {
  id: 'u3',
  name: 'Bence',
  username: 'bence.k',
  isAdmin: false,
  createdAt: '2026-11-27T10:00:00.000Z',
  lastSignInAt: null,
}

const signedIn = (user: object = me) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(user),
})

const statsOf = {
  memberSince: '2026-11-12T10:00:00.000Z',
  lastSignInAt: null,
  journals: 1,
  entries: 0,
  voiceEntries: 0,
  writtenEntries: 0,
  recordings: 0,
  recordingMs: 0,
  wordsWritten: 0,
  wordsSpoken: 0,
}

const statsRoutes = (...users: { id: string }[]) =>
  Object.fromEntries(
    users.map((user) => [`GET /api/v1/admin/users/${user.id}/stats`, () => json(statsOf)]),
  )

const list = (...users: object[]) => ({
  [usersRoute]: () => json({ users }),
  ...statsRoutes(...(users as { id: string }[])),
})

const bodyOf = (calls: { key: string; body: unknown }[], key: string) =>
  calls.find((call) => call.key === key)?.body

describe('012-users-roles: users tab', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-1: a basic user has no Users tab', async () => {
    stubApi({
      ...signedIn({ ...me, isAdmin: false }),
      'GET /api/v1/transcription': () =>
        json({ state: 'off', engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' } }),
    })
    renderApp('/settings')
    await screen.findByRole('radiogroup', { name: 'App language' })
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
  })

  it('AC-3: lists every user oldest first with their role and last sign-in, You on the own row, and the rules', async () => {
    stubApi({ ...signedIn(), ...list(owner, anna, bence) })
    renderApp('/settings/users')
    const rows = await screen.findAllByRole('button', { name: /^Edit / })
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Edit Örs',
      'Edit Anna',
      'Edit Bence',
    ])
    const own = within(rows[0]?.closest('.urow') as HTMLElement)
    expect(own.getByText('You')).toBeInTheDocument()
    expect(own.getByText('owner')).toBeInTheDocument()
    expect(own.getByText('Admin')).toBeInTheDocument()
    expect(own.getByText("Hasn't signed in yet")).toBeInTheDocument()
    const second = within(rows[1]?.closest('.urow') as HTMLElement)
    expect(second.queryByText('You')).not.toBeInTheDocument()
    expect(second.getByText('User')).toBeInTheDocument()
    expect(
      screen.getByText('Only an admin can create accounts. There is no public sign-up.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Only totals show here. Admins can't see other people's entries or journal names either.",
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('There is always at least one admin.')).toBeInTheDocument()
  })

  it('AC-3: in Hungarian a user who never signed in reads Még nem lépett be and the rows say Szerkesztés', async () => {
    stubApi({ ...signedIn({ ...me, uiLanguage: 'hu' }), ...list(owner, anna) })
    renderApp('/settings/users')
    const row = (await screen.findByRole('button', { name: 'Örs szerkesztése' })).closest(
      '.urow',
    ) as HTMLElement
    expect(within(row).getByText('Még nem lépett be')).toBeInTheDocument()
    expect(within(row).getByText('Rendszergazda')).toBeInTheDocument()
    expect(screen.getByText('Mindig marad legalább egy rendszergazda.')).toBeInTheDocument()
  })

  it('AC-5: the create dialog sends the typed values and the list refreshes', async () => {
    let users = [owner, anna]
    const calls = stubApi({
      ...signedIn(),
      [usersRoute]: () => json({ users }),
      'POST /api/v1/admin/users': () => {
        users = [owner, anna, bence]
        return json(bence, 201)
      },
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    await user.type(within(dialog).getByLabelText('Name'), 'Bence')
    await user.type(within(dialog).getByLabelText('Username'), ' Bence.K ')
    await user.type(within(dialog).getByLabelText('Starting password'), 'starting pass')
    expect(within(dialog).getByLabelText('Starting password')).toHaveAttribute(
      'autocomplete',
      'new-password',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('button', { name: 'Edit Bence' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bodyOf(calls, 'POST /api/v1/admin/users')).toEqual({
      name: 'Bence',
      username: 'bence.k',
      isAdmin: false,
      password: 'starting pass',
      uiLanguage: 'en',
    })
  })

  it('AC-26: the create dialog has a Language control that starts at the admin language and is sent', async () => {
    await i18n.changeLanguage('hu')
    const calls = stubApi({
      ...signedIn({ ...me, uiLanguage: 'hu' }),
      ...list(owner),
      'POST /api/v1/admin/users': () => json(bence, 201),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Új felhasználó' }))
    const dialog = await screen.findByRole('dialog', { name: 'Új felhasználó' })
    const language = within(dialog).getByRole('radiogroup', { name: 'Nyelv' })
    expect(within(language).getByRole('radio', { name: 'Magyar' })).toBeChecked()
    expect(within(language).getByRole('radio', { name: 'English' })).not.toBeChecked()
    await user.type(within(dialog).getByLabelText('Név'), 'Bence')
    await user.type(within(dialog).getByLabelText('Felhasználónév'), 'bence.k')
    await user.type(within(dialog).getByLabelText('Kezdő jelszó'), 'starting pass')
    await user.click(within(language).getByRole('radio', { name: 'English' }))
    await user.click(within(dialog).getByRole('button', { name: 'Létrehozás' }))
    await waitFor(() => {
      expect(bodyOf(calls, 'POST /api/v1/admin/users')).toMatchObject({ uiLanguage: 'en' })
    })
  })

  it('AC-6: the role control makes an admin', async () => {
    const calls = stubApi({
      ...signedIn(),
      ...list(owner),
      'POST /api/v1/admin/users': () => json({ ...bence, isAdmin: true }, 201),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    expect(within(dialog).getByRole('radio', { name: 'User' })).toBeChecked()
    expect(
      within(dialog).getByText(
        "Admins manage users and transcription. They can't see other people's entries either.",
      ),
    ).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Name'), 'Bence')
    await user.type(within(dialog).getByLabelText('Username'), 'bence.k')
    await user.click(within(dialog).getByRole('radio', { name: 'Admin' }))
    await user.type(within(dialog).getByLabelText('Starting password'), 'starting pass')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => {
      expect(bodyOf(calls, 'POST /api/v1/admin/users')).toMatchObject({ isAdmin: true })
    })
  })

  it('AC-7: a taken username shows under the username field and keeps the dialog', async () => {
    stubApi({
      ...signedIn(),
      ...list(owner),
      'POST /api/v1/admin/users': () => apiError(409, 'username_taken'),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    await user.type(within(dialog).getByLabelText('Name'), 'Bence')
    await user.type(within(dialog).getByLabelText('Username'), 'Owner')
    await user.type(within(dialog).getByLabelText('Starting password'), 'starting pass')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    const field = within(dialog).getByLabelText('Username')
    expect(await within(dialog).findByText('This username is taken.')).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => {
      expect(field).toHaveFocus()
    })
    expect(within(dialog).getByLabelText('Starting password')).toHaveValue('starting pass')
  })

  it('AC-7: bad names, usernames and passwords show their errors and send nothing', async () => {
    const calls = stubApi({ ...signedIn(), ...list(owner) })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    await user.type(within(dialog).getByLabelText('Username'), 'a b')
    await user.type(within(dialog).getByLabelText('Starting password'), 'short')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(within(dialog).getByText('Enter your name (60 characters at most).')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'Use 3 to 32 characters: lowercase letters, digits, dot, dash or underscore.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('Use at least 8 characters.')).toBeInTheDocument()
    expect(calls.some((call) => call.key.startsWith('POST'))).toBe(false)
  })

  it('AC-7: a network failure shows the generic error in the dialog and keeps the input', async () => {
    stubApi({
      ...signedIn(),
      ...list(owner),
      'POST /api/v1/admin/users': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    await user.type(within(dialog).getByLabelText('Name'), 'Bence')
    await user.type(within(dialog).getByLabelText('Username'), 'bence.k')
    await user.type(within(dialog).getByLabelText('Starting password'), 'starting pass')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(within(dialog).getByLabelText('Username')).toHaveValue('bence.k')
  })

  it('AC-8: the edit dialog shows the username read-only and saves only the changed name', async () => {
    const calls = stubApi({
      ...signedIn(),
      ...list(owner, anna),
      'PATCH /api/v1/admin/users/u2': () => json({ ...anna, name: 'Annácska' }),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Anna' }))
    const dialog = await screen.findByRole('dialog', { name: "Anna's account" })
    expect(within(dialog).getByText('anna')).toBeInTheDocument()
    expect(within(dialog).queryByRole('textbox', { name: 'Username' })).not.toBeInTheDocument()
    const name = within(dialog).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'Annácska')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(bodyOf(calls, 'PATCH /api/v1/admin/users/u2')).toEqual({ name: 'Annácska' })
  })

  it('AC-9: choosing Admin in the edit dialog saves the role', async () => {
    const calls = stubApi({
      ...signedIn(),
      ...list(owner, anna),
      'PATCH /api/v1/admin/users/u2': () => json({ ...anna, isAdmin: true }),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Anna' }))
    const dialog = await screen.findByRole('dialog', { name: "Anna's account" })
    await user.click(within(dialog).getByRole('radio', { name: 'Admin' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(bodyOf(calls, 'PATCH /api/v1/admin/users/u2')).toEqual({ isAdmin: true })
    })
  })

  it('AC-9: after the stream reconnects a demoted admin loses the admin tabs', async () => {
    let current: object = me
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json(current),
      ...list(owner, anna),
      'GET /api/v1/transcription': () =>
        json({ state: 'off', engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' } }),
    })
    renderApp('/settings/users')
    await screen.findByRole('button', { name: 'New user' })
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument()

    current = { ...me, isAdmin: false }
    const stream = FakeEventSource.instances[0]
    act(() => {
      stream?.emit('error', {})
    })
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/settings/general')
    })
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
  })

  it('AC-10: the new password field appears on request and is sent with Save', async () => {
    const calls = stubApi({
      ...signedIn(),
      ...list(owner, anna),
      'PATCH /api/v1/admin/users/u2': () => json(anna),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Anna' }))
    const dialog = await screen.findByRole('dialog', { name: "Anna's account" })
    expect(within(dialog).queryByLabelText('New password')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Set a new password' }))
    const field = within(dialog).getByLabelText('New password')
    expect(field).toHaveAttribute('autocomplete', 'new-password')
    expect(
      within(dialog).getByText(
        'At least 8 characters. After saving, this is the one that works; the old password stops working.',
      ),
    ).toBeInTheDocument()
    await user.type(field, 'a reset password')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(bodyOf(calls, 'PATCH /api/v1/admin/users/u2')).toEqual({
        password: 'a reset password',
      })
    })
  })

  it('AC-11: the own row has no password button, a link to the Account tab instead', async () => {
    stubApi({ ...signedIn(), ...list(owner, anna) })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Örs' }))
    const dialog = await screen.findByRole('dialog', { name: "Örs's account" })
    expect(
      within(dialog).queryByRole('button', { name: 'Set a new password' }),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('link', { name: 'Change your own password on the Account tab.' }),
    ).toHaveAttribute('href', '/settings/account')
  })

  it('AC-12: the only admin sees the role and delete locked with their reasons', async () => {
    const calls = stubApi({ ...signedIn(), ...list(owner, anna) })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Örs' }))
    const dialog = await screen.findByRole('dialog', { name: "Örs's account" })
    const group = within(dialog).getByRole('radiogroup', { name: 'Role' })
    expect(group).toHaveAttribute('aria-disabled', 'true')
    expect(group).toHaveAccessibleDescription(
      "You're the only admin, so this can't change. Make someone else an admin first.",
    )
    await user.click(within(dialog).getByRole('radio', { name: 'User' }))
    expect(within(dialog).getByRole('radio', { name: 'Admin' })).toBeChecked()

    const remove = within(dialog).getByRole('button', { name: 'Delete user' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription("The only admin can't be deleted.")
    await user.click(remove)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(calls.some((call) => call.key.startsWith('PATCH'))).toBe(false)
  })

  it('AC-13: with another admin the own role can change, and giving it up moves to General', async () => {
    let current: object = me
    let users = [owner, { ...anna, isAdmin: true }]
    const calls = stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json(current),
      [usersRoute]: () => json({ users }),
      'PATCH /api/v1/admin/users/u1': () => {
        current = { ...me, isAdmin: false }
        users = [
          { ...owner, isAdmin: false },
          { ...anna, isAdmin: true },
        ]
        return json({ ...owner, isAdmin: false })
      },
      'GET /api/v1/transcription': () =>
        json({ state: 'off', engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' } }),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Örs' }))
    const dialog = await screen.findByRole('dialog', { name: "Örs's account" })
    expect(within(dialog).getByRole('radiogroup', { name: 'Role' })).not.toHaveAttribute(
      'aria-disabled',
    )
    await user.click(within(dialog).getByRole('radio', { name: 'User' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/settings/general')
    })
    expect(bodyOf(calls, 'PATCH /api/v1/admin/users/u1')).toEqual({ isAdmin: false })
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
  })

  it('AC-15: the own delete button is disabled and says why', async () => {
    stubApi({ ...signedIn(), ...list(owner, { ...anna, isAdmin: true }) })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Örs' }))
    const dialog = await screen.findByRole('dialog', { name: "Örs's account" })
    const remove = within(dialog).getByRole('button', { name: 'Delete user' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription("You can't delete yourself.")
    await user.click(remove)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('AC-16: Delete for good waits for the typed username, ignoring spaces and capitals', async () => {
    const calls = stubApi({
      ...signedIn(),
      ...list(owner, anna, bence),
      'DELETE /api/v1/admin/users/u3': () => new Response(null, { status: 204 }),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Edit Bence' }))
    await user.click(await screen.findByRole('button', { name: 'Delete user' }))
    const dialog = await screen.findByRole('alertdialog', { name: "Delete Bence's account?" })
    expect(
      within(dialog).getByText(
        "All of Bence's entries, recordings and files are deleted from the server for good. This can't be undone.",
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('bence.k', { selector: 'code' })).toBeInTheDocument()
    const confirm = within(dialog).getByRole('button', { name: 'Delete for good' })
    expect(confirm).toHaveAttribute('aria-disabled', 'true')
    const field = within(dialog).getByLabelText(/To confirm, type their username/)
    await user.type(field, 'bence.')
    await user.click(confirm)
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)

    await user.clear(field)
    await user.type(field, '  BENCE.K ')
    expect(confirm).not.toHaveAttribute('aria-disabled')
    await user.click(confirm)
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    expect(bodyOf(calls, 'DELETE /api/v1/admin/users/u3')).toEqual({
      confirmUsername: '  BENCE.K ',
    })
  })
})

describe('012-users-roles: who ran the transcript', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const withRecordings = (user: object, ...items: object[]) => ({
    ...signedIn(user),
    'GET /api/v1/entries/e1': () => json(entryBody),
    'GET /api/v1/entries/e1/recordings': () => json(items),
  })

  const transcriptBy = (model: string) =>
    recording({
      transcript: { ...recording().transcript, model },
    })

  const meta = async () => {
    const card = await screen.findByTestId('recording-card')
    return card.querySelector('.tag .mdl') as HTMLElement
  }

  it('AC-25: an admin sees the model and the provider name', async () => {
    stubApi(withRecordings(me, transcriptBy('whisper-large-v3-turbo-int8')))
    renderApp('/entries/e1')
    expect(await meta()).toHaveTextContent('Model: Turbo')
  })

  it('AC-25: an admin sees the provider name for a cloud transcript', async () => {
    stubApi(withRecordings(me, transcriptBy('soniox')))
    renderApp('/entries/e1')
    expect(await meta()).toHaveTextContent('Cloud service: Soniox')
  })

  it('AC-25: a basic user sees only Local for a local transcript, with the chip icon', async () => {
    stubApi(withRecordings({ ...me, isAdmin: false }, transcriptBy('whisper-large-v3-turbo-int8')))
    renderApp('/entries/e1')
    const label = await meta()
    expect(label).toHaveTextContent('Transcription: Local')
    expect(label).not.toHaveTextContent('Turbo')
    expect(label.querySelector('svg path')?.getAttribute('d')).toContain('M9 7h6')
  })

  it('AC-25: a basic user sees only Cloud for a cloud transcript, with the cloud icon', async () => {
    stubApi(withRecordings({ ...me, isAdmin: false }, transcriptBy('soniox')))
    renderApp('/entries/e1')
    const label = await meta()
    expect(label).toHaveTextContent('Transcription: Cloud')
    expect(label).not.toHaveTextContent('Soniox')
    expect(label.querySelector('svg path')?.getAttribute('d')).toContain('M7 18.5')
  })

  it('AC-25: in Hungarian the basic labels are Helyi and Felhő', async () => {
    await i18n.changeLanguage('hu')
    stubApi(
      withRecordings(
        { ...me, isAdmin: false, uiLanguage: 'hu' },
        transcriptBy('whisper-large-v3-turbo-int8'),
      ),
    )
    renderApp('/entries/e1')
    expect(await meta()).toHaveTextContent('Átírás: Helyi')
  })

  it('AC-25: an unknown model id shows nothing for either role', async () => {
    stubApi(withRecordings({ ...me, isAdmin: false }, transcriptBy('mystery-engine')))
    renderApp('/entries/e1')
    await screen.findByTestId('recording-card')
    expect(document.querySelector('.tag .mdl')).toBeNull()
  })
})
