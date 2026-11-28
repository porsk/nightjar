import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { entryBody, recording } from './test-browser.ts'
import { json, me, renderApp, stubApi } from './test-utils.tsx'

const availability = (state: string) => ({
  'GET /api/v1/transcription': () =>
    json({ state, engine: { id: 'whisper-large-v3-turbo-int8', kind: 'local' } }),
})

const open = (items: object[], state = 'ready') =>
  stubApi({
    'GET /api/v1/setup': () => json({ needed: false }),
    'GET /api/v1/me': () => json(me),
    'GET /api/v1/entries/e1': () => json(entryBody),
    'GET /api/v1/entries/e1/recordings': () => json(items),
    ...availability(state),
  })

describe('014-download-recording: recording menu', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    document.addEventListener('click', stopNavigation)
  })

  afterEach(() => {
    document.removeEventListener('click', stopNavigation)
    vi.unstubAllGlobals()
  })

  function stopNavigation(event: Event) {
    event.preventDefault()
  }

  const openMenu = async () => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Recording actions' }))
    return { user, menu: await screen.findByRole('menu') }
  }

  it('AC-7: the menu has Transcribe again and below it Download with the file name as a second line', async () => {
    open([recording()])
    renderApp('/entries/e1')
    const { menu } = await openMenu()
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((item) => item.querySelector('.ml')?.textContent)).toEqual([
      'Transcribe again',
      'Download',
    ])
    const download = items[1] as HTMLElement
    expect(download.querySelector('small')).toHaveTextContent('nightjar-2026-11-26-2042.webm')
    expect(download).toHaveAttribute('href', '/api/v1/recordings/r1/audio?download=1')
    expect(download).toHaveAttribute('download')
    expect(download).not.toHaveAttribute('aria-disabled')
  })

  it.each([
    ['transcribing', 'ready'],
    ['failed', 'ready'],
    ['skipped', 'off'],
    ['pending', 'ready'],
  ])(
    'AC-7: Download is enabled for a %s recording with transcription %s',
    async (status, state) => {
      open([recording({ status, transcript: null })], state)
      renderApp('/entries/e1')
      const { menu } = await openMenu()
      const download = within(menu).getByRole('menuitem', { name: /^Download/ })
      expect(download).not.toHaveAttribute('aria-disabled')
      expect(download).toHaveAttribute('href', '/api/v1/recordings/r1/audio?download=1')
    },
  )

  it('AC-7: in Hungarian the item says Letöltés', async () => {
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () => json({ ...me, uiLanguage: 'hu' }),
      'GET /api/v1/entries/e1': () => json(entryBody),
      'GET /api/v1/entries/e1/recordings': () => json([recording()]),
      ...availability('ready'),
    })
    renderApp('/entries/e1')
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Felvétel műveletei' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /^Letöltés/ })).toBeInTheDocument()
  })

  it('AC-8: arrow keys move between the two items, Enter downloads, closes the menu and returns focus', async () => {
    open([recording()])
    renderApp('/entries/e1')
    const { user, menu } = await openMenu()
    const [again, download] = within(menu).getAllByRole('menuitem')
    expect(again).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(download).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(again).toHaveFocus()
    await user.keyboard('{ArrowDown}')

    const clicked = vi.fn()
    document.addEventListener('click', clicked)
    await user.keyboard('{Enter}')
    document.removeEventListener('click', clicked)
    expect(clicked).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Recording actions' })).toHaveFocus()
  })
})
