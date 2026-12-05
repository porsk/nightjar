import { useMutation, useQueryClient } from '@tanstack/react-query'
import { BusyButton } from './busy-button.tsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { entryQuery, updateEntry } from '../api.ts'
import { refreshJournals, useJournals } from '../journals.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { JournalOptions } from './journal-options.tsx'
import { useErrorText } from './use-error-text.ts'

/** The "…" button of the entry page and its menu. It holds one action, so it only exists with 2+ journals. */
export function EntryMenu({ journalName, onMove }: { journalName: string; onMove: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const item = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    item.current?.focus()
    const onOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('click', onOutsideClick)
    return () => {
      document.removeEventListener('click', onOutsideClick)
    }
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        className="icbtn more"
        aria-label={t('journal.more')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Icon name="more" />
      </button>
      {open ? (
        <div
          ref={menu}
          className="menu emenu"
          role="menu"
          aria-label={t('journal.more')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setOpen(false)
              button.current?.focus()
            } else if (event.key === 'Tab') {
              setOpen(false)
            }
          }}
        >
          <button
            ref={item}
            type="button"
            role="menuitem"
            className="mi"
            onClick={() => {
              setOpen(false)
              onMove()
            }}
          >
            <Icon name="move" />
            <span>
              <span className="ml">{t('journal.move.action')}</span>
              <small>{t('journal.move.current', { name: journalName })}</small>
            </span>
          </button>
        </div>
      ) : null}
    </>
  )
}

/** Picks another journal for an entry. The entry moves together with its recordings. */
export function MoveDialog({
  entryId,
  currentId,
  onClose,
}: {
  entryId: string
  currentId: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const journals = useJournals()
  const [picked, setPicked] = useState(
    () => journals.journals.find((journal) => journal.id !== currentId)?.id ?? '',
  )
  const [failure, setFailure] = useState<string>()

  const move = useMutation({
    mutationFn: () => updateEntry(entryId, { journalId: picked }),
    onSuccess: async (entry) => {
      queryClient.setQueryData(entryQuery(entryId).queryKey, entry)
      await refreshJournals(queryClient)
      onClose()
    },
    onError: (error) => {
      setFailure(errorText(error))
    },
  })

  return (
    <Dialog role="dialog" title={t('journal.move.title')} wide onClose={onClose}>
      <p>{t('journal.move.text')}</p>
      <JournalOptions
        label={t('journal.move.target')}
        journals={journals.journals}
        value={picked}
        disabledId={currentId}
        onPick={setPicked}
      />
      {failure ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{failure}</span>
        </div>
      ) : null}
      <div className="actions">
        <BusyButton
          className="btn block"
          disabled={picked === ''}
          busy={move.isPending}
          busyLabel={t('busy.moving')}
          onClick={() => {
            setFailure(undefined)
            move.mutate()
          }}
        >
          {t('journal.move.submit')}
        </BusyButton>
        <button type="button" className="btn line block" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </Dialog>
  )
}
