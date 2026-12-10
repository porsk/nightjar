import { findMatches, type MatchRange } from '@nightjar/shared/search-match'
import { useMemo, type ReactNode } from 'react'

/** The `mark` elements that show search matches carry this attribute. */
export const hitAttribute = 'data-hit'

/** The search words an entry was opened with, kept in the router state of that history entry. */
export const highlightOf = (state: unknown): string | undefined => {
  const value = (state as { highlight?: unknown } | null)?.highlight
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Wraps the matches of `query` in `<mark>` inside the text nodes of rendered HTML. Only text nodes
 * change, so links, lists and code keep working, and a match never crosses an element boundary.
 */
export function markHtml(html: string, query: string | undefined): { html: string; hits: number } {
  if (!query) return { html, hits: 0 }
  const template = document.createElement('template')
  template.innerHTML = html
  const texts: Text[] = []
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text)

  let hits = 0
  for (const node of texts) {
    const ranges = findMatches(node.data, query)
    if (ranges.length === 0) continue
    hits += ranges.length
    const pieces = document.createDocumentFragment()
    let cursor = 0
    for (const range of ranges) {
      pieces.append(node.data.slice(cursor, range.start))
      const mark = document.createElement('mark')
      mark.setAttribute(hitAttribute, '')
      mark.textContent = node.data.slice(range.start, range.end)
      pieces.append(mark)
      cursor = range.end
    }
    pieces.append(node.data.slice(cursor))
    node.replaceWith(pieces)
  }
  return hits === 0 ? { html, hits } : { html: template.innerHTML, hits }
}

/** Index of the first range that ends after `position`, in sorted, non-overlapping ranges. */
function firstEndingAfter(ranges: readonly MatchRange[], position: number): number {
  let low = 0
  let high = ranges.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((ranges[middle]?.end ?? 0) > position) high = middle
    else low = middle + 1
  }
  return low
}

/** The part of `text` between `from` and `to`, with the matching ranges inside it wrapped in `<mark>`. */
export function markedSlice(
  text: string,
  from: number,
  to: number,
  ranges: readonly MatchRange[],
): ReactNode {
  const parts: ReactNode[] = []
  let cursor = from
  for (let at = firstEndingAfter(ranges, from); at < ranges.length; at += 1) {
    const range = ranges[at]
    if (!range || range.start >= to) break
    const start = Math.max(range.start, from)
    const end = Math.min(range.end, to)
    if (start >= end) continue
    if (start > cursor) parts.push(text.slice(cursor, start))
    parts.push(
      <mark key={start} data-hit="">
        {text.slice(start, end)}
      </mark>,
    )
    cursor = end
  }
  if (cursor === from) return text.slice(from, to)
  if (cursor < to) parts.push(text.slice(cursor, to))
  return parts
}

/** Plain text with the matches of `query` marked. */
export function HighlightedText({ text, query }: { text: string; query: string | undefined }) {
  const ranges = useMemo(() => (query ? findMatches(text, query) : []), [text, query])
  return <>{markedSlice(text, 0, text.length, ranges)}</>
}
