import type { TimelineItem } from '@nightjar/shared'
import { QueryClientProvider, useInfiniteQuery, type QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { entryQuery, timelineQuery } from './api.ts'
import { createQueryClient } from './query-client.ts'
import { entryBody } from './test-browser.ts'
import { FakeEventSource } from './test-fakes.ts'
import { json, stubApi } from './test-utils.tsx'
import { headRefresh, takeHeadStale, type TimelineData } from './timeline-cache.ts'
import { useLiveUpdates } from './use-live-updates.ts'

const item = (id: string, entryDate: string): TimelineItem => ({
  id,
  entryDate,
  createdAt: `${entryDate}T10:00:00.000Z`,
  excerpt: `entry ${id}`,
  hasRecordings: false,
  totalDurationMs: 0,
  badge: null,
  mood: null,
  journalId: 'j1',
  isFavourite: false,
  photoCount: 0,
  firstPhotoId: null,
})

const day = (n: number) => `2026-11-${String(30 - n).padStart(2, '0')}`

/** Four pages of two entries: e1 e2 | e3 e4 | e5 e6 | e7 e8, with cursors c1 to c3. */
const fourPages = (): TimelineData => ({
  pages: [0, 1, 2, 3].map((index) => ({
    items: [
      item(`e${String(index * 2 + 1)}`, day(index * 2 + 1)),
      item(`e${String(index * 2 + 2)}`, day(index * 2 + 2)),
    ],
    nextCursor: index < 3 ? `c${String(index + 1)}` : null,
    total: null,
  })),
  pageParams: ['', 'c1', 'c2', 'c3'],
})

const page = (items: TimelineItem[], nextCursor: string | null) =>
  json({ items, nextCursor, total: null })

const firstPageUrl = 'GET /api/v1/entries?limit=30'
const listKey = timelineQuery().queryKey

interface Mounted {
  client: QueryClient
  calls: { key: string }[]
  invalidate: MockInstance<QueryClient['invalidateQueries']>
  unmountList: () => void
}

/** Live updates plus a mounted timeline list holding four cached pages.  leaves the data without an observer. */
function setup(routes: Record<string, () => Response | Promise<Response>>): Mounted {
  const client = createQueryClient()
  client.setQueryData(listKey, fourPages())
  const calls = stubApi(routes)
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  renderHook(
    () => {
      useLiveUpdates()
    },
    { wrapper },
  )
  const list = renderHook(() => useInfiniteQuery(timelineQuery()), { wrapper })
  return { client, calls, invalidate, unmountList: list.unmount }
}

const source = () => FakeEventSource.instances.filter((candidate) => !candidate.closed).at(-1)
const updated = (entryId: string) => {
  act(() => source()?.emit('recording.updated', { entryId, recordingId: 'r1', status: 'done' }))
}
const timelineCalls = (calls: { key: string }[]) =>
  calls.map((call) => call.key).filter((key) => key.startsWith('GET /api/v1/entries?'))

describe('023-performance: live events and the lists', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('AC-15: the first open refetches no list, only the entry queries that are on screen', async () => {
    const { calls, invalidate } = setup({})
    act(() => source()?.emit('open', {}))
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(calls).toHaveLength(0)
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['entries'] })
  })

  it('AC-15: an entry on page 4 refetches page 4 only, with its own cursor, and that entry’s queries', async () => {
    const { calls, invalidate, client } = setup({
      'GET /api/v1/entries?limit=30&before=c3': () =>
        page([{ ...item('e7', day(7)), excerpt: 'changed' }, item('e8', day(8))], null),
    })
    act(() => source()?.emit('open', {}))
    updated('e7')
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toEqual(['GET /api/v1/entries?limit=30&before=c3'])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['entries', 'e7'] })
    const data = client.getQueryData<TimelineData>(listKey)
    expect(data?.pages).toHaveLength(4)
    expect(data?.pages[3]?.items[0]?.excerpt).toBe('changed')
    expect(data?.pages[0]).toEqual(fourPages().pages[0])
    expect(data?.pageParams).toEqual(['', 'c1', 'c2', 'c3'])
  })

  it('AC-15: an entry that is not loaded refetches page 1 only', async () => {
    const { calls, client } = setup({
      [firstPageUrl]: () => page([item('e1', day(1)), item('e2', day(2))], 'c1'),
    })
    act(() => source()?.emit('open', {}))
    updated('somewhere-else')
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toEqual([firstPageUrl])
    expect(client.getQueryData<TimelineData>(listKey)?.pages).toHaveLength(4)
  })

  it('AC-15: a reconnect does one head refresh per mounted list and refetches the other queries', async () => {
    const { calls, client, invalidate } = setup({
      [firstPageUrl]: () => page([item('e1', day(1)), item('e2', day(2))], 'c1'),
    })
    client.setQueryData(entryQuery('e1').queryKey, entryBody)
    act(() => source()?.emit('open', {}))
    act(() => source()?.emit('error', {}))
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    act(() => source()?.emit('open', {}))
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toEqual([firstPageUrl])
    const sweep = invalidate.mock.calls
      .map(([filters]) => filters as { predicate?: (query: { queryKey: unknown[] }) => boolean })
      .find((filters) => filters.predicate)
    expect(sweep?.predicate?.({ queryKey: ['entries', 'e1'] })).toBe(true)
    expect(sweep?.predicate?.({ queryKey: ['journals'] })).toBe(true)
    expect(sweep?.predicate?.({ queryKey: listKey })).toBe(false)
  })

  it('AC-15: a list that is not mounted refetches nothing, and takes a head refresh on its next mount', async () => {
    const { calls, unmountList } = setup({})
    unmountList()
    act(() => source()?.emit('open', {}))
    updated('e7')
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toEqual([])
    expect(takeHeadStale(listKey)).toBe(true)
  })

  it('AC-15: a failing refresh does not break the stream', async () => {
    const { calls } = setup({
      [firstPageUrl]: () => Promise.reject(new Error('offline')),
    })
    act(() => source()?.emit('open', {}))
    updated('missing')
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toEqual([firstPageUrl])
    updated('missing')
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(timelineCalls(calls)).toHaveLength(2)
  })

  it('AC-15: headRefresh merges what the server sent into the cached list', async () => {
    const client = createQueryClient()
    client.setQueryData(listKey, fourPages())
    stubApi({ [firstPageUrl]: () => page([item('new', '2026-12-01'), item('e1', day(1))], 'c1') })
    await headRefresh(client, listKey)
    const ids = client
      .getQueryData<TimelineData>(listKey)
      ?.pages.flatMap((entry) => entry.items.map((candidate) => candidate.id))
    expect(ids).toEqual(['new', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'])
  })
})
