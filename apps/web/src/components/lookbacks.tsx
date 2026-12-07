import type { Language } from '@nightjar/shared'
import type { Journal } from '@nightjar/shared/journals'
import type { Lookback } from '@nightjar/shared/lookbacks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { isJournalGone, lookbacksQuery, meQuery, prefetchEntry } from '../api.ts'
import { lookbackDate } from '../dates.ts'
import { formatDuration, formatTime } from '../format.ts'
import { useJournals, useRefreshMeWhenJournalGone } from '../journals.ts'
import { CardJournal, CardPhotos } from './card-marks.tsx'
import { Icon } from './icon.tsx'
import { Bar, Skeleton } from './loading.tsx'
import { MoodFace } from './mood-face.tsx'

const distanceKey = ({ unit, count }: Pick<Lookback, 'unit' | 'count'>) =>
  unit === 'month'
    ? 'lookbacks.monthAgo'
    : count === 1
      ? 'lookbacks.yearAgo'
      : count === 2
        ? 'lookbacks.twoYearsAgo'
        : 'lookbacks.yearsAgo'

interface LookbackCardProps {
  lookback: Lookback
  timeZone: string
  /** The journal line of the card. Left out while it is hidden. */
  journal?: Journal | undefined
}

function LookbackCard({ lookback, timeZone, journal }: LookbackCardProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const language = i18n.language as Language
  const { entry, date, more } = lookback
  const time = formatTime(new Date(entry.createdAt), language, timeZone)
  const length = entry.hasRecordings ? ` · ${formatDuration(entry.totalDurationMs)}` : ''
  return (
    <article className="lb">
      <Link
        to={`/entries/${entry.id}`}
        className="lbl"
        onClick={() => {
          prefetchEntry(queryClient, entry.id)
        }}
      >
        <span className="when">
          <Icon name="history" />
          {t(distanceKey(lookback), { count: lookback.count })}
          <small>{`· ${lookbackDate(date, language)}`}</small>
        </span>
        <span className="lbx">
          <span className={entry.excerpt ? 'ex' : 'ex none'}>
            {entry.excerpt ??
              (entry.photoCount > 0 && !entry.hasRecordings
                ? t('entry.photosNoText', { count: entry.photoCount })
                : t('entry.noText'))}
          </span>
          <CardPhotos count={entry.photoCount} firstPhotoId={entry.firstPhotoId} />
        </span>
        <span className="meta">
          <Icon name={entry.hasRecordings ? 'mic' : 'pen'} />
          <span className="visually-hidden">
            {t(entry.hasRecordings ? 'a11y.icon.voice' : 'a11y.icon.text')}
          </span>
          <span>{`${time}${length}`}</span>
          {entry.mood ? (
            <>
              <span className="sep" aria-hidden="true">
                ·
              </span>
              <span className="mm">
                <MoodFace value={entry.mood} look="tint" />
                <span className="visually-hidden">{t('mood.prefix')} </span>
                {t(`mood.values.${String(entry.mood)}`)}
              </span>
            </>
          ) : null}
          {journal ? <CardJournal journal={journal} /> : null}
        </span>
      </Link>
      {more > 0 ? (
        <Link to={`/timeline?from=${date}&to=${date}`} className="btn text lbmore">
          {t('lookbacks.more', { count: more })}
        </Link>
      ) : null}
    </article>
  )
}

function PlaceholderCards() {
  return (
    <div className="lbrow">
      {[0, 1].map((index) => (
        <div key={index} className="lb" aria-hidden="true">
          <Bar width="50%" height={11} />
          <Bar width="96%" height={13} />
          <Bar width="84%" height={13} />
          <Bar width="38%" height={10} />
        </div>
      ))}
    </div>
  )
}

/** "On this day" on Ma: the first entry of the same day a month ago and 1, 2, 3… years ago. */
export function Lookbacks({ today }: { today: string }) {
  const { t } = useTranslation()
  const journals = useJournals()
  const me = useQuery(meQuery).data
  const enabled = me?.lookbacks ?? false
  const result = useQuery(lookbacksQuery(today, journals.scope, enabled))
  useRefreshMeWhenJournalGone(result.error)
  if (!enabled) return null
  const waiting = result.isPending || isJournalGone(result.error)
  if (waiting) {
    return (
      <Skeleton when className="lbs">
        <h2 className="sec">{t('lookbacks.title')}</h2>
        <PlaceholderCards />
      </Skeleton>
    )
  }
  if (result.isError) {
    return (
      <p className="lberr" role="status">
        <Icon name="alert" />
        <span>{t('lookbacks.error')}</span>
        <button
          type="button"
          className="btn text"
          onClick={() => {
            void result.refetch()
          }}
        >
          <Icon name="retry" />
          {t('lookbacks.retry')}
        </button>
      </p>
    )
  }
  const { lookbacks } = result.data
  if (lookbacks.length === 0) return null
  return (
    <section className="lbs" aria-labelledby="lookbacks-title">
      <h2 className="sec" id="lookbacks-title">
        {t('lookbacks.title')}
      </h2>
      <div className={lookbacks.length === 1 ? 'lbrow one' : 'lbrow'}>
        {lookbacks.map((lookback) => (
          <LookbackCard
            key={lookback.date}
            lookback={lookback}
            timeZone={me?.timeZone ?? 'UTC'}
            journal={
              journals.multiple && journals.scope === undefined
                ? journals.byId(lookback.entry.journalId)
                : undefined
            }
          />
        ))}
      </div>
    </section>
  )
}
