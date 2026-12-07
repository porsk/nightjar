import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { wideScreen } from './test-journals.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'

const meRoute = (overrides: object = {}) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json({ ...me, uiLanguage: 'hu', ...overrides }),
})

const availability = (state: 'off' | 'ready') => ({
  'GET /api/v1/transcription': () =>
    json({ state, engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' } }),
})

/** The numbers of the mockup screen meA. */
const dora = {
  memberSince: '2026-03-14T10:00:00.000Z',
  lastSignInAt: '2026-12-06T07:12:00.000Z',
  journals: 4,
  entries: 312,
  voiceEntries: 198,
  writtenEntries: 114,
  recordings: 231,
  recordingMs: 2480 * 60_000,
  wordsWritten: 58_400,
  wordsSpoken: 309_800,
  photos: 86,
  favourites: 23,
}

const noEntries = {
  ...dora,
  memberSince: '2026-12-06T09:00:00.000Z',
  lastSignInAt: '2026-12-06T20:05:00.000Z',
  journals: 1,
  entries: 0,
  voiceEntries: 0,
  writtenEntries: 0,
  recordings: 0,
  recordingMs: 0,
  wordsWritten: 0,
  wordsSpoken: 0,
  photos: 0,
  favourites: 0,
}

const ownRoute = (stats: object) => ({ 'GET /api/v1/me/stats': () => json(stats) })

const tabNames = () =>
  within(screen.getByRole('navigation', { name: /^(Beállítások|Settings)$/ }))
    .getAllByRole('link')
    .map((link) => link.textContent)

const tileOf = (label: string) =>
  screen.getByText(label, { selector: '.tile .l' }).closest('.tile') as HTMLElement

const cards = () => [...document.querySelectorAll<HTMLElement>('.lad')]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('025-user-stats: the Stats tab', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
  })

  it('AC-8: a basic user has Általános, Naplók, Statisztika, Kérdések, Fiók, Névjegy in that order', async () => {
    stubApi({
      ...meRoute({ isAdmin: false }),
      ...availability('ready'),
      ...ownRoute(dora),
    })
    renderApp('/settings/stats')
    await screen.findByText('Tag vagy')
    expect(tabNames()).toEqual([
      'Általános',
      'Naplók',
      'Statisztika',
      'Kérdések',
      'Fiók',
      'Névjegy',
    ])
  })

  it('AC-8: an admin has Általános, Naplók, Statisztika, Kérdések, Átírás, Felhasználók, Fiók, Névjegy', async () => {
    stubApi({ ...meRoute(), ...availability('ready'), ...ownRoute(dora) })
    renderApp('/settings/stats')
    await screen.findByText('Tag vagy')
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

  it('AC-8: the tab shows the account lines, the tiles and the privacy line', async () => {
    stubApi({ ...meRoute(), ...availability('ready'), ...ownRoute(dora) })
    renderApp('/settings/stats')
    expect(
      await screen.findByText('Minden naplód együtt, az első bejegyzésedtől máig.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Tag vagy').parentElement).toHaveTextContent('2026. március 14. óta')
    expect(screen.getByText('Utolsó belépés').parentElement).toHaveTextContent('ma, 8:12')
    expect(screen.getByRole('heading', { level: 2, name: 'Számokban' })).toBeInTheDocument()

    const hero = tileOf('bejegyzés')
    expect(hero).toHaveTextContent('312')
    expect(hero).toHaveTextContent('198 hanggal')
    expect(hero).toHaveTextContent('114 írásban')
    expect(within(hero).getByRole('img', { name: '198 hanggal, 114 írásban' })).toBeInTheDocument()
    expect(tileOf('napló')).toHaveTextContent('4')
    expect(tileOf('hangfelvétel összesen')).toHaveTextContent('41 ó 20 p')
    expect(tileOf('hangfelvétel összesen')).toHaveTextContent('231 felvétel')
    expect(tileOf('leírt szó')).toHaveTextContent('58 400')
    expect(tileOf('elmondott szó')).toHaveTextContent('309 800')
    expect(tileOf('elmondott szó')).toHaveTextContent('a leiratok alapján')
    expect(tileOf('fotó')).toHaveTextContent('86')
    expect(tileOf('kedvenc')).toHaveTextContent('23')
    expect(
      screen.getByText(
        'A rendszergazda csak ilyen összesített számokat lát rólad. A bejegyzéseidet és a naplóid nevét soha.',
      ),
    ).toBeInTheDocument()
  })

  it('AC-8: the numbers are read again every time the tab opens', async () => {
    let calls = 0
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      'GET /api/v1/me/stats': () => {
        calls += 1
        return json({ ...dora, entries: 300 + calls })
      },
    })
    const first = renderApp('/settings/stats')
    expect(await screen.findByText('301')).toBeInTheDocument()
    first.unmount()
    renderApp('/settings/stats', first.client)
    expect(await screen.findByText('302')).toBeInTheDocument()
  })

  it('AC-8: a failing request shows the generic error', async () => {
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      'GET /api/v1/me/stats': () => apiError(500, 'internal_error'),
    })
    renderApp('/settings/stats')
    expect(await screen.findByRole('alert')).toHaveTextContent('Valami hiba történt. Próbáld újra.')
  })

  it('AC-8: in English the lines and labels read in English', async () => {
    await i18n.changeLanguage('en')
    stubApi({
      ...meRoute({ uiLanguage: 'en' }),
      ...availability('ready'),
      ...ownRoute(dora),
    })
    renderApp('/settings/stats')
    expect(await screen.findByText('Member since')).toBeInTheDocument()
    expect(screen.getByText('Member since').parentElement).toHaveTextContent('March 14, 2026')
    expect(screen.getByText('Last sign-in').parentElement).toHaveTextContent(/today, 8:12\sAM/)
    expect(tileOf('recorded in total')).toHaveTextContent('41 h 20 min')
    expect(tileOf('recorded in total')).toHaveTextContent('231 recordings')
    expect(tileOf('words spoken')).toHaveTextContent('from transcripts')
    expect(tileOf('entries')).toHaveTextContent('198 with voice')
    expect(tileOf('entries')).toHaveTextContent('114 written')
  })
})

