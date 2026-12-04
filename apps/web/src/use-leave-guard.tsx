import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { Dialog } from './components/dialog.tsx'

const isPlainLeftClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/**
 * While `busy`, leaving the page asks first: a click on an inside link (a tab, Back, a list), a reload or closing
 * the tab. `ask(action)` runs the action at once when nothing is busy, else after the user confirms.
 */
export function useLeaveGuard(busy: boolean): {
  ask: (action: () => void) => void
  dialog: ReactNode
} {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [pending, setPending] = useState<(() => void) | null>(null)

  useEffect(() => {
    if (!busy) return undefined
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      const href = link?.getAttribute('href')
      if (!link || !href?.startsWith('/') || link.hasAttribute('download')) return
      if (link.getAttribute('target') === '_blank' || !isPlainLeftClick(event)) return
      event.preventDefault()
      event.stopPropagation()
      setPending(() => () => {
        void navigate(href)
      })
    }
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [busy, navigate])

  return {
    ask: (action) => {
      if (busy) setPending(() => action)
      else action()
    },
    dialog: pending ? (
      <Dialog
        role="alertdialog"
        title={t('photos.leaveTitle')}
        onClose={() => {
          setPending(null)
        }}
      >
        <div className="actions">
          <button
            type="button"
            className="btn block"
            data-autofocus
            onClick={() => {
              setPending(null)
            }}
          >
            {t('photos.leaveStay')}
          </button>
          <button
            type="button"
            className="btn dangerline block"
            onClick={() => {
              const action = pending
              setPending(null)
              action()
            }}
          >
            {t('photos.leaveGo')}
          </button>
        </div>
      </Dialog>
    ) : null,
  }
}
