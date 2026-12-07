import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useDelayed } from './loading.tsx'

const hidden = { visibility: 'hidden' } as const

interface BusyButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** True while the request is out. The button is disabled at once. */
  busy: boolean
  /** What the label says once the wait has lasted 200 ms, like "Saving…". */
  busyLabel: string
  /** Shown before the label. The ring takes its place while busy. */
  icon?: ReactNode
  children: ReactNode
}

/**
 * A button that waits for the server. Both the normal and the busy content are always laid out in the same box,
 * so the button keeps its width; only one of them is visible.
 */
export function BusyButton({
  busy,
  busyLabel,
  icon,
  children,
  disabled,
  className = 'btn',
  type = 'button',
  ...rest
}: BusyButtonProps) {
  const late = useDelayed(busy)
  return (
    <button
      {...rest}
      type={type}
      className={className}
      disabled={disabled === true || busy}
      aria-busy={late ? true : undefined}
    >
      <span className="busy-label">
        <span style={late ? hidden : undefined}>
          {icon}
          {children}
        </span>
        <span style={late ? undefined : hidden}>
          <span className="spin" aria-hidden="true" />
          {busyLabel}
        </span>
      </span>
    </button>
  )
}
