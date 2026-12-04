import { maxTimedWords, splitWords } from '@nightjar/shared/words'
import { diffArrays } from 'diff'

/** A bit of text from a vendor with its time. A piece the vendor gave no time for has `null` times. */
export interface TimedPiece {
  text: string
  startMs: number | null
  endMs: number | null
  /** The vendor sends whole words, so each piece starts a word even without a leading space. */
  wordStart?: boolean
}

/** A stretch of speech found by the voice activity detector, with the text decoded from it when there is one. */
export interface SpeechSpan {
  startMs: number
  endMs: number
  text: string
}

/** Most words one re-alignment diff handles before the times are dropped. */
export const maxChangedWords = 2000

/** Replacing a word is one removal and one addition, so this allows `maxChangedWords` replaced words. */
const maxEdits = 2 * maxChangedWords
const maxVendorEdits = 20_000

/** A diff runs on the event loop, so it gives up after this long and the times become `null`. */
export const realignTimeoutMs = 300
const vendorTimeoutMs = 1000

type Span = [start: number, end: number]

/** Shares `lo` to `hi` among words by their length. Every word has at least one character's share. */
function spread(words: readonly string[], lo: number, hi: number): Span[] {
  const total = words.reduce((sum, word) => sum + Math.max(1, word.length), 0)
  const end = Math.max(lo, hi)
  let used = 0
  return words.map((word) => {
    const start = lo + ((end - lo) * used) / total
    used += Math.max(1, word.length)
    return [start, lo + ((end - lo) * used) / total]
  })
}

/**
 * Makes the stored form of word times: two numbers per word, whole milliseconds inside the recording, each
 * start at or before its end and the starts never going down. Anything that cannot be that gives `null`.
 */
export function storableWordTimes(
  text: string,
  times: readonly number[] | null | undefined,
  durationMs: number,
): number[] | null {
  const count = splitWords(text).length
  if (!times || count === 0 || count > maxTimedWords || times.length !== count * 2) return null
  const result: number[] = []
  let floor = 0
  for (let word = 0; word < count; word++) {
    const rawStart = times[word * 2]
    const rawEnd = times[word * 2 + 1]
    if (rawStart === undefined || rawEnd === undefined) return null
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null
    const start = Math.min(Math.max(Math.round(rawStart), floor, 0), durationMs)
    const end = Math.min(Math.max(Math.round(rawEnd), start), durationMs)
    result.push(start, end)
    floor = start
  }
  return result
}

/** Spreads the words of a text evenly over the recording. */
export function evenWordTimes(text: string, durationMs: number): number[] | null {
  const words = splitWords(text)
  if (words.length === 0) return null
  return words.flatMap((_word, index) => [
    Math.floor((index * durationMs) / words.length),
    Math.floor(((index + 1) * durationMs) / words.length),
  ])
}

/** A word as the vendor heard it: its pieces joined, with the time of its first and last timed piece. */
interface VendorWord {
  text: string
  span: Span | null
}

function vendorWords(pieces: readonly TimedPiece[]): VendorWord[] {
  const grouped: { text: string; start: number | null; end: number | null }[] = []
  let open = false
  for (const piece of pieces) {
    const starts = piece.wordStart === true || /^\s/u.test(piece.text) || !open
    if (piece.text.trim() === '') {
      open = false
      continue
    }
    if (starts) grouped.push({ text: '', start: null, end: null })
    const word = grouped.at(-1)
    if (!word) continue
    word.text += piece.text.trim()
    if (piece.startMs !== null && word.start === null) word.start = piece.startMs
    if (piece.endMs !== null) word.end = piece.endMs
    open = !/\s$/u.test(piece.text)
  }
  return grouped.map(({ text, start, end }) => ({
    text,
    span: start !== null && end !== null ? [start, Math.max(start, end)] : null,
  }))
}

/** Lower case, letters and digits only, so commas and dashes cannot keep two spellings of a word apart. */
const normalized = (word: string) => word.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

/**
 * Word times from timed pieces of text. The vendor's words are matched to the words of `text` with a word diff
 * (lower case, no punctuation), so extra or missing punctuation or a different word cannot shift what follows.
 * A matched word gets the time of its vendor word. Words that got no time are spread between their placed
 * neighbours. When no word is placed the result is `null`.
 */
export function timesFromPieces(
  text: string,
  pieces: readonly TimedPiece[],
  durationMs: number,
): number[] | null {
  const words = splitWords(text)
  if (words.length === 0) return null
  const vendor = vendorWords(pieces)
  const changes = diffArrays(
    vendor.map((word) => normalized(word.text)),
    words.map((word) => normalized(word.text)),
    { maxEditLength: maxVendorEdits, timeout: vendorTimeoutMs },
  )
  if (!changes) return null

  const placed: (Span | null)[] = []
  let vendorAt = 0
  for (const change of changes) {
    if (change.added) {
      for (let count = 0; count < change.value.length; count++) placed.push(null)
    } else if (change.removed) {
      vendorAt += change.value.length
    } else {
      for (let count = 0; count < change.value.length; count++) {
        placed.push(vendor[vendorAt + count]?.span ?? null)
      }
      vendorAt += change.value.length
    }
  }
  if (placed.every((span) => span === null)) return null

  const result: Span[] = []
  let index = 0
  while (index < words.length) {
    const here = placed[index]
    if (here) {
      result.push(here)
      index++
      continue
    }
    let stop = index
    while (stop < words.length && placed[stop] === null) stop++
    const before = result.at(-1)?.[1] ?? 0
    const after = placed[stop]?.[0] ?? Math.max(before, durationMs)
    result.push(
      ...spread(
        words.slice(index, stop).map((word) => word.text),
        before,
        after,
      ),
    )
    index = stop
  }
  return result.flatMap(([start, end]) => [start, end])
}

