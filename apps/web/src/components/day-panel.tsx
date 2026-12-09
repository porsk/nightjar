import type { Language } from '@nightjar/shared'
import type { UseQueryResult } from '@tanstack/react-query'
import { useQueryClient } from '@tanstack/react-query'
import type { TimelinePage } from '@nightjar/shared'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { prefetchEntry } from '../api.ts'
import { dayHeading } from '../dates.ts'
import { useJournals } from '../journals.ts'
import { EntryCard } from './entry-card.tsx'
import { ErrorNotice } from './error-notice.tsx'
import { useLimitGate } from './demo-limits.tsx'
import { Icon } from './icon.tsx'
import { Skeleton } from './loading.tsx'
import { CardsSkeleton } from './skeletons.tsx'

interface DayPanelProps {
  day: string
  today: string
  language: Language
  timeZone: string
  entries: UseQueryResult<TimelinePage>
}

/** The entries of the picked day as timeline cards, or the way to write for that day. */
export function DayPanel({ day, today, language, timeZone, entries }: DayPanelProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const journals = useJournals()
  const gate = useLimitGate()
  const showJournal = journals.multiple && journals.scope === undefined
  const open = useCallback(
    (id: string) => {
      prefetchEntry(queryClient, id)
    },
    [queryClient],
  )
  const items = entries.data?.items ?? []
  return (
    <section className="dayp" aria-labelledby="calendar-day">
      <div className="sech">
        <h2 className="sec" id="calendar-day">
          {dayHeading(day, today, language, t)}
        </h2>
        {items.length > 0 ? (
          <span className="hint">{t('calendar.entries', { count: items.length })}</span>
        ) : null}
      </div>
      <Skeleton when={entries.isPending}>
        <CardsSkeleton count={2} />
      </Skeleton>
      {entries.isError ? <ErrorNotice /> : null}
      {items.map((item) => (
        <EntryCard
          key={item.id}
          item={item}
          variant="card"
          timeZone={timeZone}
          language={language}
          journal={showJournal ? journals.byId(item.journalId) : undefined}
          onOpen={open}
        />
      ))}
      {entries.isSuccess && items.length === 0 ? (
        <div className="empty" role="status">
          <Icon name="cal" />
          <h3>{t('calendar.day.empty.title')}</h3>
          <p>{t('calendar.day.empty.text')}</p>
          <button
            type="button"
            className="btn sm line"
            onClick={gate.guard('entries', () => {
              void navigate(`/write?date=${day}`)
            })}
          >
            <Icon name="pen" />
            {t('calendar.day.empty.write')}
          </button>
          {gate.notice}
        </div>
      ) : null}
    </section>
  )
}
