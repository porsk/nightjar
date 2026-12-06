import type { TimelineItem, TimelinePage } from '@nightjar/shared'
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import { fetchTimelinePage, type ListScope } from './api.ts'

export type TimelineData = InfiniteData<TimelinePage, string>

/** How long a list's data counts as fresh when the screen opens again. */
export const freshMs = 60_000

/** Negative when `a` is listed before `b`: entry date newest first, then created newest first, then id. */
export const compareItems = (a: TimelineItem, b: TimelineItem) => {
  if (a.entryDate !== b.entryDate) return a.entryDate > b.entryDate ? -1 : 1
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Puts a fresh first page on top of what is cached. Cached entries the fresh page reaches are dropped (they are
 * in it, or were deleted or moved); the ones after it stay in their pages, so scrolling on works as before.
 */
export function mergeHead(old: TimelineData | undefined, fresh: TimelinePage): TimelineData {
  const first = old?.pages[0]
  const lastFresh = fresh.items.at(-1)
  if (!old || !first || !lastFresh || fresh.nextCursor === null) {
    return { pages: [fresh], pageParams: [''] }
  }
  const freshIds = new Set(fresh.items.map((item) => item.id))
  const keep = (item: TimelineItem) => compareItems(lastFresh, item) < 0 && !freshIds.has(item.id)
  const pages: TimelinePage[] = []
  const pageParams: string[] = []
  old.pages.forEach((page, index) => {
    const items = page.items.filter(keep)
    const isLast = index === old.pages.length - 1
    if (index > 0 && items.length === 0 && !isLast) return
    pages.push(
      index === 0
        ? { ...page, items: [...fresh.items, ...items], total: fresh.total }
        : { ...page, items },
    )
    pageParams.push(old.pageParams[index] ?? '')
  })
  return { pages, pageParams }
}

/** The scope a list was built for, read back from its query key. */
const scopeOf = (queryKey: QueryKey): ListScope => {
  const [, , journal, filters] = queryKey as [string, string, string | null, ListScope['filters']]
  return { journal: journal ?? undefined, filters }
}

export const isTimelinePages = (queryKey: QueryKey) =>
  queryKey[0] === 'timeline' && queryKey[1] === 'pages'

const needsHeadRefresh = new Set<string>()

/** Forgets which lists wait for a head refresh. */
export const clearHeadStale = () => {
  needsHeadRefresh.clear()
}

/** The entries of every loaded page in order, each once: a refetched page may repeat an entry its neighbour has. */
export function flattenPages(data: { pages: TimelinePage[] } | undefined): TimelineItem[] {
  const seen = new Set<string>()
  const items: TimelineItem[] = []
  for (const page of data?.pages ?? []) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      items.push(item)
    }
  }
  return items
}

const keyOf = (queryKey: QueryKey) => JSON.stringify(queryKey)

/** The list will take a head refresh the next time it is shown. */
export const markHeadStale = (queryKey: QueryKey) => {
  needsHeadRefresh.add(keyOf(queryKey))
}

export const takeHeadStale = (queryKey: QueryKey) => needsHeadRefresh.delete(keyOf(queryKey))

/** Fetches the first page of a list and merges it on top of the cached pages. */
export async function headRefresh(client: QueryClient, queryKey: QueryKey) {
  needsHeadRefresh.delete(keyOf(queryKey))
  const fresh = await fetchTimelinePage(scopeOf(queryKey), '')
  client.setQueryData<TimelineData>(queryKey, (old) => mergeHead(old, fresh))
}

/** The index of the loaded page that holds the entry, or -1. */
export const pageHolding = (data: TimelineData | undefined, entryId: string) =>
  data?.pages.findIndex((page) => page.items.some((item) => item.id === entryId)) ?? -1

/** Fetches again the one page that holds the entry, with that page's own cursor. */
export async function refreshPage(client: QueryClient, queryKey: QueryKey, index: number) {
  const data = client.getQueryData<TimelineData>(queryKey)
  const param = data?.pageParams[index]
  if (param === undefined) return
  const fresh = await fetchTimelinePage(scopeOf(queryKey), param)
  client.setQueryData<TimelineData>(queryKey, (old) =>
    old && old.pages[index]
      ? { ...old, pages: old.pages.map((page, at) => (at === index ? fresh : page)) }
      : old,
  )
}

/** After a live event for one entry: its page is fetched again, or the top of the list when it is not loaded. */
export async function refreshAfterEntryChange(
  client: QueryClient,
  queryKey: QueryKey,
  entryId: string,
) {
  const index = pageHolding(client.getQueryData<TimelineData>(queryKey), entryId)
  await (index === -1 ? headRefresh(client, queryKey) : refreshPage(client, queryKey, index))
}
