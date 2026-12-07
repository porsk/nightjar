import sherpa from 'sherpa-onnx-node'

export interface SherpaChildData {
  encoder: string
  decoder: string
  tokens: string
  vad: string
  threads: number
}

export type SherpaRequest = { id: number; wavPath: string; language: 'hu' | 'en' | 'auto' }
/** Where speech is in the clip. `text` is what was decoded from it, empty when the clip was decoded whole. */
export interface SherpaPart {
  startMs: number
  endMs: number
  text: string
}
export type SherpaReply =
  | {
      id: number
      ok: true
      text: string
      detected: string
      /** The clip was decoded as one piece and `parts` only say where speech is. */
      whole: boolean
      parts: SherpaPart[]
    }
  | { id: number; ok: false }

const sampleRate = 16000
const longestWholeClipSeconds = 25
// Whisper stops after this many tokens per second of audio. Hungarian needs far more than the default of 6.
const maxTokensPerSecond = '25'
const files = JSON.parse(process.argv[2] ?? '{}') as SherpaChildData

const recognizerConfig = (language: SherpaRequest['language']) => ({
  featConfig: { sampleRate, featureDim: 128 },
  modelConfig: {
    whisper: {
      encoder: files.encoder,
      decoder: files.decoder,
      language: language === 'auto' ? '' : language,
      task: 'transcribe',
    },
    tokens: files.tokens,
    numThreads: files.threads,
    provider: 'cpu',
  },
})

let recognizer: InstanceType<typeof sherpa.OfflineRecognizer> | undefined
let loadedLanguage: SherpaRequest['language'] | undefined

function recognizerFor(language: SherpaRequest['language']) {
  if (!recognizer) {
    recognizer = new sherpa.OfflineRecognizer(recognizerConfig(language))
  } else if (loadedLanguage !== language) {
    recognizer.setConfig(recognizerConfig(language))
  }
  loadedLanguage = language
  return recognizer
}

function decode(samples: Float32Array, language: SherpaRequest['language']) {
  const engine = recognizerFor(language)
  const stream = engine.createStream()
  stream.setOption('max_tokens_per_second', maxTokensPerSecond)
  stream.acceptWaveform({ sampleRate, samples })
  engine.decode(stream)
  const result = engine.getResult(stream)
  return { text: result.text.trim(), detected: result.lang ?? '' }
}

interface Segment {
  startSample: number
  samples: Float32Array
}

function speechSegments(samples: Float32Array): Segment[] {
  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: files.vad,
        threshold: 0.5,
        minSpeechDuration: 0.25,
        minSilenceDuration: 0.5,
        maxSpeechDuration: 20,
        windowSize: 512,
      },
      sampleRate,
      numThreads: 1,
    },
    60,
  )
  const segments: Segment[] = []
  const drain = () => {
    while (!vad.isEmpty()) {
      const front = vad.front()
      segments.push({ startSample: front.start, samples: front.samples })
      vad.pop()
    }
  }
  for (let start = 0; start < samples.length; start += 512) {
    vad.acceptWaveform(samples.subarray(start, start + 512))
    drain()
  }
  vad.flush()
  drain()
  return segments
}

const toMs = (sample: number) => Math.round((sample / sampleRate) * 1000)

function transcribe({ wavPath, language }: SherpaRequest) {
  const { samples } = sherpa.readWave(wavPath)
  const segments = speechSegments(samples)
  const where = (segment: Segment) => ({
    startMs: toMs(segment.startSample),
    endMs: toMs(segment.startSample + segment.samples.length),
  })
  if (samples.length / sampleRate <= longestWholeClipSeconds) {
    const whole = decode(samples, language)
    return {
      ...whole,
      whole: true,
      parts: segments.map((segment) => ({ ...where(segment), text: '' })),
    }
  }
  const decoded = segments.map((segment) => ({
    ...decode(segment.samples, language),
    ...where(segment),
  }))
  return {
    text: decoded.map((part) => part.text).join(' '),
    detected: decoded.find((part) => part.detected !== '')?.detected ?? '',
    whole: false,
    parts: decoded.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
  }
}

process.on('message', (request: SherpaRequest) => {
  try {
    const { text, detected, whole, parts } = transcribe(request)
    process.send?.({ id: request.id, ok: true, text, detected, whole, parts } satisfies SherpaReply)
  } catch {
    process.send?.({ id: request.id, ok: false } satisfies SherpaReply)
  }
})

process.on('disconnect', () => process.exit(0))
