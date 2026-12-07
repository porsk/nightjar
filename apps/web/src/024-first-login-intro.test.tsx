import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { freeSuggestions, tipsFor } from './routes/intro.tsx'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import { journal, pageOf } from './test-journals.ts'

const fresh = { ...me, introSeen: false, name: 'Dóra', isAdmin: false, uiLanguage: 'hu' }

const personal = journal({ id: 'j1', name: 'Napló', emoji: null })

const baseRoutes = (user: object = fresh, journals: object[] = [personal]) => ({
  'GET /api/v1/me': () => json(user),
  'GET /api/v1/journals': () => json({ journals, total: journals.length }),
  'GET /api/v1/transcription': () =>
    json({ state: 'ready', engine: { id: 'whisper', kind: 'local' } }),
  'POST /api/v1/me/intro/seen': () => new Response(null, { status: 204 }),
  'GET /api/v1/entries?date=2026-11-26': () => pageOf([]),
  'GET /api/v1/entries?limit=30': () => pageOf([]),
})

const callsTo = (calls: { key: string }[], key: string) =>
  calls.filter((call) => call.key === key).length

describe('024-first-login-intro: the intro', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const start = (path = '/', routes: Record<string, () => Response | Promise<Response>> = {}) => {
    const calls = stubApi({ ...baseRoutes(), ...routes })
    const user = userEvent.setup()
    renderApp(path)
    return { calls, user }
  }

  it.each(['/', '/timeline', '/entries/e1'])(
    'AC-3: a new user opening %s lands on intro step 1',
    async (path) => {
      start(path)
      expect(
        await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' }),
      ).toBeInTheDocument()
      expect(screen.getByText('1 / 4')).toBeInTheDocument()
    },
  )

  it('AC-3: a user who has seen it opens Ma directly', async () => {
    start('/', { 'GET /api/v1/me': () => json({ ...fresh, introSeen: true }) })
    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Dóra/ }),
    ).toBeInTheDocument()
  })

  it('AC-4: tips for an admin: off first, then family, mood and photos, search', () => {
    expect(tipsFor(true, true).map((tip) => tip.key)).toEqual([
      'adminOff',
      'family',
      'moodPhotos',
      'search',
    ])
    expect(tipsFor(true, false).map((tip) => tip.key)).toEqual([
      'recordings',
      'family',
      'moodPhotos',
      'search',
    ])
    expect(
      tipsFor(true, true)
        .filter((tip) => tip.admin)
        .map((tip) => tip.key),
    ).toEqual(['adminOff', 'family'])
  })

  it('AC-4: the admin sees step 1 without the password note and the admin tips on step 3', async () => {
    const { user } = start('/', {
      'GET /api/v1/me': () => json({ ...fresh, isAdmin: true }),
      'GET /api/v1/transcription': () =>
        json({ state: 'off', engine: { id: 'none', kind: 'local' } }),
    })
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    expect(screen.queryByText(/rendszergazda hozta létre/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    await screen.findByRole('heading', { name: 'Amit érdemes tudni' })
    const items = (await screen.findAllByRole('listitem')).map((item) => item.textContent)
    expect(items[0]).toContain('Az átírás még ki van kapcsolva')
    expect(items[0]).toContain('rendszergazda')
    expect(items[1]).toContain('Fiók a családnak')
    expect(items).toHaveLength(4)
  })

  it('AC-5: a basic user made by an admin sees the password note and the basic tips', async () => {
    const { user } = start('/', {
      'GET /api/v1/me': () => json({ ...fresh, createdByAdmin: true }),
    })
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    expect(screen.getByText(/A fiókodat a rendszergazda hozta létre/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    const items = (await screen.findAllByRole('listitem')).map((item) => item.textContent)
    expect(items[0]).toContain('A felvételből szöveg lesz')
    expect(items.some((text) => text.startsWith('Hangulat'))).toBe(true)
    expect(items.some((text) => text.startsWith('Fotók'))).toBe(true)
    expect(items.some((text) => text.startsWith('Beállítások'))).toBe(true)
  })

  it('AC-5: with transcription off a basic user sees "Felvételek" first', async () => {
    const { user } = start('/', {
      'GET /api/v1/transcription': () =>
        json({ state: 'off', engine: { id: 'none', kind: 'local' } }),
    })
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    expect((await screen.findAllByRole('listitem'))[0]?.textContent).toContain('Felvételek')
  })

  it('AC-6: Kezdjük shows step 2 with focus on its heading; Kihagyom most goes to Ma and marks it seen', async () => {
    const { user, calls } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    const heading = await screen.findByRole('heading', { name: 'Miről vezetnél naplót?' })
    expect(heading).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Bemutató bezárása' }))
    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Dóra/ }),
    ).toBeInTheDocument()
    expect(callsTo(calls, 'POST /api/v1/me/intro/seen')).toBe(1)
  })

  it('AC-6: Kihagyom most on step 1 goes to Ma and marks it seen', async () => {
    const { user, calls } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Dóra/ }),
    ).toBeInTheDocument()
    expect(callsTo(calls, 'POST /api/v1/me/intro/seen')).toBe(1)
  })

  it('AC-6: × works on step 3 and step 4 has none', async () => {
    const { user } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    await screen.findByRole('heading', { name: 'Amit érdemes tudni' })
    expect(screen.getByRole('button', { name: 'Bemutató bezárása' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tovább' }))
    await screen.findByRole('heading', { name: 'Kész is vagy' })
    expect(screen.queryByRole('button', { name: 'Bemutató bezárása' })).not.toBeInTheDocument()
  })

  it('AC-7: step 2 lists existing journals and five unticked suggestions with a disabled button', async () => {
    const { user } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await screen.findByRole('heading', { name: 'Miről vezetnél naplót?' })
    expect(screen.getByText('Meglévő naplóid:').parentElement).toHaveTextContent('Napló')
    const group = screen.getByRole('group', { name: 'Javaslatok' })
    const boxes = within(group).getAllByRole('checkbox')
    expect(boxes.map((box) => box.textContent)).toEqual([
      '💼Munka',
      '🌙Álmok',
      '🙏Hála',
      '✈️Utazás',
      '🏡Család',
    ])
    for (const box of boxes) expect(box).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('button', { name: 'Létrehozom' })).toBeDisabled()
    await user.click(boxes[0] as HTMLElement)
    await user.click(boxes[1] as HTMLElement)
    expect(screen.getByRole('button', { name: 'Létrehozom (2)' })).toBeEnabled()
  })

  it('AC-7: suggestions the user already has are left out, ignoring case and spaces', () => {
    const names = {
      work: 'Munka',
      dreams: 'Álmok',
      gratitude: 'Hála',
      travel: 'Utazás',
      family: 'Család',
    }
    const left = freeSuggestions([{ name: ' munka ' }, { name: 'Utazás' }], (key) => names[key])
    expect(left.map((chip) => chip.name)).toEqual(['Álmok', 'Hála', 'Család'])
  })

  it('AC-8: an own journal is added trimmed and ticked, and existing or suggested names do not add', async () => {
    const { user } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await screen.findByRole('heading', { name: 'Miről vezetnél naplót?' })
    await user.click(screen.getByRole('button', { name: 'Saját' }))
    const add = screen.getByRole('button', { name: 'Hozzáadás' })
    expect(add).toBeDisabled()
    const field = screen.getByLabelText('A saját napló neve')
    await user.type(field, ' Edzés ')
    await user.click(add)
    const edzes = within(screen.getByRole('group', { name: 'Javaslatok' })).getByRole('checkbox', {
      name: /Edzés/,
    })
    expect(edzes).toHaveAttribute('aria-checked', 'true')
    expect(field).toHaveValue('')
    await user.type(field, 'napló')
    await user.click(screen.getByRole('button', { name: 'Hozzáadás' }))
    expect(screen.getByText('Ez a név már foglalt.')).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, 'hála')
    await user.click(screen.getByRole('button', { name: 'Hozzáadás' }))
    expect(
      within(screen.getByRole('group', { name: 'Javaslatok' })).getAllByRole('checkbox'),
    ).toHaveLength(6)
    expect(screen.getByRole('checkbox', { name: /Hála/ })).toHaveAttribute('aria-checked', 'true')
  })

  const tickThree = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await screen.findByRole('heading', { name: 'Miről vezetnél naplót?' })
    await user.click(screen.getByRole('checkbox', { name: /Munka/ }))
    await user.click(screen.getByRole('checkbox', { name: /Álmok/ }))
    await user.click(screen.getByRole('button', { name: 'Saját' }))
    await user.type(screen.getByLabelText('A saját napló neve'), 'Edzés')
    await user.click(screen.getByRole('button', { name: 'Hozzáadás' }))
  }

  it('AC-9: three journals are created in chip order, then step 3 shows', async () => {
    const bodies: unknown[] = []
    const { user } = start('/', {
      'POST /api/v1/journals': () => json(journal({ id: `n${String(bodies.length)}` }), 201),
    })
    const fetchSpy = vi.mocked(globalThis.fetch)
    await tickThree(user)
    await user.click(screen.getByRole('button', { name: 'Létrehozom (3)' }))
    expect(await screen.findByRole('heading', { name: 'Amit érdemes tudni' })).toBeInTheDocument()
    const posts = fetchSpy.mock.calls
      .filter(([url, init]) => init?.method === 'POST' && url === '/api/v1/journals')
      .map(([, init]) => JSON.parse(init?.body as string) as object)
    expect(posts).toEqual([
      { name: 'Munka', emoji: '💼' },
      { name: 'Álmok', emoji: '🌙' },
      { name: 'Edzés' },
    ])
    bodies.push(posts)
  })

  it('AC-9: a failing second create stops with an alert, keeps the rest ticked and moves the made one up', async () => {
    let created = 0
    const journals = [personal]
    const { user } = start('/', {
      'GET /api/v1/journals': () => json({ journals: [...journals], total: journals.length }),
      'POST /api/v1/journals': () => {
        created += 1
        if (created === 2) return apiError(500, 'internal_error')
        journals.push(journal({ id: 'made', name: 'Munka', emoji: '💼', isDefault: false }))
        return json(journals.at(-1), 201)
      },
    })
    await tickThree(user)
    await user.click(screen.getByRole('button', { name: 'Létrehozom (3)' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nem sikerült létrehozni: Álmok, Edzés. Próbáld újra.',
    )
    expect(screen.getByRole('heading', { name: 'Miről vezetnél naplót?' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('Meglévő naplóid:').parentElement).toHaveTextContent('Munka')
    })
    expect(screen.queryByRole('checkbox', { name: /Munka/ })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Álmok/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: /Edzés/ })).toHaveAttribute('aria-checked', 'true')
  })

  it('AC-9: a journal_name_taken answer counts as already there', async () => {
    let created = 0
    const { user } = start('/', {
      'POST /api/v1/journals': () => {
        created += 1
        return created === 2
          ? apiError(409, 'journal_name_taken')
          : json(journal({ id: `n${String(created)}` }), 201)
      },
    })
    await tickThree(user)
    await user.click(screen.getByRole('button', { name: 'Létrehozom (3)' }))
    expect(await screen.findByRole('heading', { name: 'Amit érdemes tudni' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AC-10: Kihagyom most on step 2 makes nothing; Tovább and Kihagyom most on step 3 show step 4', async () => {
    const { user, calls } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    await screen.findByRole('heading', { name: 'Amit érdemes tudni' })
    expect(callsTo(calls, 'POST /api/v1/journals')).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    expect(await screen.findByRole('heading', { name: 'Kész is vagy' })).toBeInTheDocument()
  })

  it('AC-11: step 4 lists what was made, marks the intro seen and offers the recorder and Ma', async () => {
    const { user, calls } = start('/', {
      'POST /api/v1/journals': () => json(journal({ id: 'x' }), 201),
    })
    await tickThree(user)
    await user.click(screen.getByRole('button', { name: 'Létrehozom (3)' }))
    await screen.findByRole('heading', { name: 'Amit érdemes tudni' })
    await user.click(screen.getByRole('button', { name: 'Tovább' }))
    await screen.findByRole('heading', { name: 'Kész is vagy' })
    expect(screen.getByText('Létrehoztuk ezeket a naplókat:')).toBeInTheDocument()
    expect(screen.getByText('Közöttük a Ma oldal tetején váltasz.')).toBeInTheDocument()
    for (const name of ['Munka', 'Álmok', 'Edzés'])
      expect(screen.getAllByText(name).length).toBeGreaterThan(0)
    await waitFor(() => {
      expect(callsTo(calls, 'POST /api/v1/me/intro/seen')).toBe(1)
    })
    expect(screen.getByRole('button', { name: 'Első felvétel' })).toBeInTheDocument()
  })

  it('AC-11: a run that made nothing leaves the journal lines out, and Körülnézek opens Ma', async () => {
    const { user } = start()
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    await screen.findByRole('heading', { name: 'Kész is vagy' })
    expect(screen.queryByText('Létrehoztuk ezeket a naplókat:')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Körülnézek' }))
    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Dóra/ }),
    ).toBeInTheDocument()
  })

  it('AC-11: when marking seen fails the user carries on', async () => {
    const { user } = start('/', {
      'POST /api/v1/me/intro/seen': () => apiError(500, 'internal_error'),
    })
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kihagyom most' }))
    expect(
      await screen.findByRole('heading', { name: /^Jó (reggelt|napot|estét), Dóra/ }),
    ).toBeInTheDocument()
  })

  it('AC-12: Settings › Általános has no Súgó block, Névjegy has the Bemutató row that reopens the intro, with × going back to Névjegy and nothing sent', async () => {
    const calls = stubApi({
      ...baseRoutes({ ...fresh, introSeen: true }, [
        personal,
        journal({ id: 'j9', name: 'Munka', emoji: '💼', isDefault: false }),
      ]),
    })
    const user = userEvent.setup()
    renderApp('/settings/general')
    await screen.findByRole('radiogroup', { name: 'A felület nyelve' })
    expect(screen.queryByRole('heading', { name: 'Súgó' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Névjegy' }))
    expect(await screen.findByRole('heading', { name: 'Súgó' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: /Bemutató/ }))
    await screen.findByRole('heading', { name: 'Üdv a Nightjarban, Dóra!' })
    await user.click(screen.getByRole('button', { name: 'Kezdjük' }))
    await screen.findByRole('heading', { name: 'Miről vezetnél naplót?' })
    expect(screen.getByText('Meglévő naplóid:').parentElement).toHaveTextContent('Munka')
    expect(screen.queryByRole('checkbox', { name: /Munka/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Bemutató bezárása' }))
    expect(await screen.findByRole('heading', { name: 'Beállítások' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/settings/about')
    expect(callsTo(calls, 'POST /api/v1/me/intro/seen')).toBe(0)
  })
})
