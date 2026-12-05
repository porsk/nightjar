import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n/index.ts'
import {
  FakeMediaRecorder,
  FakeXhr,
  entryBody,
  installRecorderFakes,
  installXhrFake,
  microphone,
  recording,
} from '../test-browser.ts'
import {
  answerPart,
  apiError,
  greeting,
  json,
  me,
  renderApp,
  stubApi,
  uploadRoutes,
} from '../test-utils.tsx'

const signedIn = {
  'GET /api/v1/setup': () => json({ needed: false }),
  'GET /api/v1/me': () => json(me),
}

const entryPage = {
  ...uploadRoutes(),
  'GET /api/v1/entries/e1': () => json(entryBody),
  'GET /api/v1/entries/e1/recordings': () => json([recording()]),
}

const elapsed = () => screen.getByRole('timer', { name: 'Elapsed time' })
const barHeights = () =>
  [...screen.getByTestId('meter').children].map((bar) => (bar as HTMLElement).style.height)

describe('003-voice-entries: recorder', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
    vi.useFakeTimers({ toFake: ['performance', 'Date'] })
    vi.setSystemTime(new Date('2026-11-26T20:30:00Z'))
    installXhrFake()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    microphone.level = 0
  })

  const advance = (milliseconds: number) => vi.advanceTimersByTime(milliseconds)

  it('AC-1: opening the recorder starts recording, the timer counts up and the meter follows the microphone', async () => {
    installRecorderFakes()
    stubApi(signedIn)
    renderApp('/record')

    expect(await screen.findByText('Recording')).toBeInTheDocument()
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    expect(elapsed()).toHaveTextContent('00:00')
    const quiet = barHeights().at(-1)

    advance(5000)
    await waitFor(() => {
      expect(elapsed()).toHaveTextContent('00:05')
    })

    for (const analyser of microphone.analysers) analyser.level = 60
    await waitFor(() => {
      expect(barHeights().at(-1)).not.toBe(quiet)
    })
  })

  it('AC-2: pausing stops the timer and shows the paused state, resuming goes on', async () => {
    installRecorderFakes()
    stubApi(signedIn)
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    advance(3000)
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(screen.getByText('Paused')).toBeInTheDocument()
    expect(FakeMediaRecorder.instances[0]?.state).toBe('paused')
    expect(elapsed()).toHaveTextContent('00:03')

    advance(10_000)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(elapsed()).toHaveTextContent('00:03')

    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.getByText('Recording')).toBeInTheDocument()
    advance(2000)
    await waitFor(() => {
      expect(elapsed()).toHaveTextContent('00:05')
    })
  })

  it('AC-3: stopping uploads the audio for a new entry of today and opens the entry page', async () => {
    installRecorderFakes()
    const calls = stubApi({ ...signedIn, ...entryPage })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    const sent = FakeXhr.instances[0]
    expect(sent?.method).toBe('PUT')
    expect(sent?.url).toBe('/api/v1/uploads/u1/parts/0')
    expect(sent?.body).toBeInstanceOf(Blob)
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toMatchObject({
      language: 'en',
      entryDate: '2026-11-26',
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).not.toHaveProperty(
      'entryId',
    )

    await answerPart(0)
    expect(
      await screen.findByRole('heading', { name: 'Thursday, November 26, 2026' }),
    ).toBeInTheDocument()
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'How are you feeling?' })).toBeInTheDocument()
  })

  it('AC-3: a recording started from an entry is added to that entry', async () => {
    installRecorderFakes()
    const calls = stubApi({ ...signedIn, ...entryPage })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record?entry=e1')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).toMatchObject({
      entryId: 'e1',
    })
    expect(calls.find((call) => call.key === 'POST /api/v1/uploads')?.body).not.toHaveProperty(
      'entryDate',
    )
  })

  it('AC-3: at 3 hours the recorder stops by itself, says so and uploads', async () => {
    installRecorderFakes()
    stubApi({ ...signedIn, ...entryPage })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    advance(3 * 60 * 60 * 1000 + 1000)

    expect(
      await screen.findByText('The recording reached 3 hours and was stopped.'),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
  })

  it('AC-4: discarding asks first, keeping goes on recording and confirming uploads nothing and goes back', async () => {
    const fakes = installRecorderFakes()
    stubApi(signedIn)
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp(['/', '/record'])
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Discard the recording?' })
    expect(within(dialog).getByText("The audio won't be saved.")).toBeInTheDocument()
    expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')

    await user.click(within(dialog).getByRole('button', { name: 'Keep recording' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    )
    expect(await screen.findByRole('heading', { name: greeting })).toBeInTheDocument()
    expect(FakeXhr.instances).toHaveLength(0)
    expect(fakes.track.stop).toHaveBeenCalled()
    expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
  })

  for (const error of ['NotAllowedError', 'NotFoundError']) {
    it(`AC-5: ${error} shows how to allow the microphone and a way back, and records nothing`, async () => {
      installRecorderFakes({ error })
      stubApi(signedIn)
      const user = userEvent.setup({ advanceTimers: advance })
      renderApp(['/', '/record'])

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "The microphone isn't available. Allow it in your browser settings and try again.",
      )
      expect(FakeMediaRecorder.instances).toHaveLength(0)
      expect(screen.queryByRole('timer')).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Back' }))
      expect(await screen.findByRole('heading', { name: greeting })).toBeInTheDocument()
    })
  }

  it('AC-28: a failed part is tried again by itself, with the retry line showing', async () => {
    installRecorderFakes()
    stubApi({ ...signedIn, ...entryPage })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await answerPart(0, 503)
    expect(await screen.findByText('Connection lost. Trying again… (attempt 1)')).toBeVisible()
    expect(screen.getByText(/^Uploading: /)).toBeInTheDocument()
  })

  it('AC-6: when the tries run out the audio is kept, and Try again sends only what is missing of the same upload', async () => {
    installRecorderFakes()
    const calls = stubApi({ ...signedIn, ...entryPage })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    const firstSize = (FakeXhr.instances[0]?.body as Blob).size

    // an upload that is cut off: a 4xx other than the ones that are tried again ends it at once
    await act(async () => {
      FakeXhr.instances[0]?.respond(403, { error: { code: 'forbidden', message: 'x' } })
      await Promise.resolve()
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the recording. The audio is still here, try again.",
    )

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(2)
    })
    expect((FakeXhr.instances[1]?.body as Blob).size).toBe(firstSize)
    expect(calls.filter((call) => call.key === 'POST /api/v1/uploads')).toHaveLength(1)
    expect(calls.filter((call) => call.key === 'GET /api/v1/uploads/u1')).toHaveLength(1)
    await answerPart(1)
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
  })

  it('AC-28: Try again starts a new upload when the old one has expired', async () => {
    installRecorderFakes()
    const calls = stubApi({
      ...signedIn,
      ...entryPage,
      'GET /api/v1/uploads/u1': () => apiError(404, 'upload_not_found'),
    })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(1)
    })
    await act(async () => {
      FakeXhr.instances[0]?.respond(403, { error: { code: 'forbidden', message: 'x' } })
      await Promise.resolve()
    })
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(FakeXhr.instances).toHaveLength(2)
    })
    expect(calls.filter((call) => call.key === 'POST /api/v1/uploads')).toHaveLength(2)
    await answerPart(1)
    expect(await screen.findByTestId('recording-card')).toBeInTheDocument()
  })

  it('AC-6: a network error is treated the same way', async () => {
    installRecorderFakes()
    stubApi({
      ...signedIn,
      ...entryPage,
      'POST /api/v1/uploads': () => apiError(500, 'internal_error'),
    })
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(FakeMediaRecorder.instances[0]?.state).toBe('recording')
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('AC-7: the screen stays awake while recording and is released on stop and on discard', async () => {
    const fakes = installRecorderFakes()
    stubApi(signedIn)
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp(['/', '/record'])
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(fakes.wakeLock.request).toHaveBeenCalledWith('screen')
    })
    expect(fakes.wakeLock.release).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    )
    await waitFor(() => {
      expect(fakes.wakeLock.release).toHaveBeenCalledTimes(1)
    })
  })

  it('AC-7: stopping releases the wake lock too', async () => {
    const fakes = installRecorderFakes()
    stubApi(signedIn)
    const user = userEvent.setup({ advanceTimers: advance })
    renderApp('/record')
    await screen.findByText('Recording')
    await waitFor(() => {
      expect(fakes.wakeLock.request).toHaveBeenCalled()
    })
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => {
      expect(fakes.wakeLock.release).toHaveBeenCalledTimes(1)
    })
  })
})
