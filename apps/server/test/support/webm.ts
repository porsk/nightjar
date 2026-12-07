import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ids = {
  segment: 0x18538067,
  info: 0x1549a966,
  duration: 0x4489,
  cluster: 0x1f43b675,
  cues: 0x1c53bb6b,
}

interface Element {
  id: number
  start: number
  dataStart: number
  size: number | undefined
}

/** Reads one EBML element header. An unknown size (all ones) answers `undefined`. */
function readElement(bytes: Buffer, at: number): Element {
  const first = bytes[at] ?? 0
  const idLength = Math.clz32(first) - 24 + 1
  const id = bytes.readUIntBE(at, idLength)
  const sizeAt = at + idLength
  const sizeFirst = bytes[sizeAt] ?? 0
  const sizeLength = Math.clz32(sizeFirst) - 24 + 1
  let size = sizeFirst & (0xff >> sizeLength)
  let unknown = size === 0xff >> sizeLength
  for (let i = 1; i < sizeLength; i++) {
    const byte = bytes[sizeAt + i] ?? 0
    size = size * 256 + byte
    unknown &&= byte === 0xff
  }
  return { id, start: at, dataStart: sizeAt + sizeLength, size: unknown ? undefined : size }
}

function children(bytes: Buffer, from: number, to: number) {
  const found: Element[] = []
  for (let at = from; at < to;) {
    const element = readElement(bytes, at)
    found.push(element)
    if (element.size === undefined) break
    at = element.dataStart + element.size
  }
  return found
}

export interface WebmLayout {
  /** Byte offset of the first Cues element, if there is one. */
  cuesAt: number | undefined
  firstClusterAt: number | undefined
  hasDuration: boolean
}

/** Where the index and the first audio sit in a webm file, read from its EBML structure. */
export function webmLayout(bytes: Buffer): WebmLayout {
  const header = readElement(bytes, 0)
  const segmentAt = header.dataStart + (header.size ?? 0)
  const segment = readElement(bytes, segmentAt)
  if (segment.id !== ids.segment) throw new Error('no segment')
  const top = children(
    bytes,
    segment.dataStart,
    segment.size ? segment.dataStart + segment.size : bytes.length,
  )
  const info = top.find((element) => element.id === ids.info)
  const infoChildren =
    info?.size === undefined ? [] : children(bytes, info.dataStart, info.dataStart + info.size)
  return {
    cuesAt: top.find((element) => element.id === ids.cues)?.start,
    firstClusterAt: top.find((element) => element.id === ids.cluster)?.start,
    hasDuration: infoChildren.some((element) => element.id === ids.duration),
  }
}

export const hasSeekIndexInFront = (bytes: Buffer) => {
  const { cuesAt, firstClusterAt, hasDuration } = webmLayout(bytes)
  return (
    cuesAt !== undefined && firstClusterAt !== undefined && cuesAt < firstClusterAt && hasDuration
  )
}

/** Opus in webm written to a pipe, so it has no Cues and no Duration, like MediaRecorder output. */
export function cuelessWebm(seconds: number): Buffer {
  return execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${String(seconds)}:sample_rate=48000`,
      '-c:a',
      'libopus',
      '-f',
      'webm',
      'pipe:1',
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  )
}

/** Size and hash of every audio packet, in order. Equal lists mean the same audio bytes. */
export function packetHashes(data: Buffer, extension: string): string[] {
  const folder = mkdtempSync(join(tmpdir(), 'nightjar-packets-'))
  try {
    const path = join(folder, `in.${extension}`)
    writeFileSync(path, data)
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_data_hash',
        'sha256',
        '-show_entries',
        'packet=size,data_hash',
        '-of',
        'csv=p=0',
        path,
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    const hashes = out.split(/\r?\n/).filter(Boolean)
    // an empty list would make any two files look alike
    if (hashes.length === 0) throw new Error('no audio packets found')
    return hashes
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Length in seconds from decoding every frame, which needs no header. */
export function decodedSeconds(path: string): number {
  const out = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-i', path, '-f', 'null', '-progress', 'pipe:1', '-nostats', '-'],
    { encoding: 'utf8' },
  )
  const last = [...out.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1]
  return Number(last) / 1e6
}
