import { searchMinLength } from './search.ts'

export interface MatchRange {
  /** Index of the first matched character in the original text. */
  start: number
  /** Index after the last matched character. */
  end: number
}

/** Letters that NFD leaves whole but the server's accent folding turns into plain ones. */
const plainLetters: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  œ: 'oe',
}

const fold = (char: string) =>
  char
    .normalize('NFD')
    .toLowerCase()
    .replace(/[ßæøłđœ]/g, (letter) => plainLetters[letter] ?? letter)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')

/** The words of a query as the server reads them: no double quotes, split on white space. */
const queryWords = (query: string) =>
  query
    .replaceAll('"', '')
    .split(/\s+/)
    .filter((word) => word.length >= searchMinLength)
    .map((word) => Array.from(word).map(fold).join(''))
    .filter(Boolean)

/**
 * Every place where a word of `query` sits inside `text`, anywhere in a word, ignoring case and accents.
 * The ranges point into the original text, sorted, and overlapping ones are merged.
 */
export function findMatches(text: string, query: string): MatchRange[] {
  const words = queryWords(query)
  if (words.length === 0) return []

  const chars = Array.from(text)
  const folds = chars.map(fold)
  const starts: number[] = []
  let at = 0
  for (const char of chars) {
    starts.push(at)
    at += char.length
  }
  starts.push(at)

  const owner: number[] = []
  folds.forEach((form, index) => {
    for (let unit = 0; unit < form.length; unit += 1) owner.push(index)
  })
  const flat = folds.join('')

  const found: MatchRange[] = []
  for (const word of new Set(words)) {
    for (let from = flat.indexOf(word); from >= 0; from = flat.indexOf(word, from + 1)) {
      const first = owner[from]
      let last = owner[from + word.length - 1]
      if (first === undefined || last === undefined) continue
      while (folds[last + 1] === '') last += 1
      found.push({ start: starts[first] ?? 0, end: starts[last + 1] ?? text.length })
    }
  }

  found.sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: MatchRange[] = []
  for (const range of found) {
    const previous = merged[merged.length - 1]
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}
