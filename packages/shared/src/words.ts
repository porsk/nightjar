export const maxTimedWords = 50_000

export interface Word {
  text: string
  /** Index in the text of the word's first character. */
  start: number
}

/** The words of a transcript: runs of non-whitespace. Punctuation stays on its word. */
export function splitWords(text: string): Word[] {
  const words: Word[] = []
  for (const match of text.matchAll(/\S+/g)) words.push({ text: match[0], start: match.index })
  return words
}

/** The index of the last word that starts at or before `ms`, or -1 before the first word. `times` is `[start0, end0, start1, ...]`. */
export function currentWordIndex(times: readonly number[], ms: number): number {
  let low = 0
  let high = times.length / 2 - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if ((times[middle * 2] ?? 0) <= ms) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return found
}

/** Words in a text: pieces between whitespace that hold at least one letter or digit. Same rule for every language. */
export function countWords(text: string): number {
  let total = 0
  for (const piece of text.split(/\s+/u)) if (/[\p{L}\p{N}]/u.test(piece)) total++
  return total
}
