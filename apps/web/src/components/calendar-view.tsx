import { todayIn, type Language } from '@nightjar/shared'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { calendarMonthQuery, dayEntriesQuery, isJournalGone, meQuery } from '../api.ts'
import { defaultDay, readCalendarUrl } from '../calendar.ts'
import { useJournals, useRefreshMeWhenJournalGone } from '../journals.ts'
import { DayPanel } from './day-panel.tsx'
import { Icon } from './icon.tsx'
import { JournalPill } from './journal-pill.tsx'
import { Bar, useDelayed, loadingDelayMs } from './loading.tsx'
import { MonthGrid } from './month-grid.tsx'
import { MonthStats } from './month-stats.tsx'
import { CardsSkeleton } from './skeletons.tsx'

function CalendarError({ retry }: { retry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="alert" role="alert">
      <Icon name="alert" />
      <div className="ab">
        <span>{t('calendar.error.text')}</span>
        <button type="button" className="btn sm line" onClick={retry}>
          <Icon name="retry" />
          {t('calendar.error.retry')}
        </button>
      </div>
    </div>
  )
}

function StatsSkeleton() {
  return (
    <div className="stats skel" aria-busy="true">
      <Bar className="skday" />
      <div className="cmtiles">
        {[
          [50, 80],
          [40, 90],
          [60, 70],
        ].map(([number, label]) => (
          <div key={number} className="cmtile">
            <Bar width={number} height={22} />
            <Bar width={label} height={10} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Idővonal as a month: marks per day, the picked day's entries and the numbers of the month. */
export function CalendarView() {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const [params, setParams] = useSearchParams()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const today = todayIn(timeZone, new Date())
  const journals = useJournals()
  const { month, day: pickedDay } = readCalendarUrl(params, today)

  const monthData = useQuery(calendarMonthQuery(month, journals.scope))
  const journalGone = isJournalGone(monthData.error)
  useRefreshMeWhenJournalGone(monthData.error)
  const pending = monthData.isPending || journalGone
  const late = useDelayed(pending, loadingDelayMs, true)
  const data = monthData.data

  const day = pickedDay ?? defaultDay(month, today, data?.days)
  const dayEntries = useQuery({
    ...dayEntriesQuery(day ?? '', journals.scope),
    enabled: day !== undefined && data?.hasEntries !== false,
    staleTime: 0,
  })

  const go = (next: { month?: string; day?: string }) => {
    setParams(
      () => {
        const url = new URLSearchParams({ view: 'calendar' })
        if (next.month) url.set('month', next.month)
        if (next.day) url.set('day', next.day)
        return url
      },
      { replace: true },
    )
  }
  const showMonth = (next: string) => {
    go(next === today.slice(0, 7) ? {} : { month: next })
  }
  const marks = data ? new Map(data.days.map((entry) => [entry.date, entry])) : undefined

  return (
    <>
      {journals.multiple ? (
        <div className="tools">
          <JournalPill />
        </div>
      ) : null}
      {monthData.isError && !data && !journalGone ? (
        <CalendarError
          retry={() => {
            void monthData.refetch()
          }}
        />
      ) : (
        <div className="calwrap">
          {late ? (
            <span className="visually-hidden" role="status">
              {t('common.loading')}
            </span>
          ) : null}
          <MonthGrid
            month={month}
            today={today}
            language={language}
            days={marks}
            loading={late}
            picked={day}
            hasMarks={(data?.entries ?? 0) > 0}
            journal={journals.scope}
            onPick={(next) => {
              go({ month, day: next })
            }}
            onMonth={showMonth}
            onToday={() => {
              go({})
            }}
          />
          {late ? (
            <section className="dayp skel" aria-busy="true">
              <Bar className="skday" />
              <CardsSkeleton count={2} />
            </section>
          ) : data?.hasEntries === false ? (
            <section className="dayp">
              <div className="empty" role="status">
                <Icon name="cal" />
                <h2>{t('calendar.empty.title')}</h2>
                <p>{t('calendar.empty.text')}</p>
              </div>
            </section>
          ) : data && day ? (
            <DayPanel
              day={day}
              today={today}
              language={language}
              timeZone={timeZone}
              entries={dayEntries}
            />
          ) : null}
          {late ? <StatsSkeleton /> : null}
          {data && data.entries > 0 ? (
            <MonthStats data={data} month={month} language={language} />
          ) : null}
        </div>
      )}
    </>
  )
}