/** One part of a cloud transcript: its text, where it starts in the whole recording, and the pieces the vendor gave. */
export interface TranscribedPart {
  text: string
  startMs: number
  pieces: readonly TimedPiece[] | undefined
}

/**
 * Joins the parts of a split recording into one text and its word times. Pieces are shifted by the start of their
 * part. A part with text but no pieces cannot be timed, so the whole transcript gets `null`.
 */
export function joinParts(
  parts: readonly TranscribedPart[],
  durationMs: number,
): { text: string; wordTimes: number[] | null } {
  const filled = parts
    .map((part) => ({ ...part, text: part.text.trim() }))
    .filter((part) => part.text !== '')
  const text = filled.map((part) => part.text).join(' ')
  if (filled.some((part) => !part.pieces?.length)) return { text, wordTimes: null }
  const pieces = filled.flatMap((part) =>
    (part.pieces ?? []).map((piece, index): TimedPiece => ({
      ...piece,
      wordStart: piece.wordStart === true || index === 0,
      startMs: piece.startMs === null ? null : piece.startMs + part.startMs,
      endMs: piece.endMs === null ? null : piece.endMs + part.startMs,
    })),
  )
  return { text, wordTimes: timesFromPieces(text, pieces, durationMs) }
}

/** Maps a moment of the speech laid end to end back to the real recording time. */
function toRealTime(spans: readonly Span[], virtual: number, asEnd: boolean): number {
  let offset = 0
  for (const [start, end] of spans) {
    const length = end - start
    const inside = asEnd ? virtual <= offset + length : virtual < offset + length
    if (inside) return start + Math.max(0, virtual - offset)
    offset += length
  }
  return spans.at(-1)?.[1] ?? 0
}

/**
 * Estimates word times for the local model, which gives no times for words. A long clip was decoded in
 * pieces: the words of each piece share that piece's time. A short clip was decoded whole: its words share the
 * speech the detector found, with the pauses cut out and put back afterwards.
 */
export function estimateWordTimes(options: {
  text: string
  durationMs: number
  /** `true` when the clip was decoded whole and `parts` only say where speech is. */
  whole: boolean
  parts: readonly SpeechSpan[]
}): number[] | null {
  const { text, durationMs, whole, parts } = options
  if (!whole) {
    const spans = parts.flatMap((part) => {
      const words = splitWords(part.text).map((word) => word.text)
      return spread(words, part.startMs, part.endMs)
    })
    return spans.flatMap(([start, end]) => [start, end])
  }
  const words = splitWords(text).map((word) => word.text)
  if (words.length === 0) return null
  const speech = parts
    .filter((part) => part.endMs > part.startMs)
    .map((part): Span => [part.startMs, part.endMs])
  if (speech.length === 0) {
    return spread(words, 0, durationMs).flatMap(([start, end]) => [start, end])
  }
  const total = speech.reduce((sum, [start, end]) => sum + (end - start), 0)
  return spread(words, 0, total).flatMap(([start, end]) => [
    toRealTime(speech, start, false),
    toRealTime(speech, end, true),
  ])
}

/**
 * The word times of an edited text. Unchanged words keep their times, changed words share the time of the
 * words they replace, and new words fill the gap they were put in. `null` when the old text had no times or
 * the edit changed too much or the diff took longer than `timeoutMs`.
 */
export function realignWordTimes(
  oldText: string,
  oldTimes: readonly number[] | null,
  newText: string,
  durationMs: number,
  timeoutMs = realignTimeoutMs,
): number[] | null {
  const oldWords = splitWords(oldText).map((word) => word.text)
  const newWords = splitWords(newText).map((word) => word.text)
  if (!oldTimes || oldTimes.length !== oldWords.length * 2 || newWords.length === 0) return null
  const changes = diffArrays(oldWords, newWords, { maxEditLength: maxEdits, timeout: timeoutMs })
  if (!changes) return null

  const result: Span[] = []
  let oldIndex = 0
  const oldSpan = (index: number): Span => [oldTimes[index * 2] ?? 0, oldTimes[index * 2 + 1] ?? 0]

  for (let at = 0; at < changes.length; at++) {
    const change = changes[at]
    if (!change) continue
    if (!change.added && !change.removed) {
      for (let word = 0; word < change.value.length; word++) result.push(oldSpan(oldIndex + word))
      oldIndex += change.value.length
      continue
    }
    let removed = 0
    let added: string[] = []
    for (; at < changes.length; at++) {
      const run = changes[at]
      if (!run || (!run.added && !run.removed)) break
      if (run.removed) removed += run.value.length
      else added = added.concat(run.value)
    }
    at--
    const firstRemoved = oldIndex
    oldIndex += removed
    if (added.length === 0) continue
    const previousEnd = result.at(-1)?.[1] ?? 0
    const [lo, hi] =
      removed > 0
        ? ([oldSpan(firstRemoved)[0], oldSpan(oldIndex - 1)[1]] as Span)
        : ([previousEnd, oldIndex < oldWords.length ? oldSpan(oldIndex)[0] : durationMs] as Span)
    result.push(...spread(added, lo, hi))
  }
  return storableWordTimes(
    newText,
    result.flatMap(([start, end]) => [start, end]),
    durationMs,
  )
}
