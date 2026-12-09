import { join } from 'node:path'
import type { Language } from '@nightjar/shared'
import manifest from './media/manifest.json' with { type: 'json' }
import { enSample } from './en.ts'
import { huSample } from './hu.ts'
import type { SampleSet } from './types.ts'

export { sampleCreatedAt, resolveSampleDay, zonedInstant } from './resolve-date.ts'
export type { SampleEntry, SampleSet } from './types.ts'

/** Where the processed pictures and clips live. They ship with the code. */
export const sampleMediaDir = join(import.meta.dirname, 'media')

export interface SamplePhotoInfo {
  width: number
  height: number
  sizeBytes: number
}

export interface SampleClipInfo {
  sizeBytes: number
  durationMs: number
  /** `[start0, end0, start1, end1, ...]` in ms, two per word of the transcript. */
  wordTimes: number[]
}

const sets: Record<Language, SampleSet> = { hu: huSample, en: enSample }

export const sampleSetFor = (language: Language): SampleSet => sets[language]

export const samplePhotoInfo = (name: string): SamplePhotoInfo => {
  const info = (manifest.photos as Record<string, SamplePhotoInfo | undefined>)[name]
  if (!info) throw new Error(`sample photo ${name} is missing`)
  return info
}

export const sampleClipInfo = (language: Language): SampleClipInfo => {
  const info = (manifest.clips as Record<string, SampleClipInfo | undefined>)[language]
  if (!info) throw new Error(`sample clip ${language} is missing`)
  return info
}

export const sampleClipFile = (language: Language) => join(sampleMediaDir, `${language}-sample.wav`)

/** How many of each kind a sample set holds, so a guest's own additions can be told from it. */
export function sampleCounts(language: Language) {
  const { entries } = sampleSetFor(language)
  return {
    entries: entries.length,
    textEntries: entries.filter((entry) => !entry.voice).length,
    recordings: entries.filter((entry) => entry.voice).length,
    photos: entries.filter((entry) => entry.photo).length,
  }
}
