import { maxPhotoPixels } from '@nightjar/shared/photos'
import sharp from 'sharp'

sharp.cache(false)

const maxLongSide = 2560
const thumbLongSide = 480
const maxParallel = 2

export class PhotoDecodeError extends Error {
  readonly tooManyPixels: boolean

  constructor(tooManyPixels: boolean) {
    super(tooManyPixels ? 'photo_too_many_pixels' : 'unsupported_photo')
    this.name = 'PhotoDecodeError'
    this.tooManyPixels = tooManyPixels
  }
}

export interface ProcessedPhoto {
  width: number
  height: number
  sizeBytes: number
}

/** Runs async jobs with at most `limit` at once, the rest wait their turn in memory. */
export function createLimiter(limit: number) {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    else running++
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

/**
 * Turns an upload into the stored JPEG and the thumbnail. Both are auto-oriented, flattened onto white and
 * written without any metadata (sharp drops EXIF, GPS, XMP and profiles unless told to keep them).
 */
export function createPhotoProcessor({ observe }: { observe: (seconds: number) => void }) {
  const limited = createLimiter(maxParallel)

  return (input: string, imageOut: string, thumbOut: string) =>
    limited(async (): Promise<ProcessedPhoto> => {
      const startedAt = performance.now()
      const fit = (side: number) => ({
        width: side,
        height: side,
        fit: 'inside' as const,
        withoutEnlargement: true,
      })
      const image = await sharp(input, { limitInputPixels: maxPhotoPixels, failOn: 'warning' })
        .autoOrient()
        .flatten({ background: '#ffffff' })
        .resize(fit(maxLongSide))
        .jpeg({ quality: 85 })
        .toFile(imageOut)
        .catch((error: unknown) => {
          // a system error (disk full, no permission) is ours to report, not a problem with the picture
          if (typeof (error as { code?: unknown }).code === 'string') throw error
          const message = error instanceof Error ? error.message : ''
          throw new PhotoDecodeError(/pixel limit/i.test(message))
        })
      // the thumbnail comes from the stored picture, so the upload is decoded only once
      await sharp(imageOut).resize(fit(thumbLongSide)).webp({ quality: 75 }).toFile(thumbOut)
      observe((performance.now() - startedAt) / 1000)
      return { width: image.width, height: image.height, sizeBytes: image.size }
    })
}

export type PhotoProcessor = ReturnType<typeof createPhotoProcessor>
