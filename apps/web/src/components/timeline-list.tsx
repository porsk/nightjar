import { todayIn, type EntryFilters } from '@nightjar/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { meQuery, timelineQuery } from '../api.ts'
import { dayHeading } from '../dates.ts'
import { activeKinds, type UrlFilters } from '../filters.ts'
import { useJournals } from '../journals.ts'
import { rememberScroll, takeScroll } from '../timeline-scroll.ts'
import { EntryCard } from './entry-card.tsx'
import { Icon } from './icon.tsx'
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
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const today = todayIn(timeZone, new Date())
  const journals = useJournals()
  const filtered = filters ? activeKinds(filters.url) > 0 : false
  const timeline = useInfiniteQuery({
    ...timelineQuery({ journal: journals.scope, ...(filters ? { filters: filters.api } : {}) }),
    enabled: journals.ready,
  })
  const { hasNextPage, isFetchingNextPage, isPending, fetchNextPage } = timeline
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? []
  const end = useRef<HTMLDivElement>(null)
  const total = timeline.data?.pages[0]?.total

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

  if (timeline.isError) return <ErrorNotice />

  const countLine =
    filtered && typeof total === 'number' && items.length > 0 ? (
      <p className="count" role="status">
        {t('filters.count', { count: total })}
      </p>
    ) : null

  return (
    <section className={variant === 'row' ? 'list' : 'timeline'} aria-label={t('timeline.title')}>
      {countLine}
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {item.entryDate !== items[index - 1]?.entryDate ? (
            <h2 className="day">{dayHeading(item.entryDate, today, i18n.language, t)}</h2>
          ) : null}
          <EntryCard
            item={item}
            variant={variant}
            current={item.id === currentId}
            {...(variant === 'card' ? { onOpen: rememberScroll } : {})}
          />
        </Fragment>
      ))}
      {!isPending && items.length === 0 ? (
        filtered && filters ? (
          <EmptyResults filters={filters} />
        ) : (
          <div className="empty">
            <Icon name="list" />
            <p>{t('timeline.empty')}</p>
          </div>
        )
      ) : null}
      {isPending || isFetchingNextPage ? (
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