describe('025-user-stats: next-book cards', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
  })

  const wordsRows: [number, string[], string, string, string][] = [
    [1200, [], 'Toldi', '10%', 'kb. 11 000 szó · még kb. 9 800 szó'],
    [5850, [], 'Toldi', '53%', 'kb. 11 000 szó · még kb. 5 200 szó'],
    [
      48_000,
      ['Toldi', 'A kis herceg', 'A Pál utcai fiúk'],
      'Harry Potter és a bölcsek köve',
      '62%',
      'kb. 77 000 szó · még kb. 29 000 szó',
    ],
    [
      368_200,
      [
        'Toldi',
        'A kis herceg',
        'A Pál utcai fiúk',
        'Harry Potter és a bölcsek köve',
        'A hobbit',
        'Egri csillagok',
      ],
      'A Gyűrűk Ura',
      '76%',
      'kb. 481 000 szó · még kb. 112 800 szó',
    ],
  ]

  it.each(wordsRows)(
    'AC-9: %i words show the passed books, the next one, the percent and what is left',
    async (total, passed, next, percent, under) => {
      stubApi({
        ...meRoute(),
        ...availability('ready'),
        ...ownRoute({ ...dora, wordsWritten: total, wordsSpoken: 0, recordingMs: 0 }),
      })
      renderApp('/settings/stats')
      await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
      expect(cards()).toHaveLength(1)
      const card = within(cards()[0] as HTMLElement)
      expect(card.getByRole('heading', { level: 3 })).toHaveTextContent('Szavakban')
      expect(card.queryAllByRole('listitem').map((item) => item.textContent)).toEqual(passed)
      const bar = card.getByRole('progressbar', { name: next })
      expect(bar).toHaveAttribute('aria-valuenow', percent.replace('%', ''))
      expect(bar).toHaveAttribute('aria-valuemin', '0')
      expect(bar).toHaveAttribute('aria-valuemax', '100')
      expect(card.getByText(percent)).toBeInTheDocument()
      expect(card.getByText(under)).toBeInTheDocument()
      expect(card.queryByText('Már túl vagy rajtuk:') !== null).toBe(passed.length > 0)
    },
  )

  it('AC-9: past the whole list the star line takes the place of the next book', async () => {
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      ...ownRoute({ ...dora, wordsWritten: 600_000, wordsSpoken: 0, recordingMs: 0 }),
    })
    renderApp('/settings/stats')
    expect(
      await screen.findByText('Az egész listán túl vagy. Most ott tartasz: 1,2 × A Gyűrűk Ura.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(cards()[0] as HTMLElement).getAllByRole('listitem')).toHaveLength(7)
  })

  it('AC-9: the sound card compares recording time with audiobooks', async () => {
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      ...ownRoute({ ...dora, wordsWritten: 1200, wordsSpoken: 0, recordingMs: 38 * 60_000 }),
    })
    renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
    expect(cards()).toHaveLength(2)
    const sound = within(cards()[1] as HTMLElement)
    expect(sound.getByRole('heading', { level: 3 })).toHaveTextContent('Hangban')
    expect(sound.getByRole('heading', { level: 3 })).toHaveTextContent('38 perc')
    expect(sound.getByRole('progressbar', { name: 'A kis herceg, hangoskönyv' })).toHaveAttribute(
      'aria-valuenow',
      '31',
    )
    expect(sound.getByText('A kis herceg, hangoskönyv')).toBeInTheDocument()
    expect(sound.getByText('31%')).toBeInTheDocument()
    expect(sound.getByText('kb. 2 óra · még kb. 80 perc')).toBeInTheDocument()
  })

  it('AC-9: 2,480 minutes pass four audiobooks and head for A Gyűrűk Ura', async () => {
    stubApi({ ...meRoute(), ...availability('ready'), ...ownRoute(dora) })
    renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
    const sound = within(cards()[1] as HTMLElement)
    expect(
      sound.getByText('A felvételeid már hosszabbak, mint ezek a hangoskönyvek:'),
    ).toBeVisible()
    expect(sound.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'A kis herceg',
      'Harry Potter és a bölcsek köve',
      'A hobbit',
      'Egri csillagok',
    ])
    expect(sound.getByText('63%')).toBeInTheDocument()
    expect(sound.getByText('kb. 65 óra · még kb. 24 óra')).toBeInTheDocument()
    expect(sound.getByRole('heading', { level: 3 })).toHaveTextContent('41 ó 20 p')
  })

  it('AC-9: in English the list holds world classics only', async () => {
    await i18n.changeLanguage('en')
    stubApi({
      ...meRoute({ uiLanguage: 'en' }),
      ...availability('ready'),
      ...ownRoute({ ...dora, wordsWritten: 1200, wordsSpoken: 0, recordingMs: 0 }),
    })
    renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Measured in books' })
    expect(screen.getByRole('progressbar', { name: 'The Little Prince' })).toHaveAttribute(
      'aria-valuenow',
      '7',
    )
    expect(screen.getByText('about 16,000 words · about 14,800 words to go')).toBeInTheDocument()
    expect(screen.queryByText('Toldi')).not.toBeInTheDocument()
  })

  it('AC-9: with no recordings there is no sound card, and a user with recordings but no transcripts starts at the first book', async () => {
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      ...ownRoute({ ...dora, wordsWritten: 0, wordsSpoken: 0, recordingMs: 0 }),
    })
    const view = renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
    expect(cards()).toHaveLength(1)
    expect(screen.getByRole('progressbar', { name: 'Toldi' })).toHaveAttribute('aria-valuenow', '0')
    view.unmount()
    vi.unstubAllGlobals()
    stubApi({
      ...meRoute(),
      ...availability('ready'),
      ...ownRoute({ ...dora, wordsWritten: 0, wordsSpoken: 0, recordingMs: 600_000 }),
    })
    renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
    expect(cards()).toHaveLength(2)
    expect(screen.getByRole('progressbar', { name: 'Toldi' })).toBeInTheDocument()
  })
})

