import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from './icon.tsx'

const focusable =
  'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const focusableIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(focusable)].filter((item) => !item.closest('[hidden]'))

interface DialogProps {
  role: 'dialog' | 'alertdialog'
  title: string
  wide?: boolean
  className?: string
  /** Puts a close button next to the title. */
  closeLabel?: string
  /** An icon and badges around the title. */
  before?: ReactNode
  after?: ReactNode
  /** Moves focus to the title whenever this value changes, for a sheet whose buttons go away. */
  refocusOn?: string
  onClose: () => void
  children: ReactNode
}

/** A modal sheet: it takes focus, keeps Tab inside, closes on Escape and gives focus back. */
export function Dialog({
  role,
  title,
  wide = false,
  className,
  closeLabel,
  before,
  after,
  refocusOn,
  onClose,
  children,
}: DialogProps) {
  const titleId = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    const first =
      dialog.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      (dialog.current ? focusableIn(dialog.current)[0] : undefined)
    first?.focus()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  useEffect(() => {
    if (refocusOn) titleRef.current?.focus()
  }, [refocusOn])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !dialog.current) return
    const items = focusableIn(dialog.current)
    const first = items[0]
    const last = items.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  const heading = (
    <h2 id={titleId} ref={titleRef} tabIndex={-1}>
      {title}
    </h2>
  )

  return (
    <div className="scrim">
      <div
        ref={dialog}
        className={['dialog', wide ? 'wide' : '', className ?? ''].filter(Boolean).join(' ')}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
      >
        {closeLabel ? (
          <div className="sh-h">
            {heading}
            <button type="button" className="icbtn" aria-label={closeLabel} onClick={onClose}>
              <Icon name="x" />
            </button>
          </div>
        ) : before || after ? (
          <div className="dlg-head">
            {before}
            {heading}
            {after}
          </div>
        ) : (
          heading
        )}
        {children}
      </div>
    </div>
  )
}
