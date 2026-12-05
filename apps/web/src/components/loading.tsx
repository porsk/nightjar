import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** How long data may take before a screen shows a placeholder. Faster answers never flash one. */
export const loadingDelayMs = 200

/** True once `active` has been true for `delayMs` without a break. */
export function useDelayed(active: boolean, delayMs = loadingDelayMs) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(() => {
      setLate(true)
    }, delayMs)
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [active, delayMs])
  return active && late
}

/** One placeholder bar. Screen readers skip it. */
export function Bar({
  width,
  height,
  className = '',
}: {
  width?: string | number
  height?: string | number
  className?: string
}) {
  const style: CSSProperties = { width, height }
  return <div className={`skb ${className}`.trim()} style={style} aria-hidden="true" />
}

/** Several lines of text; the last one is shorter. */
export function TextLines({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <Bar key={index} className="skline" width={index === count - 1 ? '62%' : '100%'} />
      ))}
    </>
  )
}

/**
 * The busy region of a loading screen: marked busy, with one hidden "Loading…" for screen readers.
 * Only shown when the data is still missing after the delay.
 */
export function Skeleton({
  when,
  children,
  className,
  quiet = false,
}: {
  when: boolean
  children: ReactNode
  className?: string
  /** Leave out the hidden "Loading…" because the screen already has a status of its own. */
  quiet?: boolean
}) {
  const { t } = useTranslation()
  const late = useDelayed(when)
  if (!late) return null
  return (
    <div className={className ? `skel ${className}` : 'skel'} aria-busy="true">
      {quiet ? null : (
        <span className="visually-hidden" role="status">
          {t('common.loading')}
        </span>
      )}
      {children}
    </div>
  )
}

/** The fallback of a route whose code is still being fetched. */
export function RouteLoading() {
  const { t } = useTranslation()
  return (
    <>
      <h1 className="visually-hidden">{t('common.loading')}</h1>
      <Skeleton when>
        <TextLines count={4} />
      </Skeleton>
    </>
  )
}
