import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** How long data may take before a screen shows a placeholder. Faster answers never flash one. */
export const loadingDelayMs = 200

let navigatedAt = Number.NEGATIVE_INFINITY

/** Called when the user moves to another screen, so waiting for its code counts towards its 200 ms. */
export const markNavigation = () => {
  navigatedAt = performance.now()
}

/** How long a screen that mounts now still waits: the code of a lazy screen may have been loading already. */
const remainingDelay = (delayMs: number) => {
  const elapsed = performance.now() - navigatedAt
  return elapsed < 1500 ? Math.max(0, delayMs - elapsed) : delayMs
}

/** True once `active` has been true for `delayMs` without a break. */
export function useDelayed(active: boolean, delayMs = loadingDelayMs, sinceNavigation = false) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(
      () => {
        setLate(true)
      },
      sinceNavigation ? remainingDelay(delayMs) : delayMs,
    )
    return () => {
      clearTimeout(timer)
      setLate(false)
    }
  }, [active, delayMs, sinceNavigation])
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
  const late = useDelayed(when, loadingDelayMs, true)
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
