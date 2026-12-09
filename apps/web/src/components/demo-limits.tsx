import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { useDemoStatus } from '../demo.ts'
import { RestartDialog } from './demo-restart.tsx'
import { Icon, type IconName } from './icon.tsx'

export type LimitKind = 'entries' | 'recordings' | 'photos'

const messages: Record<LimitKind, { code: string; icon: IconName; restart: boolean }> = {
  entries: { code: 'demo_entry_limit', icon: 'info', restart: true },
  recordings: { code: 'demo_recording_limit', icon: 'info', restart: true },
  photos: { code: 'demo_photo_limit', icon: 'photo', restart: false },
}

/** The message for a limit that is used up. Entries and recordings offer "Start over". */
export function LimitNotice({ kind }: { kind: LimitKind }) {
  const { t } = useTranslation()
  const [restarting, setRestarting] = useState(false)
  const { code, icon, restart } = messages[kind]
  return (
    <>
      <div className="lim" role="status" data-testid={`limit-${kind}`}>
        <Icon name={icon} />
        <div>
          <b>{t(`demo.errors.${code}.title`)}</b>
          <p>{t(`demo.errors.${code}.text`)}</p>
          {restart ? (
            <button
              type="button"
              className="btn sm line"
              onClick={() => {
                setRestarting(true)
              }}
            >
              {t('demo.banner.restart')}
            </button>
          ) : null}
        </div>
      </div>
      {restarting ? (
        <RestartDialog
          onClose={() => {
            setRestarting(false)
          }}
        />
      ) : null}
    </>
  )
}

/**
 * For the buttons that start something a guest has used up the room for: `guard(kind or kinds, action)` makes a click
 * handler that shows the message instead of doing the action. `notice` goes next to the buttons.
 */
export function useLimitGate() {
  const status = useDemoStatus()
  const { pathname } = useLocation()
  const [asked, setAsked] = useState<{ kind: LimitKind; pathname: string } | null>(null)
  const shown = asked?.pathname === pathname ? asked.kind : null
  const reached = (kind: LimitKind) =>
    status !== undefined && status.limits[kind].used >= status.limits[kind].max
  const firstReached = (kinds: LimitKind | LimitKind[]) =>
    [kinds].flat().find((kind) => reached(kind)) ?? null
  const guard =
    (kinds: LimitKind | LimitKind[], action?: () => void) =>
    (event?: { preventDefault: () => void }) => {
      const blocked = firstReached(kinds)
      if (blocked) {
        event?.preventDefault()
        setAsked({ kind: blocked, pathname })
      } else {
        setAsked(null)
        action?.()
      }
    }
  const notice: ReactNode = shown && reached(shown) ? <LimitNotice kind={shown} /> : null
  return { guard, notice }
}
