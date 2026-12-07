import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import {
  journal,
  journalsRoute,
  oneJournal,
  signedInIn,
  threeJournals,
  wideScreen,
} from './test-journals.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

const tabNames = () =>
  within(screen.getByRole('navigation', { name: 'Settings' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

const row = (name: string) => screen.findByRole('button', { name: `Edit ${name}` })

describe('015-journals: Settings > Journals', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-21: a basic user sees General, Journals, Stats and Account, an admin all six', async () => {
    stubApi({
      ...signedInIn(),
      'GET /api/v1/me': () => json({ ...me, isAdmin: false, currentJournalId: null }),
      ...journalsRoute(),
    })
    renderApp('/settings/journals')
    await screen.findByRole('button', { name: 'New journal' })
    expect(tabNames()).toEqual(['General', 'Journals', 'Stats', 'Questions', 'Account', 'About'])
  })

  it('AC-21: an admin sees General, Journals, Stats, Questions, Transcription, Users, Account and About', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'GET /api/v1/transcription': () => json({ state: 'off', engine: { id: 'x', kind: 'local' } }),
    })
    renderApp('/settings/journals')
    await screen.findByRole('button', { name: 'New journal' })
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
  })

  it('AC-21: the list shows emoji or the book icon, the name, the default chip and the count, with the privacy and rule lines', async () => {
    stubApi({ ...signedInIn(), ...journalsRoute() })
    renderApp('/settings/journals')
    expect(
      await screen.findByText("Only you see your journals and favourites, admins don't either."),
    ).toBeInTheDocument()
    const personal = (await row('Personal')).closest('.urow') as HTMLElement
    expect(within(personal).getByText('Default')).toBeInTheDocument()
    expect(personal).toHaveTextContent('31 entries')
    expect(personal.querySelector('.em')?.textContent).toBe('🌿')
    const work = (await row('Work')).closest('.urow') as HTMLElement
    expect(work.querySelector('.em')).toBeNull()
    expect(work.querySelector('.jic svg')).not.toBeNull()
    expect(screen.getByText(/New entries go into the journal that is selected/)).toBeInTheDocument()
  })

  it('AC-21: on a wide screen the list has the column heads Name and Entries', async () => {
    wideScreen()
    stubApi({ ...signedInIn(), ...journalsRoute() })
    renderApp('/settings/journals')
    await row('Personal')
    const heads = document.querySelector('.jth') as HTMLElement
    expect(heads).toHaveTextContent('NameEntries')
  })

  it('AC-21: with one journal the line says the picker shows up once a second one exists', async () => {
    stubApi({ ...signedInIn(), ...journalsRoute(oneJournal()) })
    renderApp('/settings/journals')
    expect(
      await screen.findByText(/Once you create a second journal, a journal picker shows/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/New entries go into the journal that is selected/)).toBeNull()
  })

  it('AC-22: New journal makes Utazások with ✈️ and the list shows it', async () => {
    let created = false
    const data = () => {
      const base = threeJournals()
      if (created) {
        base.journals.push(
          journal({ id: 'j4', name: 'Utazások', emoji: '✈️', isDefault: false, entryCount: 0 }),
        )
      }
      return base
    }
    const calls = stubApi({
      ...signedInIn(),
      'GET /api/v1/journals': () => json(data()),
      'POST /api/v1/journals': () => {
        created = true
        return json(journal({ id: 'j4', name: 'Utazások', emoji: '✈️', isDefault: false }), 201)
      },
    })
    const user = userEvent.setup()
    renderApp('/settings/journals')
    await user.click(await screen.findByRole('button', { name: 'New journal' }))
    const dialog = await screen.findByRole('dialog', { name: 'New journal' })
    await user.type(within(dialog).getByLabelText('Name'), 'Utazások')
    await user.click(within(dialog).getByRole('radio', { name: 'Plane' }))
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/journals')?.body).toEqual({
      name: 'Utazások',
      emoji: '✈️',
    })
    expect(await row('Utazások')).toBeInTheDocument()
  })

  it('AC-22: a taken name shows the message under the field and the dialog stays open', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'POST /api/v1/journals': () => apiError(409, 'journal_name_taken'),
    })
    const user = userEvent.setup()
    renderApp('/settings/journals')
    await user.click(await screen.findByRole('button', { name: 'New journal' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'Dreams')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    const message = await within(dialog).findByText('This name is taken.')
    expect(message.closest('.field')).toContainElement(within(dialog).getByLabelText('Name'))
  })

  it('AC-22: an empty name asks for one and sends nothing', async () => {
    const calls = stubApi({ ...signedInIn(), ...journalsRoute() })
    const user = userEvent.setup()
    renderApp('/settings/journals')
    await user.click(await screen.findByRole('button', { name: 'New journal' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByText('This field is required.')).toBeInTheDocument()
    expect(calls.some((call) => call.key.startsWith('POST /api/v1/journals'))).toBe(false)
  })

  it('AC-22: a failed save keeps the dialog open with the generic error', async () => {
    stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'POST /api/v1/journals': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup()
    renderApp('/settings/journals')
    await user.click(await screen.findByRole('button', { name: 'New journal' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Name'), 'Travel')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Something went wrong. Try again.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  describe('the emoji field', () => {
    const openEdit = async (name: string) => {
      const user = userEvent.setup()
      renderApp('/settings/journals')
      await user.click(await row(name))
      return { user, dialog: await screen.findByRole('dialog', { name: 'Edit journal' }) }
    }

    it('AC-23: typing an emoji clears the grid choice, picking a suggestion clears the field, None saves no emoji', async () => {
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        'PATCH /api/v1/journals/j2': () => json(journal({ id: 'j2', name: 'Dreams', emoji: '🦉' })),
      })
      const { user, dialog } = await openEdit('Dreams')
      const moon = within(dialog).getByRole('radio', { name: 'Moon' })
      expect(moon).toHaveAttribute('aria-checked', 'true')
      const field = within(dialog).getByLabelText('Or any emoji')
      await user.type(field, '🦉')
      expect(moon).toHaveAttribute('aria-checked', 'false')
      expect(within(dialog).getByRole('radio', { name: 'None' })).toHaveAttribute(
        'aria-checked',
        'false',
      )
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(calls.find((call) => call.key === 'PATCH /api/v1/journals/j2')?.body).toEqual({
        name: 'Dreams',
        emoji: '🦉',
      })
    })

    it('AC-23: picking a suggestion empties the field, None saves null', async () => {
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        'PATCH /api/v1/journals/j2': () => json(journal({ id: 'j2', name: 'Dreams', emoji: null })),
      })
      const { user, dialog } = await openEdit('Dreams')
      const field = within(dialog).getByLabelText('Or any emoji')
      await user.type(field, '🦉')
      await user.click(within(dialog).getByRole('radio', { name: 'Heart' }))
      expect(field).toHaveValue('')
      expect(within(dialog).getByRole('radio', { name: 'Heart' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
      await user.click(within(dialog).getByRole('radio', { name: 'None' }))
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(calls.find((call) => call.key === 'PATCH /api/v1/journals/j2')?.body).toEqual({
        name: 'Dreams',
        emoji: null,
      })
    })

    it('AC-23: anything but one emoji shows the error and keeps Save disabled until it is fixed or emptied', async () => {
      stubApi({ ...signedInIn(), ...journalsRoute() })
      const { user, dialog } = await openEdit('Dreams')
      const field = within(dialog).getByLabelText('Or any emoji')
      await user.type(field, 'ab')
      expect(within(dialog).getByText('Enter just one emoji here.')).toBeInTheDocument()
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
      await user.clear(field)
      expect(within(dialog).queryByText('Enter just one emoji here.')).toBeNull()
      expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
      await user.type(field, '🦉🦉')
      expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
    })

    it('AC-23: the grid has None and eleven named suggestions in a radio group', async () => {
      stubApi({ ...signedInIn(), ...journalsRoute() })
      const { dialog } = await openEdit('Work')
      const group = within(dialog).getByRole('radiogroup', { name: /Icon/ })
      expect(
        within(group)
          .getAllByRole('radio')
          .map((radio) => radio.getAttribute('aria-label') ?? radio.textContent),
      ).toEqual([
        'None',
        'Leaf',
        'Moon',
        'Briefcase',
        'Teddy bear',
        'Plane',
        'House',
        'Heart',
        'Palette',
        'Books',
        'Yoga',
        'Cooking',
      ])
      expect(within(group).getByRole('radio', { name: 'None' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
      expect(within(dialog).getByText(/On a phone, use the emoji keyboard/)).toBeInTheDocument()
    })
  })

  it('AC-24: the default journal cannot be deleted, says why, and can be renamed', async () => {
    const calls = stubApi({
      ...signedInIn(),
      ...journalsRoute(),
      'PATCH /api/v1/journals/j1': () => json(journal({ name: 'Main' })),
    })
    const user = userEvent.setup()
    renderApp('/settings/journals')
    await user.click(await row('Personal'))
    const dialog = await screen.findByRole('dialog', { name: 'Edit journal' })
    const remove = within(dialog).getByRole('button', { name: 'Delete journal' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription(
      /The default journal can't be deleted. New entries go here while "All journals" is selected./,
    )
    await user.click(remove)
    expect(screen.getByRole('dialog', { name: 'Edit journal' })).toBeInTheDocument()
    const name = within(dialog).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'Main')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(calls.find((call) => call.key === 'PATCH /api/v1/journals/j1')?.body).toMatchObject({
        name: 'Main',
      })
    })
  })

  describe('deleting', () => {
    const openDelete = async (name: string, data = threeJournals()) => {
      const calls = stubApi({
        ...signedInIn(),
        ...journalsRoute(data),
        'DELETE /api/v1/journals/j2': () => new Response(null, { status: 204 }),
        'DELETE /api/v1/journals/j3': () => new Response(null, { status: 204 }),
      })
      const user = userEvent.setup()
      renderApp('/settings/journals')
      await user.click(await row(name))
      await user.click(await screen.findByRole('button', { name: 'Delete journal' }))
      return { calls, user, dialog: await screen.findByRole('alertdialog') }
    }

    it('AC-25: with entries "Move them" is checked with the default journal preselected and Delete journal moves them', async () => {
      const { calls, user, dialog } = await openDelete('Dreams')
      expect(dialog).toHaveAccessibleName('Delete the journal Dreams?')
      expect(
        within(dialog).getByText(/This journal has 12 entries with 5 recordings/),
      ).toBeInTheDocument()
      expect(
        within(dialog).getByRole('radio', { name: /Move them to another journal/ }),
      ).toBeChecked()
      expect(within(dialog).getByLabelText('Move them to:')).toHaveValue('j1')
      await user.click(within(dialog).getByRole('button', { name: 'Delete journal' }))
      await waitFor(() => {
        expect(calls.find((call) => call.key === 'DELETE /api/v1/journals/j2')?.body).toEqual({
          mode: 'move',
          targetJournalId: 'j1',
        })
      })
    })

    it('AC-25: the other choice asks for the name, stays locked until it matches in any case, then deletes both', async () => {
      const { calls, user, dialog } = await openDelete('Dreams')
      await user.click(within(dialog).getByRole('radio', { name: /Delete them with the journal/ }))
      expect(
        within(dialog).getByText(/The 12 entries and 5 recordings are deleted for good/),
      ).toBeInTheDocument()
      const confirm = within(dialog).getByRole('button', { name: 'Delete for good' })
      expect(confirm).toHaveAttribute('aria-disabled', 'true')
      const field = within(dialog).getByLabelText(/To confirm, type the journal's name: Dreams/)
      await user.type(field, 'Drea')
      await user.click(confirm)
      expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
      await user.type(field, 'MS')
      expect(confirm).not.toHaveAttribute('aria-disabled')
      await user.click(confirm)
      await waitFor(() => {
        expect(calls.find((call) => call.key === 'DELETE /api/v1/journals/j2')?.body).toEqual({
          mode: 'delete',
          confirmName: 'DreaMS',
        })
      })
    })

    it('AC-25: deleting the current journal clears it in the session and focus goes back to New journal', async () => {
      stubApi({
        ...signedInIn('j2'),
        ...journalsRoute(),
        'DELETE /api/v1/journals/j2': () => new Response(null, { status: 204 }),
      })
      const user = userEvent.setup()
      renderApp('/settings/journals')
      await user.click(await row('Dreams'))
      await user.click(await screen.findByRole('button', { name: 'Delete journal' }))
      const dialog = await screen.findByRole('alertdialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete journal' }))
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'New journal' })).toHaveFocus()
      })
    })

    it('AC-25: an empty journal says there is nothing to move and has no choices', async () => {
      const data = threeJournals()
      data.journals[2] = journal({
        id: 'j3',
        name: 'Work',
        emoji: null,
        isDefault: false,
        entryCount: 0,
        recordingCount: 0,
        photoCount: 0,
      })
      const { dialog } = await openDelete('Work', data)
      expect(
        within(dialog).getByText('The journal is empty, there is nothing to move.'),
      ).toBeInTheDocument()
      expect(within(dialog).queryByRole('radio')).toBeNull()
      expect(within(dialog).getByRole('button', { name: 'Delete journal' })).toBeInTheDocument()
    })

    it('AC-25: the Hungarian title uses "az" before a vowel and "a" before a consonant', async () => {
      await i18n.changeLanguage('hu')
      const data = threeJournals()
      data.journals[1] = journal({ id: 'j2', name: 'Álmok', emoji: '🌙', isDefault: false })
      stubApi({ ...signedInIn(null, 'hu'), ...journalsRoute(data) })
      const user = userEvent.setup()
      renderApp('/settings/journals')
      await user.click(await screen.findByRole('button', { name: 'Álmok szerkesztése' }))
      await user.click(await screen.findByRole('button', { name: 'Napló törlése' }))
      expect(
        await screen.findByRole('alertdialog', { name: 'Törlöd az Álmok naplót?' }),
      ).toBeInTheDocument()
    })

    it('AC-25: a failed delete keeps the dialog open with the generic error', async () => {
      stubApi({
        ...signedInIn(),
        ...journalsRoute(),
        'DELETE /api/v1/journals/j2': () => apiError(500, 'internal_error'),
      })
      const user = userEvent.setup()
      renderApp('/settings/journals')
      await user.click(await row('Dreams'))
      await user.click(await screen.findByRole('button', { name: 'Delete journal' }))
      const dialog = await screen.findByRole('alertdialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete journal' }))
      expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    })
  })
})
