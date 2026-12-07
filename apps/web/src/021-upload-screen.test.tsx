import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { ApiError, signOut } from './api.ts'
import { writePendingUpload, readPendingUpload } from './pending-upload.ts'
import {
  FakeMediaRecorder,
  entryBody,
  installRecorderFakes,
  recording,
  uploadState,
} from './test-browser.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import * as client from './upload-client.ts'

vi.mock('./upload-client.ts', async (original) => ({
  ...(await original<typeof import('./upload-client.ts')>()),
  uploadAudio: vi.fn(),
  fetchUpload: vi.fn(),
  finishUpload: vi.fn(),
  discardUpload: vi.fn(() => Promise.resolve()),
}))

const uploadAudio = vi.mocked(client.uploadAudio)
const fetchUpload = vi.mocked(client.fetchUpload)
const discardUpload = vi.mocked(client.discardUpload)
const finishUpload = vi.mocked(client.finishUpload)

const signedIn = {
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(me),
  'GET /api/v1/entries/e1': () => json(entryBody),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
}

class FakeAudio {
  static seconds = 124
  preload = ''
  duration = Number.NaN
  onloadedmetadata: (() => void) | null = null
  set src(_value: string) {
    queueMicrotask(() => {
      this.duration = FakeAudio.seconds
      this.onloadedmetadata?.()
    })
  }
}

const memo = (name = 'hangjegyzet.m4a', bytes = 3_200_000, modified = '2026-11-20T10:00:00Z') => {
  const file = new File(['voice'], name, { type: 'audio/mp4', lastModified: Date.parse(modified) })
  Object.defineProperty(file, 'size', { value: bytes })
  return file
}

const picker = () => document.querySelector<HTMLInputElement>('input[type="file"]')

const record = {
  uploadId: 'u1',
  name: 'hangjegyzet.m4a',
  size: 20_000_000,
  language: 'hu' as const,
  entryDate: '2026-11-20',
  entryId: undefined,
}

const unfinished = uploadState({
  size: 20_000_000,
  partSize: 8_388_608,
  partCount: 3,
  received: [0, 1],
})

/** An upload that never finishes on its own: the test drives the callbacks. */
function hold() {
  let reject: (error: unknown) => void = () => undefined
  let options: client.UploadAudioOptions = {}
  uploadAudio.mockImplementationOnce((_blob, _target, given) => {
    options = given ?? {}
    return new Promise((_resolve, fail) => {
      reject = fail
    })
  })
  return {
    options: () => options,
    fail: (error: unknown) => {
      reject(error)
    },
  }
}

