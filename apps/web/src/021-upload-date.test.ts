import { describe, expect, it } from 'vitest'
import { dateInFileName, defaultUploadDay, mp4RecordingTime } from './upload-date.ts'

const mp4Epoch = 2_082_844_800

const u32 = (value: number) => {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value)
  return bytes
}

const u64 = (value: number) => {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value))
  return bytes
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const text = (value: string) => Uint8Array.from(Array.from(value, (char) => char.charCodeAt(0)))

const box = (type: string, ...content: Uint8Array[]) => {
  const body = concat(...content)
  return concat(u32(body.length + 8), text(type), body)
}

const instantOf = (found: Awaited<ReturnType<typeof mp4RecordingTime>>) =>
  found && 'instant' in found ? found.instant.toISOString() : undefined

/** A box whose size is in the 64-bit field after the type, as large boxes are written. */
const largeBox = (type: string, ...content: Uint8Array[]) => {
  const body = concat(...content)
  return concat(u32(1), text(type), u64(body.length + 16), body)
}

const mvhd = (unix: number, version: 0 | 1 = 0) =>
  version === 0
    ? box('mvhd', Uint8Array.of(0, 0, 0, 0), u32(unix + mp4Epoch), new Uint8Array(92))
    : box('mvhd', Uint8Array.of(1, 0, 0, 0), u64(unix + mp4Epoch), new Uint8Array(96))

const ftyp = box('ftyp', text('M4A '), u32(0), text('M4A mp42isom'))

/** `moov` first, then a body of audio; or the other way round like a recorder that writes the index last. */
const m4a = (
  moov: Uint8Array,
  order: 'moov-first' | 'moov-last' = 'moov-first',
  audioBytes = 4000,
) => {
  const mdat = box('mdat', new Uint8Array(audioBytes))
  return order === 'moov-first' ? concat(ftyp, moov, mdat) : concat(ftyp, mdat, moov)
}

const reader = (file: Uint8Array) => {
  const reads: [number, number][] = []
  return {
    reads,
    read: (start: number, length: number) => {
      reads.push([start, length])
      return Promise.resolve(file.slice(start, start + length))
    },
  }
}

const now = new Date('2026-12-04T12:00:00Z')
const unix = (iso: string) => Date.parse(iso) / 1000

