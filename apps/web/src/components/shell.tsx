import { useTranslation } from 'react-i18next'
import { useEffect, useLayoutEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { warmUpRoutes } from '../routes/lazy.tsx'
import { markNavigation } from './loading.tsx'
import { useLiveUpdates } from '../use-live-updates.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { useJournals } from '../journals.ts'
import { Brand, Icon, type IconName } from './icon.tsx'
import { JournalPill } from './journal-pill.tsx'
import { TodayDate } from './today-date.tsx'

const items: {
  to: string
  icon: IconName
  label: 'nav.today' | 'nav.timeline' | 'nav.search' | 'nav.settings'
}[] = [
  { to: '/', icon: 'home', label: 'nav.today' },
  { to: '/timeline', icon: 'list', label: 'nav.timeline' },
  { to: '/search', icon: 'search', label: 'nav.search' },
  { to: '/settings', icon: 'gear', label: 'nav.settings' },
]

const focusedPaths = ['/write', '/record', '/upload']

function isCurrent(to: string, pathname: string) {
  if (to === '/timeline') return pathname === to || pathname.startsWith('/entries/')
  if (to === '/settings') return pathname.startsWith('/settings')
  return pathname === to
}

export function Shell() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  useLiveUpdates()
  useLayoutEffect(() => {
    markNavigation()
  }, [pathname])
  useEffect(() => {
    // the recorder and writer are one tap away on Ma: fetch them once nothing else is going on
    if (typeof requestIdleCallback !== 'function') {
      const timer = setTimeout(warmUpRoutes, 2_000)
      return () => {
        clearTimeout(timer)
      }
    }
    const handle = requestIdleCallback(warmUpRoutes)
    return () => {
      cancelIdleCallback(handle)
    }
  }, [])
  const { multiple } = useJournals()
  const wide = useMediaQuery('(min-width: 900px)')
  // on the phone only Ma has the brand row, the other pages start with their title
  const showBrand = pathname === '/'
  const headerExtra =
    !showBrand || (multiple && wide) ? null : multiple ? <JournalPill /> : <TodayDate />
  const focused = focusedPaths.includes(pathname) || pathname.startsWith('/entries/')
  const links = (className?: string) =>
    items.map(({ to, icon, label }) => (
      <Link
        key={to}
        to={to}
        {...(className ? { className } : {})}
        {...(isCurrent(to, pathname) ? { 'aria-current': 'page' as const } : {})}
      >
        <Icon name={icon} />
        {t(label)}
      </Link>
    ))
  return (
    <div className={focused ? 'app shell focused' : 'app shell'}>
      <nav className="side" aria-label={t('nav.main')}>
        <div className="brand">
          <Icon name="bird" />
          Nightjar
        </div>
        {links('nav')}
        <div className="grow" />
        {pathname === '/' || pathname === '/record' ? null : (
          <Link to="/record" className="newrec">
            <Icon name="mic" />
            {t('nav.newRecording')}
          </Link>
        )}
      </nav>
      <main className={showBrand || focused ? undefined : 'headless'}>
        <div className="col">
          {showBrand ? (
            <div className="page-head">
              <Brand />
              {headerExtra}
            </div>
          ) : null}
          <Outlet />
        </div>
      </main>
      {focused ? null : (
        <nav className="tabs" aria-label={t('nav.main')}>
          {links()}
        </nav>
      )}
    </div>
  )
}
