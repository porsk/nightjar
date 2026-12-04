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

describe('018-photos: leaving while photos upload', () => {
  it('AC-20: Done waits for the queue, shows the progress, and goes to the entry when it is done', async () => {
    const server: ReturnType<typeof photo>[] = []
    stubApi(base(server))
    renderApp('/entries/e1/edit')
    await pick(['a.jpg', 'b.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByRole('button', { name: '0 of 2 uploaded' })).toBeDisabled()
    expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
    for (let at = 0; at < 2; at++) {
      await waitFor(() => {
        expect(FakeXhr.instances).toHaveLength(at + 1)
      })
      server.push(photo(at + 1))
      act(() => {
        FakeXhr.instances[at]?.respond(201, photo(at + 1))
      })
    }
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/entries\/e1$/)
    })
  })

  it('AC-20: when an upload fails Done stays on the writer and the failed tile offers another try', async () => {
    stubApi(base())
    renderApp('/entries/e1/edit')
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    act(() => {
      FakeXhr.instances[0]?.fail()
    })
    expect(await screen.findByText('Failed')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Done' })).toBeEnabled()
    expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
  })

  it('AC-20: Back asks first while photos upload, "Stay" keeps the page and "Leave" goes', async () => {
    stubApi(base())
    renderApp('/entries/e1/edit')
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    const ask = await screen.findByRole('alertdialog', {
      name: 'Photos are still uploading. Leave anyway?',
    })
    expect(within(ask).getByRole('button', { name: 'Stay' })).toHaveFocus()
    await userEvent.click(within(ask).getByRole('button', { name: 'Stay' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }),
    )
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/entries\/e1$/)
    })
  })

  it('AC-20: on the entry page a link asks first while photos upload', async () => {
    stubApi(base())
    renderApp('/entries/e1')
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('link', { name: 'Edit' }))
    await screen.findByRole('alertdialog', { name: 'Photos are still uploading. Leave anyway?' })
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/entries\/e1$/)
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }))
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/entries/e1/edit')
    })
  })

  it('AC-20: with nothing uploading a link just goes, and in Hungarian the question is in Hungarian', async () => {
    await i18n.changeLanguage('hu')
    stubApi({ ...base(), 'GET /api/v1/me': () => json({ ...me, uiLanguage: 'hu' }) })
    renderApp('/entries/e1')
    await userEvent.click(await screen.findByRole('link', { name: 'Szerkesztés' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await pick(['a.jpg'])
    await userEvent.click(screen.getByRole('button', { name: 'Vissza' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Még töltődnek fel fotók. Kilépsz?' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Maradok' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kilépek' })).toBeInTheDocument()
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
