import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { entries, photos, recordings } from '../../src/db/schema.ts'
import type { Database } from '../../src/database.ts'
import { photoKey, photoThumbKey } from '../../src/storage.ts'

export const gpsFixture = readFileSync(
  join(import.meta.dirname, '../../../../e2e/fixtures/photo-gps.jpg'),
)

export const jpeg = (width: number, height: number, background = '#3a7bd5') =>
  sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer()

export function photoMultipart(
  data: Buffer,
  { field = 'photo', fileName = 'photo.jpg', contentType = 'image/jpeg' } = {},
  extraParts: { field: string; value: string }[] = [],
) {
  const boundary = `----nightjar${randomUUID()}`
  const extra = extraParts
    .map(
      (part) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`,
    )
    .join('')
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`
  return {
    payload: Buffer.concat([
      Buffer.from(extra + head),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  }
}

export interface PhotoJson {
  id: string
  entryId: string
  width: number
  height: number
  createdAt: string
}

export function uploadPhoto(
  test: { app: Pick<FastifyInstance, 'inject'> },
  user: { cookie: string },
  entryId: string,
  data: Buffer,
  options?: Parameters<typeof photoMultipart>[1],
  extraParts?: Parameters<typeof photoMultipart>[2],
) {
  const { payload, headers } = photoMultipart(data, options, extraParts)
  return test.app.inject({
    method: 'POST',
    url: `/api/v1/entries/${entryId}/photos`,
    headers: { cookie: user.cookie, ...headers },
    payload,
  })
}

/** A multipart body with two file parts. */
export function twoFileMultipart(first: Buffer, second: Buffer) {
  const boundary = `----nightjar${randomUUID()}`
  const part = (name: string, data: Buffer) => [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${name}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    ),
    data,
    Buffer.from('\r\n'),
  ]
  return {
    payload: Buffer.concat([
      ...part('one', first),
      ...part('two', second),
      Buffer.from(`--${boundary}--\r\n`),
    ]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  }
}

/** An HEIC or HEIF file as far as the sniffer looks: an `ftyp` box with the brand, then padding. */
export const heicLike = (brand: string) =>
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(200, 1)])

/** A photo row and its two files, made without the upload route. */
export async function seedPhoto(
  database: Database,
  dataDir: string,
  userId: string,
  entryId: string,
  options: { files?: boolean; createdAt?: Date } = {},
) {
  const id = randomUUID()
  if (options.files !== false) {
    for (const key of [photoKey(userId, id), photoThumbKey(userId, id)]) {
      const path = join(dataDir, key)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, Buffer.from('seeded'))
    }
  }
  await database.db.insert(photos).values({
    id,
    userId,
    entryId,
    width: 10,
    height: 10,
    sizeBytes: 6,
    ...(options.createdAt ? { createdAt: options.createdAt } : {}),
  })
  return id
}

/** A recording row with an audio file on disk, for delete tests that need no transcription. */
export async function seedRecordingFile(
  database: Database,
  dataDir: string,
  userId: string,
  entryId: string,
) {
  const id = randomUUID()
  const key = `media/${userId}/recordings/${id}.wav`
  const path = join(dataDir, key)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.from('audio'))
  await database.db.insert(recordings).values({
    id,
    userId,
    entryId,
    filePath: key,
    mimeType: 'audio/wav',
    sizeBytes: 5,
    durationMs: 1000,
    language: 'en',
    status: 'skipped',
  })
  return { id, key }
}

export const fileExists = (dataDir: string, key: string) => existsSync(join(dataDir, key))

export const insertEntry = async (database: Database, userId: string, journalId: string) => {
  const [row] = await database.db
    .insert(entries)
    .values({ userId, journalId, entryDate: '2026-11-21' })
    .returning({ id: entries.id })
  if (!row) throw new Error('entry was not made')
  return row.id
}
