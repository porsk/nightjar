import type { TimelineItem, TimelinePage } from '@nightjar/shared'
import { describe, expect, it } from 'vitest'
import { compareItems, mergeHead, pageHolding, type TimelineData } from './timeline-cache.ts'

const item = (
  id: string,
  entryDate: string,
  createdAt = `${entryDate}T10:00:00.000Z`,
): TimelineItem => ({
  id,
  entryDate,
  createdAt,
  excerpt: id,
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  mood: null,
  journalId: 'j1',
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
})

const page = (items: TimelineItem[], nextCursor: string | null, total: number | null = null) =>
  ({ items, nextCursor, total }) satisfies TimelinePage

/** Entries numbered newest first: e01 is the newest, one per day. */
const day = (n: number) => `2026-11-${String(31 - n).padStart(2, '0')}`
const entries = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => {
    const n = from + index
    return item(`e${String(n).padStart(2, '0')}`, day(n))
  })

/** Four pages of five entries each, cursors c1 to c3, as scrolling down would load them. */
const cached = (): TimelineData => ({
  pages: [
    page(entries(1, 5), 'c1'),
    page(entries(6, 10), 'c2'),
    page(entries(11, 15), 'c3'),
    page(entries(16, 20), 'c4'),
  ],
  pageParams: ['', 'c1', 'c2', 'c3'],
})

const ids = (data: TimelineData) => data.pages.flatMap((p) => p.items.map((i) => i.id))

describe('023-performance: the head refresh merge', () => {
  it('AC-13: new entries go on top and everything cached stays below, in order', () => {
    const fresh = page(
      [item('n2', '2026-12-02'), item('n1', '2026-12-01'), ...entries(1, 3)],
      'c-fresh',
    )
    const merged = mergeHead(cached(), fresh)
    expect(ids(merged)).toEqual(['n2', 'n1', ...entries(1, 20).map((i) => i.id)])
    expect(merged.pages).toHaveLength(4)
  })

  it('AC-13: entries pushed down from page 1 stay, in page 1', () => {
    const fresh = page([item('n1', '2026-12-01'), ...entries(1, 2)], 'c-fresh')
    const merged = mergeHead(cached(), fresh)
    expect(merged.pages[0]?.items.map((i) => i.id)).toEqual([
      'n1',
      'e01',
      'e02',
      'e03',
      'e04',
      'e05',
    ])
  })

  it('AC-13: an entry deleted from page 1 is dropped', () => {
    // e02 is gone: the fresh first page is e01, e03, e04, e05, e06 and one more
    const fresh = page([...entries(1, 1), ...entries(3, 7)], 'c-fresh')
    const merged = mergeHead(cached(), fresh)
    expect(ids(merged)).not.toContain('e02')
    expect(ids(merged)).toEqual([
      'e01',
      'e03',
      'e04',
      'e05',
      'e06',
      'e07',
      ...entries(8, 20).map((i) => i.id),
    ])
  })

  it('AC-13: a deleted entry above the fresh page edge is dropped even when nothing replaces it', () => {
    const fresh = page([...entries(1, 1), ...entries(3, 6)], 'c-fresh')
    const merged = mergeHead(cached(), fresh)
    expect(ids(merged).filter((id) => id === 'e02')).toEqual([])
  })

  it('AC-13: deeper pages, their cursors and the next cursor stay as they were', () => {
    const fresh = page([item('n1', '2026-12-01'), ...entries(1, 4)], 'c-fresh')
    const merged = mergeHead(cached(), fresh)
    expect(merged.pageParams).toEqual(['', 'c1', 'c2', 'c3'])
    expect(merged.pages.map((p) => p.nextCursor)).toEqual(['c1', 'c2', 'c3', 'c4'])
    expect(merged.pages[1]?.items).toEqual(entries(6, 10))
    expect(merged.pages[2]?.items).toEqual(entries(11, 15))
    expect(merged.pages[3]?.items).toEqual(entries(16, 20))
  })

  it('AC-13: an entry that moved from page 4 to the top shows once, on top', () => {
    const moved = item('e18', '2026-12-03')
    const fresh = page([moved, ...entries(1, 4)], 'c-fresh')
    const merged = mergeHead(cached(), fresh)
    expect(ids(merged).filter((id) => id === 'e18')).toEqual(['e18'])
    expect(merged.pages[0]?.items[0]).toEqual(moved)
    expect(merged.pages[3]?.items.map((i) => i.id)).toEqual(['e16', 'e17', 'e19', 'e20'])
  })

  it('AC-13: no entry ever shows twice, whatever the fresh page holds', () => {
    const fresh = page(
      [item('e07', '2026-12-05'), ...entries(1, 6), item('e12', '2026-11-01')],
      'x',
    )
    const merged = mergeHead(cached(), fresh)
    const all = ids(merged)
    expect(new Set(all).size).toBe(all.length)
  })

  it('AC-13: the order stays the server order: date, then created time, then id', () => {
    const merged = mergeHead(cached(), page([item('n1', '2026-12-01'), ...entries(1, 2)], 'x'))
    const all = merged.pages.flatMap((p) => p.items)
    for (let index = 1; index < all.length; index++) {
      const before = all[index - 1]
      const after = all[index]
      if (before && after) expect(compareItems(before, after)).toBeLessThan(0)
    }
    const sameDay = [
      item('b', '2026-11-26', '2026-11-26T09:00:00.000Z'),
      item('a', '2026-11-26', '2026-11-26T09:00:00.000Z'),
      item('c', '2026-11-26', '2026-11-26T18:00:00.000Z'),
    ].sort(compareItems)
    expect(sameDay.map((i) => i.id)).toEqual(['c', 'a', 'b'])
  })

  it('AC-13: a fresh page with no next cursor is the whole list', () => {
    const merged = mergeHead(cached(), page([item('only', '2026-12-01')], null))
    expect(ids(merged)).toEqual(['only'])
    expect(merged.pageParams).toEqual([''])
  })

  it('AC-13: with nothing cached the fresh page is the list', () => {
    const fresh = page(entries(1, 5), 'c1', 7)
    expect(mergeHead(undefined, fresh)).toEqual({ pages: [fresh], pageParams: [''] })
  })

  it('AC-13: the count of a filtered list comes from the fresh page', () => {
    const old = cached()
    old.pages[0] = { ...(old.pages[0] as TimelinePage), total: 40 }
    const merged = mergeHead(old, page([item('n1', '2026-12-01'), ...entries(1, 4)], 'x', 41))
    expect(merged.pages[0]?.total).toBe(41)
  })

  it('AC-13: a page left with no entries goes, and the last page stays for its cursor', () => {
    const fresh = page(entries(1, 12), 'x')
    const merged = mergeHead(cached(), fresh)
    expect(merged.pages).toHaveLength(3)
    expect(merged.pageParams).toEqual(['', 'c2', 'c3'])
    const reachesEverything = mergeHead(cached(), page(entries(1, 20), 'x'))
    expect(reachesEverything.pages.at(-1)?.items).toEqual([])
    expect(reachesEverything.pages.at(-1)?.nextCursor).toBe('c4')
  })

  it('AC-13: pageHolding finds the page of an entry, or -1', () => {
    expect(pageHolding(cached(), 'e12')).toBe(2)
    expect(pageHolding(cached(), 'e01')).toBe(0)
    expect(pageHolding(cached(), 'nope')).toBe(-1)
    expect(pageHolding(undefined, 'e01')).toBe(-1)
  })
})
