import { describe, expect, it } from 'vitest'
import { recordingFileName } from './file-name.ts'

describe('014-download-recording: file name', () => {
  const key = 'media/u/recordings/r.webm'

  it('AC-2: names the recording by its local date and time with the stored extension', () => {
    const saved = new Date('2026-11-26T19:42:30Z')
    expect(recordingFileName(saved, 'Europe/Budapest', key)).toBe('nightjar-2026-11-26-2042.webm')
    expect(recordingFileName(saved, 'America/New_York', key)).toBe('nightjar-2026-11-26-1442.webm')
  })

  it('AC-2: uses the local date at the end of the year and zero pads', () => {
    expect(recordingFileName(new Date('2026-12-31T22:05:00Z'), 'Europe/Budapest', key)).toBe(
      'nightjar-2026-12-31-2305.webm',
    )
    expect(recordingFileName(new Date('2026-01-02T00:03:00Z'), 'UTC', key)).toBe(
      'nightjar-2026-01-02-0003.webm',
    )
  })

  it('AC-2: follows the clock change days', () => {
    expect(recordingFileName(new Date('2026-03-29T00:30:00Z'), 'Europe/Budapest', key)).toBe(
      'nightjar-2026-03-29-0130.webm',
    )
    expect(recordingFileName(new Date('2026-03-29T01:30:00Z'), 'Europe/Budapest', key)).toBe(
      'nightjar-2026-03-29-0330.webm',
    )
    expect(recordingFileName(new Date('2026-10-25T00:30:00Z'), 'Europe/Budapest', key)).toBe(
      'nightjar-2026-10-25-0230.webm',
    )
  })

  it('AC-3: keeps the extension of the stored file', () => {
    for (const extension of ['m4a', 'mp3', 'wav', 'ogg', 'aac', 'flac']) {
      expect(
        recordingFileName(
          new Date('2026-11-26T19:42:30Z'),
          'UTC',
          `media/u/recordings/r.${extension}`,
        ),
      ).toBe(`nightjar-2026-11-26-1942.${extension}`)
    }
  })
})