describe('025-user-stats: a new user and transcription off', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
  })

  it('AC-10: a user with no entries sees the account lines, the empty block and the first book', async () => {
    stubApi({ ...meRoute(), ...availability('ready'), ...ownRoute(noEntries) })
    renderApp('/settings/stats')
    expect(await screen.findByText('Itt fogod látni, mennyit meséltél')).toBeInTheDocument()
    expect(screen.getByText('Tag vagy').parentElement).toHaveTextContent('2026. december 6. óta')
    expect(screen.getByText('Utolsó belépés').parentElement).toHaveTextContent('ma, 21:05')
    expect(screen.getByText('Az első könyv a listán: Toldi, kb. 11 000 szó.')).toBeInTheDocument()
    expect(screen.getByText(/^A rendszergazda csak ilyen összesített/)).toBeInTheDocument()
    expect(document.querySelector('.tile')).toBeNull()
    expect(document.querySelector('.lad')).toBeNull()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('AC-10: in English the first book is The Little Prince', async () => {
    await i18n.changeLanguage('en')
    stubApi({
      ...meRoute({ uiLanguage: 'en' }),
      ...availability('ready'),
      ...ownRoute(noEntries),
    })
    renderApp('/settings/stats')
    expect(await screen.findByText('This is where your story adds up')).toBeInTheDocument()
    expect(
      screen.getByText('First book on the list: The Little Prince, about 16,000 words.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Last sign-in').parentElement).toHaveTextContent(/today, 9:05\sPM/)
  })

  it('AC-11: with transcription off and nothing spoken the tile shows a dash and why, and the hint says only written words count', async () => {
    stubApi({
      ...meRoute(),
      ...availability('off'),
      ...ownRoute({ ...dora, wordsSpoken: 0, recordingMs: 365 * 60_000 }),
    })
    renderApp('/settings/stats')
    const tile = await waitFor(() => {
      const found = tileOf('elmondott szó')
      expect(found).toHaveTextContent('–')
      return found
    })
    expect(tile).toHaveTextContent('Az átírás ki van kapcsolva')
    expect(within(tile).getByText('–')).toHaveAttribute('aria-hidden', 'true')
    expect(
      screen.getByText(
        'Most csak a leírt szavaid számítanak, mert az átírás ki van kapcsolva ezen a szerveren. A felvételeid hossza így is beszámít.',
      ),
    ).toBeInTheDocument()
    expect(cards()).toHaveLength(2)
    expect(within(cards()[0] as HTMLElement).getByRole('heading', { level: 3 })).toHaveTextContent(
      '58 400 szó',
    )
  })

  it('AC-11: with transcription off but old transcripts the number and the normal hint stay', async () => {
    stubApi({
      ...meRoute(),
      ...availability('off'),
      ...ownRoute({ ...dora, wordsSpoken: 4700 }),
    })
    renderApp('/settings/stats')
    await screen.findByRole('heading', { level: 2, name: 'Könyvekben mérve' })
    await waitFor(() => {
      expect(
        screen.getByText('Leírt és elmondott szavaid együtt. A könyvek hossza kerekített.'),
      ).toBeInTheDocument()
    })
    expect(tileOf('elmondott szó')).toHaveTextContent('4 700')
    expect(tileOf('elmondott szó')).toHaveTextContent('a leiratok alapján')
  })
})

