import { todayIn, type EntryFilters, type Language } from '@nightjar/shared'
import { useInfiniteQuery, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { isJournalGone, meQuery, prefetchEntry, timelineQuery } from '../api.ts'
import { dayHeading } from '../dates.ts'
import { activeKinds, type UrlFilters } from '../filters.ts'
import { useJournals, useRefreshMeWhenJournalGone } from '../journals.ts'
import { freshMs, headRefresh, takeHeadStale } from '../timeline-cache.ts'
import { rememberScroll, takeScroll } from '../timeline-scroll.ts'
import { EntryCard } from './entry-card.tsx'
import { Icon } from './icon.tsx'
import { Skeleton } from './loading.tsx'
import { TimelineSkeleton } from './skeletons.tsx'
import { ErrorNotice } from './error-notice.tsx'

interface TimelineListProps {
  /** `card` on its own screen, `row` beside the reading pane. */
  variant: 'card' | 'row'
  currentId?: string | undefined
  restoreScroll?: boolean
  /** The filters of the page, as the API takes them and as the URL holds them. */
  filters?: { api: EntryFilters; url: UrlFilters; clear: () => void }
}

export function TimelineList({
  variant,
  currentId,
  restoreScroll = false,
  filters,
}: TimelineListProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const language = i18n.language as Language
  const today = todayIn(timeZone, new Date())
  const journals = useJournals()
  const filtered = filters ? activeKinds(filters.url) > 0 : false
  const options = timelineQuery({
    journal: journals.scope,
    ...(filters ? { filters: filters.api } : {}),
  })
  const timeline = useInfiniteQuery(options)
  const { hasNextPage, isFetchingNextPage, isPending, fetchNextPage } = timeline
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? []
  const end = useRef<HTMLDivElement>(null)
  const total = timeline.data?.pages[0]?.total
  const journalGone = isJournalGone(timeline.error)
  useRefreshMeWhenJournalGone(timeline.error)

  // shown again with data that is a while old, or that live events left behind: only the top is fetched
  const keyId = JSON.stringify(options.queryKey)
  useEffect(() => {
    const queryKey = JSON.parse(keyId) as QueryKey
    const state = queryClient.getQueryState(queryKey)
    if (!state?.dataUpdatedAt || state.isInvalidated || state.fetchStatus !== 'idle') return
    const behind = takeHeadStale(queryKey)
    if (behind || Date.now() - state.dataUpdatedAt > freshMs) {
      void headRefresh(queryClient, queryKey).catch(() => undefined)
    }
  }, [queryClient, keyId])

  const open = useCallback(
    (id: string) => {
      if (variant === 'card') rememberScroll()
      prefetchEntry(queryClient, id)
    },
    [queryClient, variant],
  )

  useLayoutEffect(() => {
    if (!restoreScroll || isPending) return
    const position = takeScroll()
    if (position > 0) window.scrollTo(0, position)
  }, [restoreScroll, isPending])

  useEffect(() => {
    const element = end.current
    if (!element || !hasNextPage || isFetchingNextPage) return undefined
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) void fetchNextPage()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [hasNextPage, isFetchingNextPage, items.length, fetchNextPage])

  if (timeline.isError && !journalGone) return <ErrorNotice />

  const countLine =
    filtered && typeof total === 'number' && items.length > 0 ? (
      <p className="count" role="status">
        {t('filters.count', { count: total })}
      </p>
    ) : null
  const showJournal = journals.multiple && journals.scope === undefined

  return (
    <section className={variant === 'row' ? 'list' : 'timeline'} aria-label={t('timeline.title')}>
      {countLine}
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {item.entryDate !== items[index - 1]?.entryDate ? (
            <h2 className="day">{dayHeading(item.entryDate, today, language, t)}</h2>
          ) : null}
          <EntryCard
            item={item}
            variant={variant}
            timeZone={timeZone}
            language={language}
            journal={showJournal ? journals.byId(item.journalId) : undefined}
            current={item.id === currentId}
            onOpen={open}
          />
        </Fragment>
      ))}
      {!isPending && !journalGone && items.length === 0 ? (
        filtered && filters ? (
          <EmptyResults filters={filters} />
        ) : (
          <div className="empty">
            <Icon name="list" />
            <p>{t('timeline.empty')}</p>
          </div>
        )
      ) : null}
      <Skeleton when={isPending || journalGone}>
        <TimelineSkeleton variant={variant} />
      </Skeleton>
      {isFetchingNextPage ? (
        <>
          <div className="sk" aria-hidden="true" />
          <div className="sk short" aria-hidden="true" />
        </>
      ) : null}
      <p className="hint" role="status">
        {isFetchingNextPage ? t('timeline.loadingMore') : ''}
      </p>
      {hasNextPage ? <div ref={end} aria-hidden="true" /> : null}
    </section>
  )
}

function EmptyResults({ filters }: { filters: { url: UrlFilters; clear: () => void } }) {
  const { t } = useTranslation()
  const onlyOne = activeKinds(filters.url) === 1
  const onlyFavourites = onlyOne && filters.url.favourite === true
  const onlyPhotos = onlyOne && filters.url.photo === true
  const key = onlyFavourites
    ? 'filters.noFavourites'
    : onlyPhotos
      ? 'filters.noPhotos'
      : 'filters.empty'
  return (
    <div className="empty" role="status">
      <Icon name={onlyFavourites ? 'star' : onlyPhotos ? 'photo' : 'filter'} />
      <h2>{t(`${key}.title`)}</h2>
      <p>{t(`${key}.text`)}</p>
      <button type="button" className="btn sm line" onClick={filters.clear}>
        {t('filters.clear')}
      </button>
    </div>
  )
}
