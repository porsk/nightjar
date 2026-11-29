import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useJournals } from '../journals.ts'
import { Icon } from './icon.tsx'
import { JournalMark } from './journal-mark.tsx'
import { JournalOptions } from './journal-options.tsx'
import { Panel } from './panel.tsx'

/** The header pill that shows the current journal and opens the list. Only exists from the second journal on. */
export function JournalPill() {
  const { t } = useTranslation()
  const journals = useJournals()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (!journals.multiple) return null
  const current = journals.current ?? 'all'
  const name = journals.current ? journals.current.name : t('journal.all')

  const pick = async (id: string) => {
    setFailed(false)
    try {
      await journals.choose(id === 'all' ? null : id)
      setOpen(false)
    } catch {
      setFailed(true)
    }
  }

  return (
    <span className="jwrap">
      <button
        ref={button}
        type="button"
        className="jpill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('journal.pickerLabel', { name })}
        onClick={() => {
          setOpen(!open)
        }}
      >
        <span className="jb">
          <JournalMark journal={current} />
        </span>
        <span className="jn">{name}</span>
        <Icon name="down" />
      </button>
      {open ? (
        <Panel
          title={t('journal.label')}
          trigger={button}
          onClose={() => {
            setOpen(false)
          }}
        >
          <JournalOptions
            label={t('journal.label')}
            journals={journals.journals}
            total={journals.total}
            value={journals.current?.id ?? 'all'}
            onPick={(id) => void pick(id)}
          />
          {failed ? (
            <div className="alert" role="alert">
              <Icon name="alert" />
              <span>{t('error.generic')}</span>
            </div>
          ) : null}
          <div className="sheetfoot">
            <Link
              to="/settings/journals"
              className="btn text"
              onClick={() => {
                setOpen(false)
              }}
            >
              <Icon name="gear" />
              {t('journal.manage')}
            </Link>
          </div>
        </Panel>
      ) : null}
    </span>
  )
}