const wholeList = [
  { id: 'u1', name: 'Örs', username: 'owner', isAdmin: true },
  { id: 'u2', name: 'Anna', username: 'anna', isAdmin: false },
  { id: 'u3', name: 'Kati', username: 'kati.m', isAdmin: false },
  { id: 'u4', name: 'Bence', username: 'bence.k', isAdmin: false },
].map((user, index) => ({
  ...user,
  createdAt: '2026-11-12T10:00:00.000Z',
  lastSignInAt: [
    '2026-12-06T07:12:00.000Z',
    '2026-12-05T20:40:00.000Z',
    '2026-10-30T10:00:00.000Z',
    null,
  ][index],
}))

const anna = {
  memberSince: '2026-11-03T10:00:00.000Z',
  lastSignInAt: '2026-12-05T20:40:00.000Z',
  journals: 1,
  entries: 9,
  voiceEntries: 5,
  writtenEntries: 4,
  recordings: 6,
  recordingMs: 38 * 60_000,
  wordsWritten: 1150,
  wordsSpoken: 4700,
}

describe('025-user-stats: Users list', () => {
  const usersRoutes = {
    ...meRoute(),
    'GET /api/v1/admin/users': () => json({ users: wholeList }),
  }

  it('AC-12: on a phone each row says when the user signed in', async () => {
    await i18n.changeLanguage('hu')
    stubApi(usersRoutes)
    renderApp('/settings/users')
    await screen.findByRole('button', { name: 'Anna szerkesztése' })
    const row = (name: string) =>
      screen.getByRole('button', { name: `${name} szerkesztése` }).closest('.urow') ?? document.body
    expect(row('Örs')).toHaveTextContent('Belépett: ma, 8:12')
    expect(row('Anna')).toHaveTextContent('Belépett: tegnap, 21:40')
    expect(row('Kati')).toHaveTextContent('Belépett: október 30.')
    expect(row('Bence')).toHaveTextContent('Még nem lépett be')
    expect(row('Bence')).not.toHaveTextContent('Belépett')
    expect(
      screen.getByText(
        'Itt csak összesített számok látszanak. Mások bejegyzéseit és naplóik nevét a rendszergazdák sem látják.',
      ),
    ).toBeInTheDocument()
  })

  it('AC-12: in English the labels read Signed in today, 8:12 AM and so on', async () => {
    await i18n.changeLanguage('en')
    stubApi({
      ...usersRoutes,
      'GET /api/v1/me': () => json({ ...me, uiLanguage: 'en' }),
    })
    renderApp('/settings/users')
    await screen.findByRole('button', { name: 'Edit Anna' })
    const row = (name: string) =>
      screen.getByRole('button', { name: `Edit ${name}` }).closest('.urow') as HTMLElement
    expect(row('Örs')).toHaveTextContent(/Signed in today, 8:12\sAM/)
    expect(row('Anna')).toHaveTextContent(/Signed in yesterday, 9:40\sPM/)
    expect(row('Kati')).toHaveTextContent('Signed in October 30')
    expect(row('Bence')).toHaveTextContent("Hasn't signed in yet")
    expect(
      screen.getByText(
        "Only totals show here. Admins can't see other people's entries or journal names either.",
      ),
    ).toBeInTheDocument()
  })

  it('AC-12: on a desktop the list has a Last sign-in column and no created date', async () => {
    await i18n.changeLanguage('hu')
    wideScreen()
    stubApi(usersRoutes)
    renderApp('/settings/users')
    await screen.findByRole('button', { name: 'Anna szerkesztése' })
    const heads = document.querySelector('.uth') as HTMLElement
    expect(heads).toHaveTextContent('NévFelhasználónévSzerepUtolsó belépés')
    expect(heads).not.toHaveTextContent('Létrehozva')
    const row = screen.getByRole('button', { name: 'Anna szerkesztése' }).closest('.urow')
    expect(row).toHaveTextContent('tegnap, 21:40')
    expect(row).not.toHaveTextContent('Belépett')
    expect(row).not.toHaveTextContent('2026')
  })
})