describe('021-chunked-upload: upload screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
    uploadAudio.mockReset()
    fetchUpload.mockReset()
    finishUpload.mockReset()
    discardUpload.mockClear()
    FakeAudio.seconds = 124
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

  const start = async (file = memo()) => {
    stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('heading', { name: 'Upload an audio file' })
    await user.upload(picker() as HTMLInputElement, file)
    return user
  }

  it('AC-19: a failing part shows the retry line as a status, and it goes when the part gets through', async () => {
    const held = hold()
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await act(async () => {
      held.options().onProgress?.(1_000_000, 3_200_000)
      held.options().onRetrying?.(1)
      await Promise.resolve()
    })
    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(
      'Connection lost. Trying again… (attempt 1)',
    )
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '31')
    expect(
      screen.queryByText('If the connection drops, we carry on where it stopped.'),
    ).not.toBeInTheDocument()
    act(() => {
      held.options().onRetrying?.(0)
    })
    expect(within(screen.getByRole('main')).queryByRole('status')).not.toBeInTheDocument()
  })

  it('AC-20: when the tries run out the screen says what is kept, and Continue carries on with the same upload', async () => {
    const held = hold()
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await act(async () => {
      held.options().onCreated?.(uploadState() as never)
      held.options().onProgress?.(1_600_000, 3_200_000)
      held.fail(new client.UploadInterrupted('u1'))
      await Promise.resolve()
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The upload was cut off. What's already up (1.6 MB) is kept. Continue when you're back online.",
    )
    expect(screen.getByText('Cut off: 1.6 MB / 3.2 MB')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument()

    uploadAudio.mockResolvedValueOnce({ recordingId: 'r1', entryId: 'e1' })
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(uploadAudio).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ uploadId: 'u1' }),
    )
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
  })

  it('AC-24: Cancel while cut off deletes the upload and goes back to the ready state', async () => {
    const held = hold()
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await act(async () => {
      held.options().onCreated?.(uploadState() as never)
      held.fail(new client.UploadInterrupted('u1'))
      await Promise.resolve()
    })
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(discardUpload).toHaveBeenCalledWith('u1')
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument()
    expect(readPendingUpload('u1')).toBeUndefined()
  })

  it('AC-26: with every part up the screen says it is checking, with a full bar and no Cancel', async () => {
    const held = hold()
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await act(async () => {
      held.options().onProgress?.(3_200_000, 3_200_000)
      held.options().onFinishing?.()
      await Promise.resolve()
    })
    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(
      'Checking on the server…',
    )
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('AC-21: a record of an unfinished upload shows the card, and the same file carries on with it', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockResolvedValue(unfinished as never)
    uploadAudio.mockResolvedValueOnce({ recordingId: 'r1', entryId: 'e1' })
    stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    const card = await screen.findByRole('region', { name: 'Unfinished upload' })
    expect(within(card).getByText('hangjegyzet.m4a')).toBeInTheDocument()
    expect(within(card).getByText(/16\.8 MB \/ 20 MB on the server/)).toBeInTheDocument()

    await user.upload(picker() as HTMLInputElement, memo('hangjegyzet.m4a', 20_000_000))
    expect(uploadAudio).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ uploadId: 'u1' }),
    )
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
  })

  it('AC-32: a reload while the server is joining the parts finishes the upload without asking for the file', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockResolvedValue(
      uploadState({ ...unfinished, status: 'joining', received: [0, 1, 2] }) as never,
    )
    let finish: (value: { recordingId: string; entryId: string }) => void = () => undefined
    finishUpload.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    stubApi(signedIn)
    renderApp('/upload')
    expect(await screen.findByText('Checking on the server…')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Unfinished upload' })).not.toBeInTheDocument()
    expect(screen.getByText('hangjegyzet.m4a')).toBeInTheDocument()
    await act(async () => {
      finish({ recordingId: 'r1', entryId: 'e1' })
      await Promise.resolve()
    })
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    expect(readPendingUpload('u1')).toBeUndefined()
  })

  it('AC-32: when finishing is cut off the card for picking the file again shows', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockResolvedValue(uploadState({ ...unfinished, received: [0, 1, 2] }) as never)
    finishUpload.mockRejectedValueOnce(new client.UploadInterrupted('u1'))
    stubApi(signedIn)
    renderApp('/upload')
    expect(await screen.findByRole('region', { name: 'Unfinished upload' })).toBeInTheDocument()
  })

  it('AC-22: another file is not accepted and nothing is sent; Discard deletes the upload and shows the drop zone', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockResolvedValue(unfinished as never)
    stubApi(signedIn)
    const user = userEvent.setup()
    renderApp('/upload')
    await screen.findByRole('region', { name: 'Unfinished upload' })

    await user.upload(picker() as HTMLInputElement, memo('masik.m4a', 20_000_000))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That's not the same file. Pick this one: hangjegyzet.m4a (20 MB).",
    )
    await user.upload(picker() as HTMLInputElement, memo('hangjegyzet.m4a', 19_000_000))
    expect(uploadAudio).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(discardUpload).toHaveBeenCalledWith('u1')
    expect(readPendingUpload('u1')).toBeUndefined()
    expect(screen.getByText('Drop the file here, or choose it from your device.')).toBeVisible()
  })

  it('AC-23: an upload the server no longer knows shows the expired note, a finished one opens its entry', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockRejectedValue(new ApiError(404, 'upload_not_found'))
    stubApi(signedIn)
    renderApp('/upload')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The unfinished upload expired (we delete them after 24 hours). Pick the file again.',
    )
    expect(readPendingUpload('u1')).toBeUndefined()
    expect(screen.getByText('Drop the file here, or choose it from your device.')).toBeVisible()
  })

  it('AC-23: a finished upload opens the entry of its recording', async () => {
    writePendingUpload('u1', record)
    fetchUpload.mockResolvedValue(
      uploadState({ status: 'done', recordingId: 'r1', entryId: 'e1' }) as never,
    )
    stubApi(signedIn)
    renderApp('/upload')
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    expect(readPendingUpload('u1')).toBeUndefined()
  })

  it('AC-25: a file over 200 MB or over 3 hours is refused before anything is sent', async () => {
    const user = await start(memo('big.m4a', 200 * 1024 * 1024 + 1))
    expect(screen.getByRole('alert')).toHaveTextContent('The file is too large (200 MB max).')
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()

    FakeAudio.seconds = 3 * 3600 + 12 * 60
    await user.upload(picker() as HTMLInputElement, memo('long.m4a'))
    expect(await screen.findByText('The recording is longer than 3 hours.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument()
    expect(uploadAudio).not.toHaveBeenCalled()
  })

  it('AC-25: a refusal after the upload shows the alert and clears the record', async () => {
    uploadAudio.mockRejectedValueOnce(new ApiError(413, 'recording_too_long'))
    const user = await start()
    writePendingUpload('u1', record)
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The recording is longer than 3 hours.',
    )
    expect(readPendingUpload('u1')).toBeUndefined()
  })

  it('AC-27: the record is written after create, and signing out leaves no upload key behind', async () => {
    const held = hold()
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await act(async () => {
      held.options().onCreated?.(uploadState() as never)
      await Promise.resolve()
    })
    expect(readPendingUpload('u1')).toMatchObject({
      uploadId: 'u1',
      name: 'hangjegyzet.m4a',
      size: 3_200_000,
      entryDate: '2026-11-20',
    })
    localStorage.setItem('nightjar.upload.other', '{}')
    stubApi({ 'POST /api/v1/auth/sign-out': () => json({}) })
    await signOut()
    expect(Object.keys(localStorage).filter((key) => key.startsWith('nightjar.upload.'))).toEqual(
      [],
    )
  })

  it('AC-27: an upload still works when localStorage throws', async () => {
    uploadAudio.mockImplementationOnce((_blob, _target, options) => {
      options?.onCreated?.(uploadState() as never)
      return Promise.resolve({ recordingId: 'r1', entryId: 'e1' })
    })
    const user = await start()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('AC-31: the day starts from a date in the file name before the last-modified time, and the user can still change it', async () => {
    const user = await start(memo('20261118_101500.m4a'))
    expect(
      await screen.findByRole('button', { name: 'Wednesday, November 18, 2026' }),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: 'Wednesday, November 18, 2026' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('AC-18: an upload that fails for another reason leaves the screen usable', async () => {
    uploadAudio.mockRejectedValueOnce(apiError(500, 'internal_error'))
    const user = await start()
    await user.click(screen.getByRole('button', { name: 'Upload' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
    })
  })

  it('AC-28: the recorder uploads with the shared helper, and Try again continues the same upload or starts a new one', async () => {
    installRecorderFakes()
    stubApi(signedIn)
    uploadAudio
      .mockImplementationOnce((_blob, _target, options) => {
        options?.onCreated?.(uploadState() as never)
        return Promise.reject(new client.UploadInterrupted('u1'))
      })
      .mockRejectedValueOnce(new ApiError(404, 'upload_not_found'))
      .mockResolvedValueOnce({ recordingId: 'r1', entryId: 'e1' })
    const user = userEvent.setup()
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save the recording.")
    expect(uploadAudio.mock.calls[0]?.[2]?.uploadId).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    expect(uploadAudio.mock.calls[1]?.[2]?.uploadId).toBe('u1')
    expect(uploadAudio.mock.calls[2]?.[2]?.uploadId).toBeUndefined()
    expect(uploadAudio).toHaveBeenCalledTimes(3)
  })
})
