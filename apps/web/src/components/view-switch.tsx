import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Icon } from './icon.tsx'

/** The "List / Calendar" switch under the Timeline title. */
export function ViewSwitch({ view }: { view: 'list' | 'calendar' }) {
  const { t } = useTranslation()
  return (
    <nav className="vseg" aria-label={t('timeline.view.label')}>
      <Link to="/timeline" {...(view === 'list' ? { 'aria-current': 'page' as const } : {})}>
        <Icon name="list" />
        {t('timeline.view.list')}
      </Link>
      <Link
        to="/timeline?view=calendar"
        {...(view === 'calendar' ? { 'aria-current': 'page' as const } : {})}
      >
        <Icon name="cal" />
        {t('timeline.view.calendar')}
      </Link>
    </nav>
  )
}
