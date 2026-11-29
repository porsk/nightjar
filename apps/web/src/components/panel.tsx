import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { useMediaQuery } from '../use-media-query.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'

interface PanelProps {
  title: string
  /** Gives the panel a close button next to its title. */
  closeLabel?: string
  /** The button that opened it. Focus goes back to it and a click on it is not an outside click. */
  trigger: RefObject<HTMLElement | null>
  wide?: boolean
  onClose: () => void
  children: ReactNode
}

const focusable =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

function Popover({ title, closeLabel, trigger, wide = false, onClose, children }: PanelProps) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const first =
      panel.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      panel.current?.querySelector<HTMLElement>(focusable)
    first?.focus()
    const opener = trigger.current
    const outside = (event: MouseEvent) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !opener?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
    }
    // runs once when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    onClose()
    trigger.current?.focus()
  }

  return (
    <div
      ref={panel}
      className={wide ? 'pop wide' : 'pop'}
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      {closeLabel ? (
        <div className="sh-h">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icbtn" aria-label={closeLabel} onClick={close}>
            <Icon name="x" />
          </button>
        </div>
      ) : (
        <h2 id={titleId}>{title}</h2>
      )}
      {children}
    </div>
  )
}

/** A bottom sheet on a phone and a popover under its button on a wide screen. */
export function Panel(props: PanelProps) {
  const desktop = useMediaQuery('(min-width: 900px)')
  if (desktop) return <Popover {...props} />
  const { title, closeLabel, onClose, children } = props
  return (
    <Dialog role="dialog" title={title} onClose={onClose} {...(closeLabel ? { closeLabel } : {})}>
      {children}
    </Dialog>
  )
}
