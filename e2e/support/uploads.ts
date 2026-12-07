import { writeFileSync } from 'node:fs'
import type { Page, Request } from '@playwright/test'

/** A valid mono 16-bit 16 kHz WAV file of exactly `bytes` bytes, all silence. */
export function silentWav(bytes: number) {
  const data = bytes - 44
  const file = Buffer.alloc(bytes)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + data, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(16000, 24)
  file.writeUInt32LE(32000, 28)
  file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(data, 40)
  return file
}

export function writeSilentWav(path: string, bytes: number) {
  writeFileSync(path, silentWav(bytes))
}

export const partUrl = /\/api\/v1\/uploads\/[^/]+\/parts\/(\d+)$/

export const partIndex = (request: Request) => Number(partUrl.exec(request.url())?.[1] ?? -1)

/** Every request to the upload API the page makes, as "METHOD path". */
export function watchUploads(page: Page) {
  const seen: { method: string; path: string; size: number; url: string }[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/v1/')) return
    seen.push({
      method: request.method(),
      path: url.pathname,
      size: request.postDataBuffer()?.length ?? 0,
      url: request.url(),
    })
  })
  return seen
}