describe('025-user-stats: the overview in the edit dialog', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('hu')
  })

  const dialogRoutes = (stats: () => Response) => ({
    ...meRoute(),
    'GET /api/v1/admin/users': () => json({ users: wholeList }),
    'GET /api/v1/admin/users/u2/stats': stats,
  })

  it('AC-13: the dialog starts with the Áttekintés block above the name field', async () => {
    stubApi(dialogRoutes(() => json(anna)))
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Anna szerkesztése' }))
    const dialog = await screen.findByRole('dialog', { name: 'Anna fiókja' })
    const heading = await within(dialog).findByRole('heading', { level: 3, name: 'Áttekintés' })
    const block = heading.closest('.ov') as HTMLElement
    await within(block).findByText('2026. november 3. óta')
    const entry = (term: string) => within(block).getByText(term).closest('div') as HTMLElement
    expect(entry('Tag')).toHaveTextContent('2026. november 3. óta')
    expect(entry('Utolsó belépés')).toHaveTextContent('tegnap, 21:40')
    expect(entry('Naplók')).toHaveTextContent('1')
    expect(entry('Bejegyzések')).toHaveTextContent('9')
    expect(entry('Bejegyzések')).toHaveTextContent('5 hanggal, 4 írásban')
    expect(entry('Hangfelvétel')).toHaveTextContent('38 perc')
    expect(entry('Hangfelvétel')).toHaveTextContent('6 felvétel')
    expect(entry('Szavak')).toHaveTextContent('5 850')
    expect(entry('Szavak')).toHaveTextContent('1 150 leírt, 4 700 elmondott')
    expect(
      within(block).getByText(
        'Csak összesített számok. A bejegyzéseit és a naplói nevét nem látod.',
      ),
    ).toBeInTheDocument()
    const name = within(dialog).getByLabelText('Név')
    expect(heading.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block.querySelector('dl')).not.toBeNull()
  })

  it('AC-13: with the request failing the block shows the generic error and saving the name still works', async () => {
    const calls = stubApi({
      ...dialogRoutes(() => apiError(500, 'internal_error')),
      'PATCH /api/v1/admin/users/u2': () => json({ ...wholeList[1], name: 'Annabella' }),
    })
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Anna szerkesztése' }))
    const dialog = await screen.findByRole('dialog', { name: 'Anna fiókja' })
    const block = (await within(dialog).findByRole('heading', { name: 'Áttekintés' })).closest(
      '.ov',
    ) as HTMLElement
    expect(await within(block).findByRole('alert')).toHaveTextContent(
      'Valami hiba történt. Próbáld újra.',
    )
    const name = within(dialog).getByLabelText('Név')
    await user.clear(name)
    await user.type(name, 'Annabella')
    await user.click(within(dialog).getByRole('button', { name: 'Mentés' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(calls.find((call) => call.key === 'PATCH /api/v1/admin/users/u2')?.body).toEqual({
      name: 'Annabella',
    })
  })

  it('AC-13: the numbers are asked for again each time the dialog opens', async () => {
    let asked = 0
    stubApi(
      dialogRoutes(() => {
        asked += 1
        return json({ ...anna, journals: asked })
      }),
    )
    const user = userEvent.setup()
    renderApp('/settings/users')
    await user.click(await screen.findByRole('button', { name: 'Anna szerkesztése' }))
    let dialog = await screen.findByRole('dialog', { name: 'Anna fiókja' })
    await waitFor(() => {
      expect(within(dialog).getByText('Naplók').closest('div')).toHaveTextContent('1')
    })
    await user.click(within(dialog).getByRole('button', { name: 'Mégse' }))
    await user.click(screen.getByRole('button', { name: 'Anna szerkesztése' }))
    dialog = await screen.findByRole('dialog', { name: 'Anna fiókja' })
    await waitFor(() => {
      expect(within(dialog).getByText('Naplók').closest('div')).toHaveTextContent('2')
    })
  })
})
