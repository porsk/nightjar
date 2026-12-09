import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hoursLeft } from '../demo.ts'
import { RestartDialog } from './demo-restart.tsx'

const minuteMs = 60_000

/** How long until the guest is deleted, as "23 hours" text in the current language. */
export function useTimeLeftText(expiresAt: string, kind: 'banner' | 'account') {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, minuteMs)
    return () => {
      clearInterval(timer)
    }
  }, [])
  const hours = hoursLeft(expiresAt, now)
  return hours < 1 ? t(`demo.${kind}.leftSoon`) : t(`demo.${kind}.left`, { count: hours })
}

/** The thin strip on top of every signed-in page for a guest. */
export function DemoBanner({ expiresAt }: { expiresAt: string }) {
  const { t } = useTranslation()
  const left = useTimeLeftText(expiresAt, 'banner')
  const [restarting, setRestarting] = useState(false)
  return (
    <div className="demobar" role="region" aria-label={t('demo.banner.label')}>
      <span className="dm">{t('demo.banner.label')}</span>
      <span className="sep" aria-hidden="true">
        ·
      </span>
      <span>{left}</span>
      <span className="sep" aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        className="btn text"
        onClick={() => {
          setRestarting(true)
        }}
      >
        {t('demo.banner.restart')}
      </button>
      {restarting ? (
        <RestartDialog
          onClose={() => {
            setRestarting(false)
          }}
        />
      ) : null}
    </div>
  )
}
