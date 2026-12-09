import './zod-config.ts'
import { z } from 'zod'

export const maxPhotoBytes = 25 * 1024 * 1024
export const maxPhotoPixels = 100_000_000
export const maxPhotosPerEntry = 20
export const photoSniffLength = 32
export const photoPartName = 'photo'

export type PhotoKind = 'jpeg' | 'png' | 'webp' | 'heic'

const heicBrands = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'])

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...Array.from(bytes.subarray(start, start + length)))

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  signature.every((byte, index) => bytes[index] === byte)

/** Finds the picture format from the first bytes of a file. The file name and declared type are never used. */
export function sniffPhoto(bytes: Uint8Array): PhotoKind | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp'
  if (ascii(bytes, 4, 4) === 'ftyp' && heicBrands.has(ascii(bytes, 8, 4))) return 'heic'
  return null
}

export const photoSchema = z.object({
  id: z.string(),
  entryId: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  createdAt: z.string(),
})
export type Photo = z.infer<typeof photoSchema>

export const photosResponseSchema = z.array(photoSchema)
