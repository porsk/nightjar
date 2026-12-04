import { describe, expect, it } from 'vitest'
import { entryFilterFields, timelineQuerySchema } from './index.ts'
import { searchBodySchema } from './search.ts'
import { sniffPhoto } from './photos.ts'

const bytes = (...values: (number | string)[]) =>
  Uint8Array.from(
    values.flatMap((value) =>
      typeof value === 'string' ? Array.from(value, (char) => char.charCodeAt(0)) : [value],
    ),
  )

const padded = (head: Uint8Array) => {
  const out = new Uint8Array(32)
  out.set(head)
  return out
}

describe('018-photos: sniffing and filter schemas', () => {
  it('AC-3: JPEG, PNG and WebP are recognised by their bytes', () => {
    expect(sniffPhoto(padded(bytes(0xff, 0xd8, 0xff, 0xe0)))).toBe('jpeg')
    expect(sniffPhoto(padded(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)))).toBe('png')
    expect(sniffPhoto(padded(bytes('RIFF', 1, 2, 3, 4, 'WEBPVP8 ')))).toBe('webp')
  })

  it('AC-3: input that is too short is not a photo', () => {
    expect(sniffPhoto(bytes())).toBeNull()
    expect(sniffPhoto(bytes(0xff, 0xd8))).toBeNull()
    expect(sniffPhoto(bytes('RIFF'))).toBeNull()
  })

  it('AC-4: HEIC and HEIF brands are their own kind, AVIF, GIF and PDF are not photos', () => {
    for (const brand of ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']) {
      expect(sniffPhoto(padded(bytes(0, 0, 0, 24, 'ftyp', brand))), brand).toBe('heic')
    }
    expect(sniffPhoto(padded(bytes(0, 0, 0, 24, 'ftypavif')))).toBeNull()
    expect(sniffPhoto(padded(bytes(0, 0, 0, 24, 'ftypisom')))).toBeNull()
    expect(sniffPhoto(padded(bytes('GIF89a')))).toBeNull()
    expect(sniffPhoto(padded(bytes('%PDF-1.7')))).toBeNull()
  })

  it('AC-14: the photo filter is the literal true, in the query as 1 and in the search body', () => {
    expect(entryFilterFields.photo.safeParse(true).success).toBe(true)
    expect(entryFilterFields.photo.safeParse(false).success).toBe(false)
    expect(timelineQuerySchema.parse({ photo: '1' }).photo).toBe(true)
    for (const bad of ['0', 'yes', 'true', '']) {
      expect(timelineQuerySchema.safeParse({ photo: bad }).success, bad).toBe(false)
    }
    expect(searchBodySchema.safeParse({ q: 'x', photo: true }).success).toBe(true)
    expect(searchBodySchema.safeParse({ q: 'x', photo: 1 }).success).toBe(false)
  })
})
