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
      try {
        const upright = () =>
          sharp(input, { limitInputPixels: maxPhotoPixels, failOn: 'warning' })
            .autoOrient()
            .flatten({ background: '#ffffff' })
        const fit = (side: number) => ({
          width: side,
          height: side,
          fit: 'inside' as const,
          withoutEnlargement: true,
        })
        const [image, thumb] = await Promise.allSettled([
          upright().resize(fit(maxLongSide)).jpeg({ quality: 85 }).toFile(imageOut),
          upright().resize(fit(thumbLongSide)).webp({ quality: 75 }).toFile(thumbOut),
        ])
        if (image.status === 'rejected') throw image.reason
        if (thumb.status === 'rejected') throw thumb.reason
        observe((performance.now() - startedAt) / 1000)
        return { width: image.value.width, height: image.value.height, sizeBytes: image.value.size }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        throw new PhotoDecodeError(/pixel limit/i.test(message))
      }
    })
}

export type PhotoProcessor = ReturnType<typeof createPhotoProcessor>
