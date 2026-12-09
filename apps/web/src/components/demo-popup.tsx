import type { Language } from '@nightjar/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, createGuest, meQuery } from '../api.ts'
import { rememberGuest } from '../demo.ts'
import { mountChallenge, type Challenge } from '../turnstile.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { Bar } from './loading.tsx'

/** The error codes the sign-in page has a line for. Anything else is the server error line. */
export type TryError = 'demo_full' | 'too_many_attempts' | 'demo_bot_check_failed' | 'server'

const knownErrors: TryError[] = ['demo_full', 'too_many_attempts', 'demo_bot_check_failed']

const tryErrorOf = (error: unknown): TryError =>
  error instanceof ApiError && (knownErrors as string[]).includes(error.code)
    ? (error.code as TryError)
    : 'server'

const languages: { value: Language; name: string; note: 'demo.lang.hu' | 'demo.lang.en' }[] = [
  { value: 'hu', name: 'Magyar', note: 'demo.lang.hu' },
  { value: 'en', name: 'English', note: 'demo.lang.en' },
]

/**
 * "Which language?": the bot check runs in here, and a pick waits for its token and then makes the guest.
 * Closing resets the check. A failure closes the popup and tells the sign-in page which line to show.
 */
export function DemoPopup({
  siteKey,
  onClose,
  onFailed,
}: {
  siteKey: string
  onClose: () => void
  onFailed: (error: TryError) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const box = useRef<HTMLDivElement>(null)
  const challenge = useRef<Challenge | undefined>(undefined)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    if (!box.current) return undefined
    const mounted = mountChallenge(box.current, siteKey)
    challenge.current = mounted
    return () => {
      mounted.destroy()
    }
  }, [siteKey])

  const pick = async (language: Language) => {
    setStarting(true)
    try {
      const token = await (challenge.current?.token() ?? Promise.reject(new Error('no check')))
      const me = await createGuest({
        language,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        token,
      })
      rememberGuest()
      queryClient.setQueryData(meQuery.queryKey, me)
    } catch (error) {
      onFailed(error instanceof ApiError ? tryErrorOf(error) : 'demo_bot_check_failed')
    }
  }

  return (
    <Dialog
      role="dialog"
      title={starting ? t('demo.starting.title') : t('demo.lang.title')}
      className="demo-d"
      {...(starting
        ? { before: <span className="spin" aria-hidden="true" /> }
        : { closeLabel: t('demo.lang.close') })}
      onClose={() => {
        if (!starting) onClose()
      }}
    >
      {starting ? (
        <div className="startbox" role="status">
          <p>{t('demo.starting.text')}</p>
          <div className="skwrap" aria-hidden="true">
            <Bar width="94%" height={12} />
            <Bar width="78%" height={12} />
            <Bar width="86%" height={12} />
          </div>
        </div>
      ) : (
        <div className="lang-opts" role="group" aria-label={t('demo.lang.group')}>
          {languages.map(({ value, name, note }) => (
            <button
              key={value}
              type="button"
              className="lopt"
              lang={value}
              onClick={() => void pick(value)}
            >
              <b>{name}</b>
              <small>{t(note)}</small>
            </button>
          ))}
        </div>
      )}
      <div ref={box} className="turnstile-box" />
      {starting ? null : (
        <p className="privline">
          <Icon name="lock" />
          <span>{t('demo.lang.privacy')}</span>
        </p>
      )}
    </Dialog>
  )
}
