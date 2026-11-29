import { huArticle } from '@nightjar/shared/journals'
import { useTranslation } from 'react-i18next'
import { useJournals } from '../journals.ts'
import { JournalMark } from './journal-mark.tsx'

/** "Az Álmok naplóba kerül": where a new recording will land. Only with 2+ journals. */
export function JournalDestination() {
  const { t } = useTranslation()
  const journals = useJournals()
  const journal = journals.journals.find((candidate) => candidate.id === journals.newEntryJournalId)
  if (!journals.multiple || !journal) return null
  const article = huArticle(journal.name)
  return (
    <p className="jline dest">
      <JournalMark journal={journal} />
      <span>
        {t('journal.destination', {
          article: article.charAt(0).toUpperCase() + article.slice(1),
          name: journal.name,
        })}
      </span>
    </p>
  )
}
