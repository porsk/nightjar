import { useTranslation } from 'react-i18next'
import { NavigationType, useLocation, useNavigationType, useSearchParams } from 'react-router'
import { CalendarView } from '../components/calendar-view.tsx'
import { ActiveFilters, FilterTools } from '../components/filter-bar.tsx'
import { TimelineList } from '../components/timeline-list.tsx'
import { ViewSwitch } from '../components/view-switch.tsx'
import { useFilters } from '../filters.ts'

function ListView() {
  const navigationType = useNavigationType()
  const state = useLocation().state as { restoreScroll?: boolean } | null
  const filters = useFilters()
  return (
    <>
      <FilterTools filters={filters} />
      <ActiveFilters filters={filters} />
      <TimelineList
        variant="card"
        filters={filters}
        restoreScroll={navigationType === NavigationType.Pop || state?.restoreScroll === true}
      />
    </>
  )
}

export function TimelinePage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const calendar = params.get('view') === 'calendar'
  return (
    <>
      <div className="thead">
        <h1 className="title">{t('timeline.title')}</h1>
        <ViewSwitch view={calendar ? 'calendar' : 'list'} />
      </div>
      {calendar ? <CalendarView /> : <ListView />}
    </>
  )
}
