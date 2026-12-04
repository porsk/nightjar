import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { entryDeleteText, mediaItems } from './delete-text.ts'
import { FakeXhr, entryBody, installXhrFake, recording } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const photo = (n: number, entryId = 'e1') => ({
  id: `p${String(n)}`,
  entryId,
  width: 800,
  height: 600,
  createdAt: `2026-11-26T19:4${String(n % 10)}:00.000Z`,
})

const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
const jpegFile = (name: string) => new File([jpegBytes], name, { type: 'image/jpeg' })

const signedIn = (language: 'en' | 'hu' = 'en') => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json({ ...me, uiLanguage: language }),
})

const item = (overrides: object = {}) => ({
  id: 'e1',
  entryDate: '2026-11-26',
  createdAt: '2026-11-26T19:42:00.000Z',
  excerpt: 'A day with words',
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  mood: null,
  journalId: 'j1',
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
  ...overrides,
})

const input = () => screen.getByTestId('photo-input')

beforeEach(async () => {
  await i18n.changeLanguage('en')
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
  )
  window.URL.createObjectURL = () => 'blob:x'
  window.URL.revokeObjectURL = () => undefined
  installXhrFake()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('018-photos: the writer', () => {
  it('AC-18: the writer of a new entry has "Add photos" under the text, a picker for JPEG, PNG and WebP with several files and no capture', async () => {
    stubApi(signedIn())
    renderApp('/write')
    expect(await screen.findByRole('button', { name: 'Add photos' })).toBeInTheDocument()
    const file = input()
    expect(file).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp')
    expect(file).toHaveAttribute('multiple')
    expect(file).not.toHaveAttribute('capture')
  })

  it('AC-19: two photos in a new entry with no text make one entry, upload to it, move to its edit page and later text goes to the same entry', async () => {
    const server: ReturnType<typeof photo>[] = []
    const calls = stubApi({
      ...signedIn(),
      'POST /api/v1/entries': () => json({ ...entryBody, bodyMd: '' }, 201),
      'PATCH /api/v1/entries/e1': () => json({ ...entryBody, bodyMd: 'later' }),
      'GET /api/v1/entries/e1/photos': () => json(server),
    })
    renderApp('/write')
    await userEvent.upload(await screen.findByTestId('photo-input'), [
      jpegFile('a.jpg'),
      jpegFile('b.jpg'),
    ])
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(FakeXhr.instances[0]?.url).toBe('/api/v1/entries/e1/photos')
    server.push(photo(1))
    act(() => {
      FakeXhr.instances[0]?.respond(201, photo(1))
    })
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(2)
    })
    expect(FakeXhr.instances[1]?.url).toBe('/api/v1/entries/e1/photos')
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
    })

    fireEvent.change(screen.getByLabelText('Entry text'), { target: { value: 'later' } })
    await waitFor(
      () => {
        expect(calls.filter((call) => call.key === 'PATCH /api/v1/entries/e1')).toHaveLength(1)
      },
      { timeout: 6000 },
    )
    expect(calls.filter((call) => call.key === 'POST /api/v1/entries')).toHaveLength(1)
  })

  it('AC-20: four photos go one at a time in pick order, with their states, and every part is named photo', async () => {
    const server: ReturnType<typeof photo>[] = []
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json(server),
    })
    renderApp('/entries/e1/edit')
    await userEvent.upload(await screen.findByTestId('photo-input'), [
      jpegFile('IMG_1.jpg'),
      jpegFile('IMG_2.jpg'),
      jpegFile('IMG_3.jpg'),
      jpegFile('IMG_4.jpg'),
    ])
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(screen.getAllByText('Waiting')).toHaveLength(3)
    act(() => {
      FakeXhr.instances[0]?.progress(64, 100)
    })
    expect(screen.getByText('64%')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Uploading' })).toHaveAttribute(
      'aria-valuenow',
      '64',
    )
    for (let at = 0; at < 4; at++) {
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(at + 1)
      })
      if (at === 2) expect(screen.getByText('2 of 4 uploaded')).toBeInTheDocument()
      server.push(photo(at + 1))
      act(() => {
        FakeXhr.instances[at]?.respond(201, photo(at + 1))
      })
    }
    expect(await screen.findByText('4 photos')).toBeInTheDocument()
    for (const request of FakeXhr.instances) {
      const form = request.body as FormData
      const part = form.get('photo')
      expect(part).toBeInstanceOf(File)
      expect((part as File).name).toBe('photo')
      expect([...form.keys()]).toEqual(['photo'])
    }
  })

  it('AC-21: the × on a finished tile deletes the photo at once, with no dialog', async () => {
    let server = [photo(1), photo(2)]
    const calls = stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json(server),
      'DELETE /api/v1/photos/p1': () => {
        server = [photo(2)]
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/entries/e1/edit')
    const remove = await screen.findAllByRole('button', { name: /^Remove photo / })
    await userEvent.click(remove[0] as HTMLElement)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(calls.some((call) => call.key === 'DELETE /api/v1/photos/p1')).toBe(true)
    })
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^Open photo/ })).toHaveLength(1)
    })
  })

  it('AC-22: a file that is too big, a PDF and a HEIC file are not uploaded and each gets its own message that can be closed', async () => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json([]),
    })
    renderApp('/entries/e1/edit')
    const big = new File([jpegBytes], 'DSC_0192.jpg', { type: 'image/jpeg' })
    Object.defineProperty(big, 'size', { value: 31_000_000 })
    const pdf = new File([new TextEncoder().encode('%PDF-1.4 fake pdf data here')], 'jegyzet.pdf')
    const heic = new File(
      [Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 1, 1, 1, 1])],
      'IMG_2041.HEIC',
    )
    await userEvent.upload(await screen.findByTestId('photo-input'), [big, pdf, heic], {
      applyAccept: false,
    })
    const alerts = await screen.findAllByRole('alert')
    expect(alerts).toHaveLength(3)
    expect(alerts[0]).toHaveTextContent('DSC_0192.jpg: too big (31 MB)')
    expect(alerts[0]).toHaveTextContent('A photo can be up to 25 MB.')
    expect(alerts[1]).toHaveTextContent("jegyzet.pdf: this isn't a photo")
    expect(alerts[2]).toHaveTextContent("IMG_2041.HEIC: we can't open this format")
    expect(FakeXhr.instances).toHaveLength(0)
    await userEvent.click(
      within(alerts[1] as HTMLElement).getByRole('button', { name: 'Close message' }),
    )
    expect(screen.getAllByRole('alert')).toHaveLength(2)
  })

  it('AC-22: in Hungarian the messages are the Hungarian ones', async () => {
    await i18n.changeLanguage('hu')
    stubApi({
      ...signedIn('hu'),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json([]),
    })
    renderApp('/entries/e1/edit')
    const pdf = new File([new TextEncoder().encode('%PDF-1.4 fake pdf data here')], 'jegyzet.pdf')
    await userEvent.upload(await screen.findByTestId('photo-input'), [pdf], { applyAccept: false })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('jegyzet.pdf: ez nem fotó')
    expect(alert).toHaveTextContent('JPEG, PNG vagy WebP képet tölthetsz fel.')
  })

  it('AC-23: a dropped connection leaves the tile as failed, "Try again" uploads it and the queue goes on meanwhile', async () => {
    const server: ReturnType<typeof photo>[] = []
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json(server),
    })
    renderApp('/entries/e1/edit')
    await userEvent.upload(await screen.findByTestId('photo-input'), [
      jpegFile('a.jpg'),
      jpegFile('b.jpg'),
    ])
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    act(() => {
      FakeXhr.instances[0]?.fail()
    })
    expect(await screen.findByText('Failed')).toBeInTheDocument()
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(2)
    })
    server.push(photo(2))
    act(() => {
      FakeXhr.instances[1]?.respond(201, photo(2))
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(3)
    })
    server.push(photo(1))
    act(() => {
      FakeXhr.instances[2]?.respond(201, photo(1))
    })
    await waitFor(() => {
      expect(screen.queryByText('Failed')).not.toBeInTheDocument()
    })
    expect(await screen.findByText('2 photos')).toBeInTheDocument()
  })

  it('AC-24: with 18 photos picking 5 uploads 2, the add tile goes and the limit note shows; with 20 on opening there is no add tile', async () => {
    const eighteen = Array.from({ length: 18 }, (_, at) => photo(at))
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json(eighteen),
    })
    renderApp('/entries/e1/edit')
    await screen.findAllByRole('button', { name: /^Open photo/ })
    await userEvent.upload(
      screen.getByTestId('photo-input'),
      Array.from({ length: 5 }, (_, at) => jpegFile(`${String(at)}.jpg`)),
    )
    expect(
      await screen.findByText(
        'An entry can hold up to 20 photos. To add a new one, delete one first.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
  })

  it('AC-24: an entry that opens with 20 photos has no add tile and shows the note', async () => {
    const twenty = Array.from({ length: 20 }, (_, at) => photo(at))
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/photos': () => json(twenty),
    })
    renderApp('/entries/e1/edit')
    await screen.findAllByRole('button', { name: /^Open photo/ })
    expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeInTheDocument()
    expect(screen.getByText(/up to 20 photos/)).toBeInTheDocument()
  })
})

