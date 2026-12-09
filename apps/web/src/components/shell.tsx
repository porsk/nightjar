import { compareVersions, appVersion } from '@nightjar/shared/version'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { lazy, Suspense, useEffect, useLayoutEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { warmUpRoutes } from '../routes/lazy.tsx'
import { markNavigation } from './loading.tsx'
import { meQuery } from '../api.ts'
import { useUpdateReady } from '../app-update.ts'
import { useLiveUpdates } from '../use-live-updates.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { useJournals } from '../journals.ts'
import { Brand, Icon, type IconName } from './icon.tsx'
import { DemoBanner } from './demo-banner.tsx'
import { useLimitGate } from './demo-limits.tsx'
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

const WhatsNewSheet = lazy(() => import('./whats-new-sheet.tsx'))

const isCapturing = (pathname: string) =>
  focusedPaths.includes(pathname) || /^\/entries\/[^/]+\/edit$/.test(pathname)

/** The sheet waits while the user records or writes, and its code loads only for a user who is behind. */
function WhatsNewGate() {
  const me = useQuery(meQuery).data
  const { pathname } = useLocation()
  if (!me?.introSeen || isCapturing(pathname)) return null
  if (compareVersions(me.lastSeenVersion, appVersion) >= 0) return null
  return (
    <Suspense fallback={null}>
      <WhatsNewSheet me={me} />
    </Suspense>
  )
}

/** Offers the reload for a newer app. It never reloads by itself, and it stays out of the recorder. */
function UpdateBar({ wide }: { wide: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="upbar">
      <span>
        <Icon name="spark" />
        <span>
          {t('update.available')}
          {wide ? <small>{t('update.hint')}</small> : null}
        </span>
      </span>
      <button
        type="button"
        className="btn sm"
        onClick={() => {
          location.reload()
        }}
      >
        <Icon name="retry" />
        {t('update.reload')}
      </button>
    </div>
  )
}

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
  const guestExpiresAt = useQuery(meQuery).data?.guestExpiresAt ?? null
  const gate = useLimitGate()
  const wide = useMediaQuery('(min-width: 900px)')
  const updateReady = useUpdateReady()
  // on the phone only Ma has the brand row, the other pages start with their title
  const showBrand = pathname === '/'
  const headerExtra =
    !showBrand || (multiple && wide) ? null : multiple ? <JournalPill /> : <TodayDate />
  const showUpdateBar = updateReady && pathname !== '/record'
  const showBanner = guestExpiresAt !== null && pathname !== '/record'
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
    <div
      className={[
        'app shell',
        focused ? 'focused' : '',
        showUpdateBar ? 'has-upbar' : '',
        showBanner ? 'has-demobar' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {showBanner && guestExpiresAt ? <DemoBanner expiresAt={guestExpiresAt} /> : null}
      <nav className="side" aria-label={t('nav.main')}>
        <div className="brand">
          <Icon name="bird" />
          Nightjar
        </div>
        {links('nav')}
        <div className="grow" />
        {pathname === '/' || pathname === '/record' ? null : (
          <Link to="/record" className="newrec" onClick={gate.guard(['entries', 'recordings'])}>
            <Icon name="mic" />
            {t('nav.newRecording')}
          </Link>
        )}
        {gate.notice}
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
      <div className="upstatus" role="status">
        {showUpdateBar ? <UpdateBar wide={wide} /> : null}
      </div>
      <WhatsNewGate />
      {focused ? null : (
        <nav className="tabs" aria-label={t('nav.main')}>
          {links()}
        </nav>
      )}
    </div>
  )
}
