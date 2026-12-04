import { entryDateSchema, todayIn } from '@nightjar/shared'

/** Seconds between 1904-01-01, where mp4 time starts, and 1970-01-01. */
const mp4EpochOffsetSeconds = 2_082_844_800
const earliestPlausible = Date.UTC(2000, 0, 1)
/** The largest `moov` box that is read. Audio files keep their index far below this. */
const maxMoovBytes = 16 * 1024 * 1024
const maxTopLevelBoxes = 64

type ReadRange = (start: number, length: number) => Promise<Uint8Array>

const fourcc = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0)

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

const plausible = (milliseconds: number, now: Date) =>
  Number.isFinite(milliseconds) &&
  milliseconds >= earliestPlausible &&
  milliseconds <= now.getTime()

interface Box {
  type: string
  /** Where the content starts, after the header. */
  start: number
  end: number
}

function* boxesIn(bytes: Uint8Array, from: number, to: number): Generator<Box> {
  const data = view(bytes)
  let at = from
  while (at + 8 <= to) {
    let size = data.getUint32(at)
    let header = 8
    if (size === 1) {
      if (at + 16 > to) return
      size = Number(data.getBigUint64(at + 8))
      header = 16
    } else if (size === 0) {
      size = to - at
    }
    if (size < header || at + size > to) return
    yield { type: fourcc(bytes, at + 4), start: at + header, end: at + size }
    at += size
  }
}

const childOf = (bytes: Uint8Array, parent: Box, type: string, skip = 0) => {
  for (const box of boxesIn(bytes, parent.start + skip, parent.end)) {
    if (box.type === type) return box
  }
  return undefined
}

/** What a file says about when it was recorded: a moment, or just a calendar day that is kept as written. */
export type RecordingTime = { instant: Date } | { day: string }

function creationTime(moov: Uint8Array, now: Date): RecordingTime | undefined {
  const root: Box = { type: 'moov', start: 0, end: moov.length }
  const mvhd = childOf(moov, root, 'mvhd')
  if (!mvhd) return undefined
  const data = view(moov)
  const version = moov[mvhd.start] ?? 0
  if (version !== 0 && version !== 1) return undefined
  if (mvhd.end - mvhd.start < (version === 1 ? 12 : 8)) return undefined
  const seconds =
    version === 1 ? Number(data.getBigUint64(mvhd.start + 4)) : data.getUint32(mvhd.start + 4)
  if (seconds === 0) return undefined
  const milliseconds = (seconds - mp4EpochOffsetSeconds) * 1000
  return plausible(milliseconds, now) ? { instant: new Date(milliseconds) } : undefined
}

function dayTag(moov: Uint8Array, now: Date): RecordingTime | undefined {
  const root: Box = { type: 'moov', start: 0, end: moov.length }
  const udta = childOf(moov, root, 'udta')
  const meta = udta && childOf(moov, udta, 'meta', 0)
  // `meta` is a full box: four bytes of version and flags come before its children
  const ilst = meta && childOf(moov, meta, 'ilst', 4)
  const tag = ilst && childOf(moov, ilst, '©day')
  const content = tag && childOf(moov, tag, 'data')
  if (!content) return undefined
  const text = new TextDecoder().decode(moov.subarray(content.start + 8, content.end)).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parsed = Date.parse(`${text}T00:00:00Z`)
    return entryDateSchema.safeParse(text).success && plausible(parsed, now)
      ? { day: text }
      : undefined
  }
  const parsed = Date.parse(text)
  return plausible(parsed, now) ? { instant: new Date(parsed) } : undefined
}

/** The recording time stored in an mp4 or m4a file, read without loading the whole file. */
export async function mp4RecordingTime(
  read: ReadRange,
  size: number,
  now: Date,
): Promise<RecordingTime | undefined> {
  const head = await read(0, 12)
  if (fourcc(head, 4) !== 'ftyp') return undefined
  let at = 0
  for (let count = 0; count < maxTopLevelBoxes && at + 8 <= size; count++) {
    const header = await read(at, 16)
    if (header.length < 8) return undefined
    const data = view(header)
    let boxSize = data.getUint32(0)
    let headerLength = 8
    if (boxSize === 1) {
      if (header.length < 16) return undefined
      boxSize = Number(data.getBigUint64(8))
      headerLength = 16
    } else if (boxSize === 0) {
      boxSize = size - at
    }
    if (boxSize < headerLength) return undefined
    if (fourcc(header, 4) === 'moov') {
      if (boxSize > maxMoovBytes) return undefined
      const moov = await read(at + headerLength, boxSize - headerLength)
      return creationTime(moov, now) ?? dayTag(moov, now)
    }
    at += boxSize
  }
  return undefined
}

/** A date in a file name like `20261120_101500`, `2026-11-20 10.15.00` or `Recording_20261120`. Never a future day. */
export function dateInFileName(name: string, today: string): string | undefined {
  const pattern =
    /(?:^|\D)(20\d{2})([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?=\D|$|\d{6}(?!\d))/g
  for (const match of name.matchAll(pattern)) {
    const day = `${match[1] ?? ''}-${match[3] ?? ''}-${match[4] ?? ''}`
    if (entryDateSchema.safeParse(day).success && day <= today) return day
  }
  return undefined
}

const readBlob = (blob: Blob, start: number, length: number) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(new Uint8Array(reader.result as ArrayBuffer))
    }
    reader.onerror = () => {
      reject(new Error('could not read the file'))
    }
    reader.readAsArrayBuffer(blob.slice(start, start + length))
  })

/**
 * The day an uploaded file is most likely about: the recording time inside the file, then a date in the
 * file name, then the time the file was last changed. All in the browser; the name never leaves it.
 */
export async function defaultUploadDay(file: File, timeZone: string, now: Date): Promise<string> {
  const today = todayIn(timeZone, now)
  const recorded = await mp4RecordingTime(
    (start, length) => readBlob(file, start, length),
    file.size,
    now,
  ).catch(() => undefined)
  if (recorded) return 'day' in recorded ? recorded.day : todayIn(timeZone, recorded.instant)
  const named = dateInFileName(file.name, today)
  if (named) return named
  const modified = todayIn(timeZone, new Date(file.lastModified))
  return modified > today ? today : modified
}
