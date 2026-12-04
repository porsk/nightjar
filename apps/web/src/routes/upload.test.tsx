import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n/index.ts'
import { FakeXhr, entryBody, installXhrFake, recording } from '../test-browser.ts'
import { answerPart, apiError, json, me, renderApp, stubApi, uploadRoutes } from '../test-utils.tsx'

const signedIn = {
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(me),
  'GET /api/v1/entries/e1': () => json(entryBody),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
  ...uploadRoutes(),
}

class FakeAudio {
  preload = ''
  duration = Number.NaN
  onloadedmetadata: (() => void) | null = null
  set src(_value: string) {
    queueMicrotask(() => {
      this.duration = 124
      this.onloadedmetadata?.()
    })
  }
}

const memo = () => {
  const file = new File(['voice'], 'hangjegyzet.m4a', {
    type: 'audio/mp4',
    lastModified: Date.parse('2026-11-20T10:00:00Z'),
  })
  Object.defineProperty(file, 'size', { value: 3_200_000 })
  return file
}

const picker = () => document.querySelector<HTMLInputElement>('input[type="file"]')

describe('003-voice-entries: upload screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
    localStorage.clear()
    installXhrFake()
    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }),
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-8: choosing a file shows its name, size and length, with the default language and the date of the file', async () => {
    stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    expect(await screen.findByRole('heading', { name: 'Upload an audio file' })).toBeInTheDocument()
    expect(
      screen.getByText('Drop the file here, or choose it from your device.'),
    ).toBeInTheDocument()

    await user.upload(picker() as HTMLInputElement, memo())

    expect(screen.getByText('hangjegyzet.m4a')).toBeInTheDocument()
    expect(await screen.findByText('3.2 MB · 2:04')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Friday, November 20, 2026' })).toBeInTheDocument()
  })

  it('AC-8: a dropped file is accepted too', async () => {
    stubApi(signedIn)
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })

    fireEvent.drop(document.querySelector('.drop') as Element, {
      dataTransfer: { files: [memo()] },
    })

    expect(await screen.findByText('hangjegyzet.m4a')).toBeInTheDocument()
  })

  it('AC-8: uploading sends the language and day, shows progress in MB, locks the fields, and Cancel aborts and deletes', async () => {
    const calls = stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    await user.upload(picker() as HTMLInputElement, memo())
    await user.click(screen.getByRole('radio', { name: 'Magyar' }))

    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toEqual({
      size: 3_200_000,
      language: 'hu',
      entryDate: '2026-11-20',
    })
    const sent = FakeXhr.instances[0]
    expect(sent?.method).toBe('PUT')
    expect(sent?.url).toBe('/api/v1/uploads/u1/parts/0')

    act(() => {
      sent?.progress(1_600_000, 3_200_000)
    })
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByText('Uploading: 1.6 MB / 3.2 MB · 50%')).toBeInTheDocument()
    expect(
      screen.getByText('If the connection drops, we carry on where it stopped.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Friday, November 20, 2026' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(sent?.aborted).toBe(true)
    await waitFor(() => {
      expect(calls.some((call) => call.key === 'DELETE /api/v1/uploads/u1')).toBe(true)
    })
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument()
    expect(localStorage.getItem('nightjar.upload.u1')).toBeNull()
  })

  it('AC-8: a finished upload opens the new entry', async () => {
    stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    await user.upload(picker() as HTMLInputElement, memo())
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await answerPart(0)

    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    expect(localStorage.getItem('nightjar.upload.u1')).toBeNull()
  })

  it('AC-8: from an entry the recording is added to it and no day is asked', async () => {
    const calls = stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload?entry=e1')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    expect(screen.getByText('The recording is added to this entry.')).toBeInTheDocument()
    await user.upload(picker() as HTMLInputElement, memo())

    expect(screen.queryByText('Which day is it about?')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toEqual({
      size: 3_200_000,
      language: 'en',
      entryId: 'e1',
    })
  })

  it('AC-9: a refused file shows what is wrong and can be tried again', async () => {
    stubApi({
      ...signedIn,
      'POST /api/v1/uploads/u1/complete': () => apiError(415, 'unsupported_audio'),
    })
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    await user.upload(picker() as HTMLInputElement, memo())
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await answerPart(0)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This file isn't a supported audio format.",
    )
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
    })
  })

  it('AC-9: a file that is too large for the server shows the size limit', async () => {
    stubApi({
      ...signedIn,
      'POST /api/v1/uploads': () => apiError(413, 'file_too_large'),
    })
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    await user.upload(picker() as HTMLInputElement, memo())
    await user.click(screen.getByRole('button', { name: 'Upload' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The file is too large (200 MB max).',
    )
  })
})
