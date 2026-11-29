import { useTranslation } from 'react-i18next'
import { NavigationType, useLocation, useNavigationType } from 'react-router'
import { ActiveFilters, FilterTools } from '../components/filter-bar.tsx'
import { TimelineList } from '../components/timeline-list.tsx'
import { useFilters } from '../filters.ts'

export function TimelinePage() {
  const { t } = useTranslation()
  const navigationType = useNavigationType()
  const state = useLocation().state as { restoreScroll?: boolean } | null
  const filters = useFilters()
  return (
    <>
      <h1 className="title">{t('timeline.title')}</h1>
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
