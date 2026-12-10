import type { Language } from '@nightjar/shared'
import type { Journal } from '@nightjar/shared/journals'
import { searchDebounceMs, searchMinLength, type SearchResult } from '@nightjar/shared/search'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { meQuery, searchQuery } from '../api.ts'
import { CardJournal, CardPhotos, CardStar } from '../components/card-marks.tsx'
import { ActiveFilters, FilterTools } from '../components/filter-bar.tsx'
import { ErrorNotice } from '../components/error-notice.tsx'
import { Icon } from '../components/icon.tsx'
import { Skeleton, useDelayed } from '../components/loading.tsx'
import { CardsSkeleton } from '../components/skeletons.tsx'
import { Snippet } from '../components/snippet.tsx'
import { shortDate } from '../dates.ts'
import { activeKinds, useFilters } from '../filters.ts'
import { formatTime } from '../format.ts'
import { useJournals } from '../journals.ts'

function ResultCard({
  result,
  journal,
  query,
}: {
  result: SearchResult
  journal: Journal | undefined
  query: string
}) {
  const { t, i18n } = useTranslation()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const date = shortDate(result.entryDate, i18n.language)
  const time = formatTime(new Date(result.createdAt), i18n.language as Language, timeZone)
  return (
    <Link to={`/entries/${result.entryId}`} state={{ highlight: query }} className="card hit">
      <span className="meta">
        <Icon name={result.source === 'transcript' ? 'mic' : 'pen'} />
        <span className="visually-hidden">
          {t(result.source === 'transcript' ? 'a11y.icon.voice' : 'a11y.icon.text')}
        </span>
        <span>{`${date}, ${time}`}</span>
        {journal ? <CardJournal journal={journal} /> : null}
        <span className="src">{t(`search.source.${result.source}`)}</span>
        <CardStar isFavourite={result.isFavourite} />
      </span>
      <span className="ex">
        <Snippet html={result.snippet} />
      </span>
      <CardPhotos count={result.photoCount} firstPhotoId={result.firstPhotoId} />
    </Link>
  )
}

export function SearchPage() {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [terms, setTerms] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const trimmed = text.trim()
  const searchable = trimmed.length >= searchMinLength

  useEffect(() => {
    const timer = setTimeout(() => {
      setTerms(searchable ? trimmed : '')
    }, searchDebounceMs)
    return () => {
      clearTimeout(timer)
    }
  }, [trimmed, searchable])

  const filters = useFilters()
  const journals = useJournals()
  const narrowed = journals.scope !== undefined || activeKinds(filters.url) > 0
  const results = useQuery({
    ...searchQuery(terms, { journal: journals.scope, filters: filters.api }),
    enabled: terms !== '',
    // the old answer stays while new words load, so the list does not jump while typing
    placeholderData: keepPreviousData,
  })
  const showing = searchable && terms !== ''
  const refining = showing && results.isPlaceholderData
  const refiningLate = useDelayed(refining)
  const nothing = showing && results.data?.results.length === 0
  const unfiltered = useQuery({ ...searchQuery(terms), enabled: nothing && narrowed })
  const hiddenByFilters = unfiltered.data?.total ?? 0

  const clear = () => {
    setText('')
    setTerms('')
    input.current?.focus()
  }

  return (
    <>
      <h1 className="title">{t('search.title')}</h1>
      <div className="sbox">
        <div className="inp">
          <Icon name="search" />
          <input
            ref={input}
            type="search"
            aria-label={t('search.label')}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
            }}
          />
          {refiningLate ? (
            <span className="spin sm" role="img" aria-label={t('search.busy')} />
          ) : null}
          {text ? (
            <button type="button" className="x" aria-label={t('search.clear')} onClick={clear}>
              <Icon name="x" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="stools">
        <FilterTools filters={filters} terms={terms} />
      </div>
      <ActiveFilters filters={filters} />
      {showing && results.isError ? <ErrorNotice /> : null}
      <Skeleton when={showing && results.isPending} quiet>
        <p className="count busy" role="status">
          <span className="spin sm" aria-hidden="true" />
          {t('search.searching')}
        </p>
        <CardsSkeleton count={2} />
      </Skeleton>
      {showing && results.data ? (
        results.data.results.length > 0 ? (
          <div className={refiningLate ? 'stale' : undefined}>
            <p className="count" role="status">
              {t('search.count', { count: results.data.total })}
            </p>
            {results.data.results.map((result) => (
              <ResultCard
                key={result.entryId}
                result={result}
                query={terms}
                journal={
                  journals.multiple && journals.scope === undefined
                    ? journals.byId(result.journalId)
                    : undefined
                }
              />
            ))}
          </div>
        ) : narrowed && unfiltered.isPending ? null : narrowed && hiddenByFilters > 0 ? (
          <div className="empty" role="status">
            <Icon name="search" />
            <h2>{t('filters.search.emptyTitle')}</h2>
            <p>{t('filters.search.emptyText', { count: hiddenByFilters })}</p>
            <button
              type="button"
              className="btn sm line"
              onClick={() => {
                filters.clear()
                void journals.choose(null)
              }}
            >
              {t('filters.search.withoutFilters')}
            </button>
          </div>
        ) : (
          <div className="empty" role="status">
            <Icon name="search" />
            <h2>{t('search.empty.title')}</h2>
            <p>{t('search.empty.hint')}</p>
          </div>
        )
      ) : null}
    </>
  )
}
