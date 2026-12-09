import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { splitWords } from '@nightjar/shared/words'
import { describe, expect, it } from 'vitest'
import {
  sampleClipFile,
  sampleClipInfo,
  sampleCounts,
  sampleMediaDir,
  samplePhotoInfo,
  sampleSetFor,
} from './index.ts'

describe.each(['hu', 'en'] as const)('030-demo: the %s sample journal', (language) => {
  const set = sampleSetFor(language)

  it('AC-11: has about 17 entries in 3 journals with 4 photos, a voice entry and a question', () => {
    expect(sampleCounts(language)).toEqual({
      entries: 17,
      textEntries: 16,
      recordings: 1,
      photos: 4,
    })
    expect(new Set(set.entries.map((entry) => entry.journal))).toEqual(
      new Set(['default', 'work', 'kitchen']),
    )
    expect(set.entries.filter((entry) => entry.question)).toHaveLength(1)
    expect(set.entries.filter((entry) => entry.favourite).length).toBeGreaterThan(2)
    expect(set.entries.filter((entry) => entry.mood).length).toBeGreaterThan(10)
  })

  it('AC-12: has one entry from a month ago and one from a year ago', () => {
    expect(
      set.entries.some((entry) => 'monthsAgo' in entry.day && !('yearsAgo' in entry.day)),
    ).toBe(true)
    expect(set.entries.some((entry) => 'yearsAgo' in entry.day)).toBe(true)
  })

  it('AC-11: keeps every entry key and every time of day well formed', () => {
    expect(new Set(set.entries.map((entry) => entry.key)).size).toBe(set.entries.length)
    for (const entry of set.entries) expect(entry.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/)
  })

  it('AC-11: points every photo at a stored picture and thumbnail', () => {
    for (const entry of set.entries.filter((candidate) => candidate.photo)) {
      const name = entry.photo ?? ''
      expect(samplePhotoInfo(name).width).toBeGreaterThan(0)
      expect(existsSync(join(sampleMediaDir, `${name}.jpg`))).toBe(true)
      expect(existsSync(join(sampleMediaDir, `${name}.thumb.webp`))).toBe(true)
    }
  })

  it('AC-11: gives the voice entry a clip with one start and end per word of the transcript', () => {
    const transcript = set.entries.find((entry) => entry.voice)?.voice?.transcript ?? ''
    const clip = sampleClipInfo(language)
    expect(existsSync(sampleClipFile(language))).toBe(true)
    expect(clip.wordTimes).toHaveLength(splitWords(transcript).length * 2)
    expect(clip.wordTimes.every((time) => time >= 0 && time <= clip.durationMs)).toBe(true)
  })

  it('AC-11: every picture, thumbnail and clip the set uses is a file with content', () => {
    const files = set.entries.flatMap((entry) => [
      ...(entry.photo
        ? [
            join(sampleMediaDir, `${entry.photo}.jpg`),
            join(sampleMediaDir, `${entry.photo}.thumb.webp`),
          ]
        : []),
      ...(entry.voice ? [sampleClipFile(language)] : []),
    ])
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) expect(statSync(file).size, file).toBeGreaterThan(0)
  })

  it('has no em dashes', () => {
    const text = JSON.stringify(set)
    expect(text).not.toContain('—')
  })
})

describe('030-demo: the sample journal in two languages', () => {
  it('AC-6: the Hungarian set is its own writing, not the English one', () => {
    const hu = sampleSetFor('hu')
    const en = sampleSetFor('en')
    expect(hu.entries.map((entry) => entry.body)).not.toEqual(en.entries.map((entry) => entry.body))
    expect(hu.journals.work.name).toBe('Munka')
  })

  it('throws for a picture or clip that does not exist', () => {
    expect(() => samplePhotoInfo('nothing')).toThrow(/missing/)
  })
})
