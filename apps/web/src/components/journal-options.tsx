import type { Journal } from '@nightjar/shared/journals'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from './icon.tsx'
import { JournalMark } from './journal-mark.tsx'

interface JournalOptionsProps {
  label: string
  journals: Journal[]
  /** A journal id, or `all`. */
  value: string
  /** Adds "all journals" with this total at the top. */
  total?: number
  /** Cannot be chosen, and says that it is where the entry is now. */
  disabledId?: string
  onPick: (id: string) => void
}

/** The radio list of journals, used by the pill, the writer chip and the move dialog. */
export function JournalOptions({
  label,
  journals,
  value,
  total,
  disabledId,
  onPick,
}: JournalOptionsProps) {
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  const count = (entries: number) =>
    entries === 0 ? t('journal.empty') : t('journal.count', { count: entries })

  const move = (step: number) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])]
    const current = items.indexOf(document.activeElement as HTMLElement)
    items[(current + step + items.length) % items.length]?.focus()
  }

  const option = (id: string, mark: Journal | 'all', name: string, small: string) => {
    const disabled = id === disabledId
    return (
      <button
        key={id}
        type="button"
        role="radio"
        className="jopt"
        aria-checked={id === value}
        aria-disabled={disabled ? true : undefined}
        {...(id === value ? { 'data-autofocus': true } : {})}
        onClick={() => {
          if (!disabled) onPick(id)
        }}
      >
        <span className="jic">
          <JournalMark journal={mark} />
        </span>
        <span className="jt">
          <b>{name}</b>
          <small>{small}</small>
        </span>
        <span className="ck">
          <Icon name="check" />
        </span>
      </button>
    )
  }

  return (
    <div
      ref={list}
      className="jlist"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          move(event.key === 'ArrowDown' ? 1 : -1)
        }
      }}
    >
      {total === undefined ? null : (
        <>
          {option('all', 'all', t('journal.all'), count(total))}
          <div className="jdiv" aria-hidden="true" />
        </>
      )}
      {journals.map((journal) =>
        option(
          journal.id,
          journal,
          journal.name,
          journal.id === disabledId ? t('journal.move.here') : count(journal.entryCount),
        ),
      )}
    </div>
  )
}
