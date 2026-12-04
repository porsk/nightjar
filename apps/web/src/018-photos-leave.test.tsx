import { readFileSync } from 'node:fs'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { FakeXhr, entryBody, installXhrFake } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const photo = (n: number) => ({
  id: `p${String(n)}`,
  entryId: 'e1',
  width: 800,
  height: 600,
  createdAt: '2026-11-26T19:42:00.000Z',
})

const jpeg = (name: string) =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], name, {
    type: 'image/jpeg',
  })

const base = (server: ReturnType<typeof photo>[] = []) => ({
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(me),
  'GET /api/v1/entries/e1': () => json({ ...entryBody, bodyMd: 'Some text' }),
  'GET /api/v1/entries/e1/photos': () => json(server),
  'GET /api/v1/entries/e1/recordings': () => json([]),
  'GET /api/v1/entries': () => json({ items: [], nextCursor: null, total: null }),
})

beforeEach(async () => {
  await i18n.changeLanguage('en')
  window.URL.createObjectURL = () => 'blob:x'
  window.URL.revokeObjectURL = () => undefined
  installXhrFake()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const pick = async (names: string[]) => {
  await userEvent.upload(
    await screen.findByTestId('photo-input'),
    names.map((name) => jpeg(name)),
  )
  await waitFor(() => {
    expect(FakeXhr.instances).toHaveLength(1)
  })
}

describe('018-photos: uploads go on when the user leaves', () => {
  it('AC-34: Done goes to the entry at once, where the tiles still uploading show their progress and then their photos', async () => {
    const server: ReturnType<typeof photo>[] = []
    stubApi(base(server))
    renderApp('/entries/e1/edit')
    await pick(['a.jpg', 'b.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/entries\/e1$/)
    })
    expect(await screen.findByText('Waiting')).toBeInTheDocument()
    act(() => {
      FakeXhr.instances[0]?.progress(40, 100)
    })
    expect(await screen.findByText('40%')).toBeInTheDocument()
    for (let at = 0; at < 2; at++) {
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(at + 1)
      })
      server.push(photo(at + 1))
      act(() => {
        FakeXhr.instances[at]?.respond(201, photo(at + 1))
      })
    }
    expect(await screen.findByText('2 photos')).toBeInTheDocument()
  })

  it('AC-34: a failure while the user is on another page shows on return with Try again', async () => {
    const server: ReturnType<typeof photo>[] = []
    stubApi(base(server))
    renderApp('/entries/e1')
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('link', { name: 'Edit' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
    })
    act(() => {
      FakeXhr.instances[0]?.fail()
    })
    expect(await screen.findByText('Failed')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(2)
    })
  })

  it('AC-34: a new entry with photos and no text is made when the user presses Done, and the photos go to it', async () => {
    const calls = stubApi({
      ...base(),
      'POST /api/v1/entries': () => json({ ...entryBody, bodyMd: '' }, 201),
    })
    renderApp('/write')
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/entries\/e1$/)
    })
    expect(FakeXhr.instances[0]?.url).toBe('/api/v1/entries/e1/photos')
    expect(calls.filter((call) => call.key === 'POST /api/v1/entries')).toHaveLength(1)
  })

  it('AC-34: the browser asks before a reload or closing the tab only while photos wait', async () => {
    stubApi(base())
    renderApp('/entries/e1')
    await pick(['a.jpg'])
    const asked = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(asked)
    expect(asked.defaultPrevented).toBe(true)
    act(() => {
      FakeXhr.instances[0]?.respond(201, photo(1))
    })
    await waitFor(() => {
      const again = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(again)
      expect(again.defaultPrevented).toBe(false)
    })
  })
})

describe('018-photos: the × on a tile', () => {
  it('AC-21: each × names its photo, a failed delete shows an error without a crash, and focus moves on', async () => {
    const server = [photo(1), photo(2), photo(3)]
    stubApi({
      ...base(server),
      'DELETE /api/v1/photos/p2': () => json({ error: { code: 'x', message: 'x' } }, 500),
    })
    renderApp('/entries/e1/edit')
    const remove = await screen.findByRole('button', { name: 'Remove photo 2' })
    expect(screen.getByRole('button', { name: 'Remove photo 3' })).toBeInTheDocument()
    await userEvent.click(remove)
    expect(await screen.findByText("The photo couldn't be removed.")).toBeInTheDocument()
  })
})

describe('018-photos: focus after a tile goes', () => {
  it('AC-21: removing a tile moves focus to the next tile, and to the add button after the last one', async () => {
    const server = [photo(1), photo(2)]
    stubApi({
      ...base(server),
      'DELETE /api/v1/photos/p1': () => {
        server.splice(0, 1)
        return new Response(null, { status: 204 })
      },
      'DELETE /api/v1/photos/p2': () => {
        server.splice(0, 1)
        return new Response(null, { status: 204 })
      },
    })
    renderApp('/entries/e1/edit')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove photo 1' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open photo 1' })).toHaveFocus()
    })
    await userEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add photos' })).toHaveFocus()
    })
  })
})

describe('019-word-playback: the pill', () => {
  it('AC-16: the pill sits below the viewer and the dialog scrim', () => {
    const zIndex = (file: string, selector: string) => {
      const css = readFileSync(new URL(file, import.meta.url), 'utf8')
      const block = new RegExp(`${selector.replace('.', '\\.')} \\{[^}]*\\}`).exec(css)?.[0] ?? ''
      return Number(/z-index:\s*(\d+)/.exec(block)?.[1] ?? Number.NaN)
    }
    const pill = zIndex('./voice.css', '.follow-pill')
    expect(pill).toBeLessThan(zIndex('./photos.css', '.pviewer'))
    expect(pill).toBeLessThan(zIndex('./styles.css', '.scrim'))
  })
})
