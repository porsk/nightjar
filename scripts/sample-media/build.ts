// Makes the stored form of the demo sample media from the originals, once, and writes it next to the sample data.
// Photos go through the same pipeline as uploads (JPEG + thumbnail WebP, no metadata). The two speech clips are
// copied as they are (WAV is stored untouched) and get word times from the speech the silence detector finds.
// Usage: node scripts/sample-media/build.ts   (needs ffmpeg on the PATH)
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { detectSilences, measureDurationMs } from '../../apps/server/src/audio/ffmpeg.ts'
import { createPhotoProcessor } from '../../apps/server/src/modules/photos/process.ts'
import {
  estimateWordTimes,
  storableWordTimes,
} from '../../apps/server/src/modules/transcription/word-times.ts'
import { enSample } from '../../apps/server/src/modules/demo/sample/en.ts'
import { huSample } from '../../apps/server/src/modules/demo/sample/hu.ts'

const root = path.join(import.meta.dirname, '..', '..')
const photoSources = path.join(import.meta.dirname, 'photos')
const fixtures = path.join(root, 'e2e', 'fixtures')
const mediaDir = path.join(root, 'apps', 'server', 'src', 'modules', 'demo', 'sample', 'media')

rmSync(mediaDir, { recursive: true, force: true })
mkdirSync(mediaDir, { recursive: true })

const processPhoto = createPhotoProcessor({ observe: () => undefined })
const photos: Record<string, { width: number; height: number; sizeBytes: number }> = {}
for (const file of readdirSync(photoSources).filter((name) => name.endsWith('.jpg'))) {
  const name = path.basename(file, '.jpg')
  photos[name] = await processPhoto(
    path.join(photoSources, file),
    path.join(mediaDir, `${name}.jpg`),
    path.join(mediaDir, `${name}.thumb.webp`),
  )
}

const voiceOf = (set: typeof enSample) => {
  const transcript = set.entries.find((entry) => entry.voice)?.voice?.transcript
  if (!transcript) throw new Error(`no voice entry in the ${set.language} sample`)
  return transcript
}

const clips: Record<string, { sizeBytes: number; durationMs: number; wordTimes: number[] }> = {}
for (const set of [enSample, huSample]) {
  const name = `${set.language}-sample.wav`
  const source = path.join(fixtures, name)
  copyFileSync(source, path.join(mediaDir, name))
  const durationMs = await measureDurationMs(source, 'wav')
  const silences = await detectSilences(source, 'wav')
  const speech: { startMs: number; endMs: number; text: string }[] = []
  let cursor = 0
  for (const silence of silences) {
    if (silence.startSeconds * 1000 > cursor) {
      speech.push({ startMs: cursor, endMs: silence.startSeconds * 1000, text: '' })
    }
    cursor = Math.min(durationMs, silence.endSeconds * 1000)
  }
  if (cursor < durationMs) speech.push({ startMs: cursor, endMs: durationMs, text: '' })
  const text = voiceOf(set)
  const estimated = estimateWordTimes({ text, durationMs, whole: true, parts: speech })
  const wordTimes = storableWordTimes(text, estimated, durationMs)
  if (!wordTimes) throw new Error(`no word times for the ${set.language} clip`)
  clips[set.language] = { sizeBytes: statSync(source).size, durationMs, wordTimes }
}

writeFileSync(path.join(mediaDir, 'manifest.json'), `${JSON.stringify({ photos, clips })}\n`)
console.log(`wrote ${mediaDir}`)
