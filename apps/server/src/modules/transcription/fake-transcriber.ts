import { setTimeout as sleep } from 'node:timers/promises'
import type { EntryLanguage, Language } from '@nightjar/shared'
import type { Transcriber, TranscriberFactory, TranscriptResult } from './transcriber.ts'
import { evenWordTimes } from './word-times.ts'

export const fakeTexts: Record<Language, string> = {
  hu: 'Ez egy próbaszöveg a magyar felvételhez.',
  en: 'This is a test transcript for the English recording.',
}

export interface FakeTranscriberOptions {
  /** How long one transcription takes. */
  delayMs?: number
  /** The detected language when `auto` is asked for. */
  detected?: Language
  /** Replaces the fixed text, for tests that follow a marker through the system. */
  text?: string
  /** Adds the model id to the text, so the text of two models differs. */
  textNamesModel?: boolean
  /** The times to return: an array as it is, `null` for none. By default the words are spread evenly over the audio. */
  wordTimes?: number[] | null
}

/** A transcriber for tests: fixed text per language, no model, and counters to check the job rules. */
export function createFakeTranscriber(options: FakeTranscriberOptions = {}) {
  const state = {
    liveInstances: 0,
    maxLiveInstances: 0,
    createdInstances: 0,
    /** How many transcribers were created per model id. */
    createdFor: {} as Record<string, number>,
    liveFor: {} as Record<string, number>,
    parallel: 0,
    maxParallel: 0,
    calls: [] as { language: EntryLanguage }[],
    failuresLeft: 0,
    hold: undefined as Promise<void> | undefined,
    delayMs: options.delayMs ?? 0,
  }

  const factory: TranscriberFactory = (engineId) => {
    state.liveInstances++
    state.maxLiveInstances = Math.max(state.maxLiveInstances, state.liveInstances)
    state.createdInstances++
    state.createdFor[engineId] = (state.createdFor[engineId] ?? 0) + 1
    state.liveFor[engineId] = (state.liveFor[engineId] ?? 0) + 1
    let disposed = false
    const transcriber: Transcriber = {
      modelId: engineId,
      input: 'wav',
      transcribe: async (audio, language): Promise<TranscriptResult> => {
        state.calls.push({ language })
        state.parallel++
        state.maxParallel = Math.max(state.maxParallel, state.parallel)
        try {
          await state.hold
          if (state.delayMs > 0) await sleep(state.delayMs)
          if (state.failuresLeft > 0) {
            state.failuresLeft--
            throw new Error('the fake transcriber was told to fail')
          }
          const spoken: Language = language === 'auto' ? (options.detected ?? 'hu') : language
          const text = options.text ?? fakeTexts[spoken]
          const spokenText = options.textNamesModel ? `${text} [${engineId}]` : text
          return {
            text: spokenText,
            language: spoken,
            wordTimes:
              options.wordTimes === undefined
                ? evenWordTimes(spokenText, audio.durationMs)
                : options.wordTimes,
          }
        } finally {
          state.parallel--
        }
      },
      dispose: () => {
        if (!disposed) {
          disposed = true
          state.liveInstances--
          state.liveFor[engineId] = (state.liveFor[engineId] ?? 1) - 1
        }
        return Promise.resolve()
      },
    }
    return transcriber
  }

  return {
    factory,
    state,
    failNext: (times: number) => {
      state.failuresLeft = times
    },
    /** Makes transcriptions wait until the returned function is called. */
    holdJobs: () => {
      let release = () => {}
      state.hold = new Promise<void>((resolve) => {
        release = () => {
          state.hold = undefined
          resolve()
        }
      })
      return release
    },
  }
}

export type FakeTranscriber = ReturnType<typeof createFakeTranscriber>