describe('021-chunked-upload: upload date from the file', () => {
  it('AC-30: reads the creation time of an m4a with the index first, version 0 and version 1', async () => {
    for (const version of [0, 1] as const) {
      const file = m4a(box('moov', mvhd(unix('2026-11-20T10:15:00Z'), version)))
      const { read } = reader(file)
      const found = await mp4RecordingTime(read, file.length, now)
      expect(instantOf(found), `version ${String(version)}`).toBe('2026-11-20T10:15:00.000Z')
    }
  })

  it('AC-30: finds the index at the end without reading the audio in between', async () => {
    for (const version of [0, 1] as const) {
      const file = m4a(
        box('moov', mvhd(unix('2026-11-20T10:15:00Z'), version)),
        'moov-last',
        5_000_000,
      )
      const { read, reads } = reader(file)
      const found = await mp4RecordingTime(read, file.length, now)
      expect(instantOf(found)).toBe('2026-11-20T10:15:00.000Z')
      expect(Math.max(...reads.map(([, length]) => length))).toBeLessThan(1000)
    }
  })

  const dayTagOf = (value: string) =>
    box(
      'udta',
      box('meta', u32(0), box('ilst', box('©day', box('data', u32(1), u32(0), text(value))))),
    )

  it('AC-30: falls back to the day tag when the creation time is not plausible', async () => {
    const file = m4a(box('moov', mvhd(-mp4Epoch), dayTagOf('2026-11-19T08:00:00Z')))
    const found = await mp4RecordingTime(reader(file).read, file.length, now)
    expect(instantOf(found)).toBe('2026-11-19T08:00:00.000Z')
  })

  it('AC-30: a day tag with only a date is kept as that day in every time zone', async () => {
    const bytes = m4a(box('moov', mvhd(-mp4Epoch), dayTagOf('2026-11-19')))
    expect(await mp4RecordingTime(reader(bytes).read, bytes.length, now)).toEqual({
      day: '2026-11-19',
    })
    const file = new File([bytes], 'a.m4a')
    for (const zone of ['Europe/Budapest', 'UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
      expect(await defaultUploadDay(file, zone, now), zone).toBe('2026-11-19')
    }
  })

  it('AC-30: an index in a box with a 64-bit size is read from after its 16-byte header', async () => {
    const file = m4a(largeBox('moov', mvhd(unix('2026-11-20T10:15:00Z'))))
    const found = await mp4RecordingTime(reader(file).read, file.length, now)
    expect(instantOf(found)).toBe('2026-11-20T10:15:00.000Z')
    const last = m4a(largeBox('moov', mvhd(unix('2026-11-20T10:15:00Z'), 1)), 'moov-last')
    expect(instantOf(await mp4RecordingTime(reader(last).read, last.length, now))).toBe(
      '2026-11-20T10:15:00.000Z',
    )
  })

  it('AC-30: ignores zero, a time before 2000 and a time in the future', async () => {
    for (const seconds of [0, unix('1999-06-01T00:00:00Z'), unix('2027-01-01T00:00:00Z')]) {
      const file = m4a(box('moov', mvhd(seconds)))
      expect(await mp4RecordingTime(reader(file).read, file.length, now), String(seconds)).toBe(
        undefined,
      )
    }
  })

  it('AC-30: other formats and broken files give nothing', async () => {
    const wav = concat(text('RIFF'), u32(36), text('WAVE'), new Uint8Array(100))
    expect(await mp4RecordingTime(reader(wav).read, wav.length, now)).toBeUndefined()
    const cut = m4a(box('moov', mvhd(unix('2026-11-20T10:15:00Z')))).slice(0, 40)
    expect(await mp4RecordingTime(reader(cut).read, cut.length, now)).toBeUndefined()
  })

  it('AC-30: finds the date in common recorder file names, and only real days', () => {
    const today = '2026-12-04'
    const cases: [string, string | undefined][] = [
      ['20261120_101500.m4a', '2026-11-20'],
      ['2026-11-20 10.15.00.m4a', '2026-11-20'],
      ['Recording_20261120.m4a', '2026-11-20'],
      ['Voice 20261120-101500.m4a', '2026-11-20'],
      ['20261120101500.m4a', '2026-11-20'],
      ['memo 2026_11_20.mp3', '2026-11-20'],
      ['20261340_101500.m4a', undefined],
      ['2026-02-30.m4a', undefined],
      ['20270105_101500.m4a', undefined],
      ['hangjegyzet.m4a', undefined],
      ['12026112012.m4a', undefined],
      ['2026-1120.m4a', undefined],
      ['2026-11-20-5551234567.m4a', '2026-11-20'],
    ]
    for (const [name, expected] of cases) expect(dateInFileName(name, today), name).toBe(expected)
  })

  it('AC-30: the recording time wins over the file name and the last-modified time', async () => {
    const bytes = m4a(box('moov', mvhd(unix('2026-11-18T10:15:00Z'))))
    const file = new File([bytes], '20261120_101500.m4a', {
      lastModified: Date.parse('2026-12-01T10:00:00Z'),
    })
    expect(await defaultUploadDay(file, 'Europe/Budapest', now)).toBe('2026-11-18')
    const named = new File(['x'], '20261120_101500.m4a', {
      lastModified: Date.parse('2026-12-01T10:00:00Z'),
    })
    expect(await defaultUploadDay(named, 'Europe/Budapest', now)).toBe('2026-11-20')
    const plain = new File(['x'], 'hangjegyzet.m4a', {
      lastModified: Date.parse('2026-12-01T10:00:00Z'),
    })
    expect(await defaultUploadDay(plain, 'Europe/Budapest', now)).toBe('2026-12-01')
  })

  it('AC-30: the day follows the time zone around midnight', async () => {
    const bytes = m4a(box('moov', mvhd(unix('2026-11-20T23:30:00Z'))))
    const file = new File([bytes], 'a.m4a')
    expect(await defaultUploadDay(file, 'Europe/Budapest', now)).toBe('2026-11-21')
    expect(await defaultUploadDay(file, 'UTC', now)).toBe('2026-11-20')
    expect(await defaultUploadDay(file, 'America/Los_Angeles', now)).toBe('2026-11-20')
  })
})
