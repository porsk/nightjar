import { useTranslation } from 'react-i18next'
import { thumbUrl } from '../api.ts'
import type { Journal } from '@nightjar/shared/journals'
import { Icon } from './icon.tsx'
import { JournalMark } from './journal-mark.tsx'

/** The journal line of a card. The list decides when it shows. */
export function CardJournal({ journal }: { journal: Journal }) {
  const { t } = useTranslation()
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

/** The first photo of an entry as a small square at the side of its card, with "+N" for the rest. */
export function CardPhotos({
  count,
  firstPhotoId,
}: {
  count: number
  firstPhotoId: string | null
}) {
  const { t } = useTranslation()
  if (count === 0 || firstPhotoId === null) return null
  return (
    <span className="cthumb" role="img" aria-label={t('photos.cardLabel', { count })}>
      <img
        src={thumbUrl(firstPhotoId)}
        alt=""
        width={56}
        height={56}
        loading="lazy"
        decoding="async"
      />
      {count > 1 ? <span aria-hidden="true">{`+${String(count - 1)}`}</span> : null}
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