describe('018-photos: the entry page and the viewer', () => {
  const five = Array.from({ length: 5 }, (_, at) => photo(at + 1))

  const open = async (photos = five, recordings: object[] = [recording()]) => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json({ ...entryBody, bodyMd: 'Some text' }),
      'GET /api/v1/entries/e1/photos': () => json(photos),
      'GET /api/v1/entries/e1/recordings': () => json(recordings),
    })
    renderApp('/entries/e1')
    await screen.findByTestId('entry-body')
  }

  it('AC-25: the "Photos" section sits between the text and the recordings with 5 tiles and an add tile', async () => {
    await open()
    const section = await screen.findByRole('region', { name: 'Photos' })
    expect(within(section).getByText('5 photos')).toBeInTheDocument()
    for (let n = 1; n <= 5; n++) {
      expect(
        within(section).getByRole('button', { name: `Open photo ${String(n)}` }),
      ).toBeInTheDocument()
    }
    expect(within(section).getByRole('button', { name: 'Photo' })).toBeInTheDocument()
    const body = screen.getByTestId('entry-body')
    await screen.findByTestId('recording-card')
    expect(body.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      section.compareDocumentPosition(screen.getByText('Recordings')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('AC-25: an entry without photos has no section and "Add photos" in the add row', async () => {
    await open([])
    await screen.findByTestId('recording-card')
    expect(screen.queryByRole('region', { name: 'Photos' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeInTheDocument()
  })

  it('AC-25: a thumbnail that fails to load becomes a placeholder that still opens the viewer', async () => {
    await open()
    const section = await screen.findByRole('region', { name: 'Photos' })
    const tile = within(section).getByRole('button', { name: 'Open photo 1' })
    fireEvent.error(tile.querySelector('img') as HTMLImageElement)
    expect(within(tile).getByRole('img', { name: "The photo can't be loaded" })).toBeInTheDocument()
    await userEvent.click(tile)
    expect(await screen.findByRole('dialog', { name: 'Photo 1 of 5' })).toBeInTheDocument()
  })

  it('AC-26: the viewer opens on the tile with focus on Close, arrows and keys page without wrapping, Esc closes and gives focus back', async () => {
    await open()
    const tile = await screen.findByRole('button', { name: 'Open photo 2' })
    await userEvent.click(tile)
    const viewer = await screen.findByRole('dialog', { name: 'Photo 2 of 5' })
    expect(within(viewer).getByRole('img', { name: 'Photo 2' })).toHaveAttribute(
      'src',
      '/api/v1/photos/p2',
    )
    expect(within(viewer).getByRole('button', { name: 'Close' })).toHaveFocus()
    await userEvent.click(within(viewer).getByRole('button', { name: 'Next photo' }))
    expect(screen.getByRole('dialog', { name: 'Photo 3 of 5' })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('dialog', { name: 'Photo 1 of 5' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous photo' })).toBeDisabled()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('dialog', { name: 'Photo 5 of 5' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(tile).toHaveFocus()
  })

  it('AC-26: a swipe to the left shows the next photo', async () => {
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Open photo 2' }))
    const viewer = await screen.findByRole('dialog', { name: 'Photo 2 of 5' })
    const stage = viewer.querySelector('.pv-stage') as HTMLElement
    fireEvent.pointerDown(stage, { clientX: 300, pointerId: 1 })
    fireEvent.pointerUp(stage, { clientX: 100, pointerId: 1 })
    expect(screen.getByRole('dialog', { name: 'Photo 3 of 5' })).toBeInTheDocument()
  })

  it('AC-27: Download is a link to the download address of the photo', async () => {
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Open photo 2' }))
    const link = within(await screen.findByRole('dialog')).getByRole('link', { name: 'Download' })
    expect(link).toHaveAttribute('href', '/api/v1/photos/p2?download=1')
  })

  it('AC-28: deleting asks first with Cancel focused, then shows the next photo, the previous one at the end, and closes on the last', async () => {
    let server = [photo(1), photo(2), photo(3)]
    stubApi({
      ...signedIn(),
      'GET /api/v1/entries/e1': () => json({ ...entryBody, bodyMd: 'Some text' }),
      'GET /api/v1/entries/e1/photos': () => json(server),
      'GET /api/v1/entries/e1/recordings': () => json([]),
      'DELETE /api/v1/photos/p2': () => {
        server = [photo(1), photo(3)]
        return new Response(null, { status: 204 })
      },
      'DELETE /api/v1/photos/p3': () => {
        server = [photo(1)]
        return new Response(null, { status: 204 })
      },
      'DELETE /api/v1/photos/p1': () => {
        server = []
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/entries/e1')
    await userEvent.click(await screen.findByRole('button', { name: 'Open photo 2' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete photo' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Delete this photo?' })
    expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog', { name: 'Photo 2 of 3' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete photo' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    )
    expect(await screen.findByRole('dialog', { name: 'Photo 2 of 2' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Photo 2' })).toHaveAttribute('src', '/api/v1/photos/p3')

    await userEvent.click(screen.getByRole('button', { name: 'Delete photo' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    )
    expect(await screen.findByRole('dialog', { name: 'Photo 1 of 1' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete photo' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.queryByRole('region', { name: 'Photos' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeInTheDocument()
  })

  it('AC-29: the entry delete dialog names the recordings and photos, and says what it always said without photos', async () => {
    await open(five, [recording()])
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      "The entry is deleted from the server for good, together with 1 recording and 5 photos. This can't be undone.",
    )
  })

  it('AC-29: with photos only it names only the photos, without photos it keeps its text', async () => {
    await open(five, [])
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      "The entry is deleted from the server for good, together with 5 photos. This can't be undone.",
    )
  })

  it('AC-29: the texts are built the same way in both languages, for the entry and for the journal', () => {
    const t = i18n.getFixedT('hu')
    expect(entryDeleteText(t, 1, 5)).toBe(
      'A bejegyzés 1 hangfelvétellel és 5 fotóval együtt végleg törlődik a szerverről. Ezt nem lehet visszavonni.',
    )
    expect(entryDeleteText(t, 0, 5)).toContain('A bejegyzés 5 fotóval együtt')
    expect(entryDeleteText(t, 3, 0)).toBe(t('deleteDialog.text'))
    expect(t('journals.deleteHasMedia', { count: 12, items: mediaItems(t, 3, 4) })).toBe(
      'A naplóban 12 bejegyzés van, 3 hangfelvétellel és 4 fotóval. Mi legyen velük?',
    )
    const en = i18n.getFixedT('en')
    expect(mediaItems(en, 1, 1)).toBe('1 recording and 1 photo')
  })
})

describe('018-photos: cards and the filter', () => {
  const listed = (items: object[]) => ({
    ...signedIn(),
    'GET /api/v1/journals': () =>
      json({
        journals: [
          {
            id: 'j1',
            name: 'Journal',
            emoji: null,
            isDefault: true,
            entryCount: 3,
            recordingCount: 0,
            photoCount: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        total: 3,
      }),
    'GET /api/v1/entries?limit=30': () => json({ items, nextCursor: null, total: null }),
  })

  it('AC-30: cards show one lazy thumbnail named by the photo count, +N for the rest, none without photos, and a photo-only card says so', async () => {
    stubApi(
      listed([
        item({ id: 'a', photoCount: 5, firstPhotoId: 'pa', excerpt: 'five photos' }),
        item({ id: 'b', photoCount: 1, firstPhotoId: 'pb', excerpt: 'one photo' }),
        item({ id: 'c', excerpt: 'no photos' }),
        item({ id: 'd', photoCount: 3, firstPhotoId: 'pd', excerpt: null }),
      ]),
    )
    renderApp('/timeline')
    const five = await screen.findByRole('img', { name: '5 photos' })
    expect(five).toHaveTextContent('+4')
    const image = five.querySelector('img') as HTMLImageElement
    expect(image).toHaveAttribute('src', '/api/v1/photos/pa/thumb')
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('decoding', 'async')
    expect(image).toHaveAttribute('width', '56')
    const one = screen.getByRole('img', { name: '1 photo' })
    expect(one).not.toHaveTextContent('+')
    expect(screen.queryAllByRole('img', { name: /photo/ })).toHaveLength(3)
    expect(screen.getByText('3 photos, no text')).toBeInTheDocument()
  })

  it('AC-30: search results show the thumbnail too', async () => {
    stubApi({
      ...signedIn(),
      'GET /api/v1/journals': () => json({ journals: [], total: 0 }),
      'POST /api/v1/search': () =>
        json({
          total: 1,
          results: [
            {
              entryId: 'a',
              entryDate: '2026-11-26',
              createdAt: '2026-11-26T19:42:00.000Z',
              journalId: 'j1',
              isFavourite: false,
              photoCount: 2,
              firstPhotoId: 'pa',
              source: 'text',
              snippet: 'a <mark>match</mark>',
            },
          ],
        }),
    })
    renderApp('/search')
    await userEvent.type(await screen.findByRole('searchbox', { name: /Search/i }), 'match')
    const thumb = await screen.findByRole('img', { name: '2 photos' }, { timeout: 6000 })
    expect(thumb).toHaveTextContent('+1')
  })

  it('AC-31: the filter sheet has a switch under "Only with a recording" that sets photo=1, shows a chip and counts as one kind', async () => {
    const calls = stubApi({
      ...listed([item()]),
      'GET /api/v1/entries?limit=30&photo=1': () =>
        json({ items: [item({ photoCount: 1, firstPhotoId: 'pa' })], nextCursor: null, total: 1 }),
      'GET /api/v1/entries?limit=1&photo=1': () => json({ items: [], nextCursor: null, total: 1 }),
    })
    renderApp('/timeline')
    await userEvent.click(await screen.findByRole('button', { name: /Filter/ }))
    const sheet = await screen.findByRole('dialog')
    const switches = within(sheet).getAllByRole('switch')
    expect(switches.map((toggle) => toggle.getAttribute('aria-labelledby'))).toEqual([
      'filter-favourite',
      'filter-audio',
      'filter-photo',
    ])
    await userEvent.click(within(sheet).getByRole('switch', { name: 'Only with photos' }))
    await userEvent.click(await within(sheet).findByRole('button', { name: /^Show/ }))
    expect(await screen.findByText('With photos')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/timeline')
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '?photo=1')
    expect(calls.some((call) => call.key === 'GET /api/v1/entries?limit=30&photo=1')).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter: With photos' }))
    await waitFor(() => {
      expect(screen.queryByText('With photos')).not.toBeInTheDocument()
    })
  })

  it('AC-32: with only the photo filter and nothing found, the empty state explains photos; with another filter it is the generic one', async () => {
    stubApi({
      ...listed([]),
      'GET /api/v1/entries?limit=30&photo=1': () => json({ items: [], nextCursor: null, total: 0 }),
      'GET /api/v1/entries?limit=30&mood=3&photo=1': () =>
        json({ items: [], nextCursor: null, total: 0 }),
    })
    renderApp('/timeline?photo=1')
    expect(await screen.findByText('No entries with photos yet')).toBeInTheDocument()
    expect(screen.getByText('Use "Add photos" on an entry to attach pictures.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })

  it('AC-32: with a mood filter as well the generic empty text shows', async () => {
    stubApi({
      ...listed([]),
      'GET /api/v1/entries?limit=30&mood=3&photo=1': () =>
        json({ items: [], nextCursor: null, total: 0 }),
    })
    renderApp('/timeline?photo=1&mood=3')
    expect(await screen.findByText('No such entries')).toBeInTheDocument()
  })
})
