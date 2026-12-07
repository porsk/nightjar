import type { Language } from '@nightjar/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { dayEntriesQuery, isJournalGone, meQuery, prefetchEntry } from '../api.ts'
import { EntryCard } from '../components/entry-card.tsx'
import { Icon } from '../components/icon.tsx'
import { JournalPill } from '../components/journal-pill.tsx'
import { Skeleton } from '../components/loading.tsx'
import { CardsSkeleton } from '../components/skeletons.tsx'
import { TodayDate } from '../components/today-date.tsx'
import { Lookbacks } from '../components/lookbacks.tsx'
import { weekdayName } from '../dates.ts'
import { greetingPeriod, hourIn } from '../format.ts'
import { useJournals, useRefreshMeWhenJournalGone } from '../journals.ts'
import { useToday } from '../today.ts'
import { useMediaQuery } from '../use-media-query.ts'

export function HomePage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const me = useQuery(meQuery).data
  const timeZone = me?.timeZone ?? 'UTC'
  const now = new Date()
  const today = useToday()
  const journals = useJournals()
  const wide = useMediaQuery('(min-width: 900px)')
  const entriesToday = useQuery(dayEntriesQuery(today, journals.scope))
  useRefreshMeWhenJournalGone(entriesToday.error)
  const queryClient = useQueryClient()
  const open = useCallback(
    (id: string) => {
      prefetchEntry(queryClient, id)
    },
    [queryClient],
  )
  const items = entriesToday.data?.items ?? []

  return (
    <div className="home">
      <section className="hero">
        <TodayDate full />
        {journals.multiple && wide ? (
          <div className="hero-pill">
            <JournalPill />
          </div>
        ) : null}
        {journals.multiple && !wide ? (
          <p className="eyebrow">{weekdayName(today, i18n.language)}</p>
        ) : null}
        <h1 className="greet">
          {t(`home.greeting.${greetingPeriod(hourIn(now, timeZone))}`, { name: me?.name ?? '' })}
        </h1>
        <div className="rec-wrap">
          <Link to="/record" className="rec" aria-label={t('home.record')}>
            <Icon name="mic" />
          </Link>
          <div className="rec-label">{t('home.record')}</div>
        </div>
        <div className="two">
          <button
            type="button"
            className="write"
            onClick={() => {
              void navigate('/write')
            }}
          >
            <Icon name="pen" />
            {t('home.write')}
          </button>
          <Link to="/upload" className="btn text upl">
            <Icon name="upload" />
            {t('home.upload')}
          </Link>
        </div>
      </section>
      <section className="today" aria-label={t('home.todayEntries')}>
        <Lookbacks today={today} />
        <h2 className="sec">{t('home.todayEntries')}</h2>
        <Skeleton when={entriesToday.isPending || isJournalGone(entriesToday.error)}>
          <CardsSkeleton count={wide ? 3 : 2} />
        </Skeleton>
        {items.map((item) => (
          <EntryCard
            key={item.id}
            item={item}
            variant="card"
            timeZone={timeZone}
            language={i18n.language as Language}
            journal={
              journals.multiple && journals.scope === undefined
                ? journals.byId(item.journalId)
                : undefined
            }
            onOpen={open}
          />
        ))}
        {entriesToday.isSuccess && items.length === 0 ? (
          <p className="hint">{t('home.todayEmpty')}</p>
        ) : null}
      </section>
    </div>
  )
}
