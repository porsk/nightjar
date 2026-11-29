import { useTranslation } from 'react-i18next'
import { useJournals } from '../journals.ts'
import { Icon } from './icon.tsx'
import { JournalMark } from './journal-mark.tsx'

/** The journal of a card, shown only while all journals are listed and there is more than one. */
export function CardJournal({ journalId }: { journalId: string }) {
  const { t } = useTranslation()
  const journals = useJournals()
  const journal = journals.byId(journalId)
  if (!journals.multiple || journals.scope !== undefined || !journal) return null
  return (
    <span className="mp">
      <span className="sep" aria-hidden="true">
        ·
      </span>
      <span className="jm">
        <JournalMark journal={journal} />
        <span>
          <span className="visually-hidden">{t('journal.prefix')} </span>
          {journal.name}
        </span>
      </span>
    </span>
  )
}

/** A small filled star in the corner of a favourite card. Not a button. */
export function CardStar({ isFavourite }: { isFavourite: boolean }) {
  const { t } = useTranslation()
  if (!isFavourite) return null
  return (
    <span className="fav">
      <Icon name="starf" />
      <span className="visually-hidden">{t('favourite.label')}</span>
    </span>
  )
}
