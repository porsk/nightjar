import type { Journal } from '@nightjar/shared/journals'
import type { Language, TimelineItem } from '@nightjar/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { formatDuration, formatTime } from '../format.ts'
import { CardJournal, CardPhotos, CardStar } from './card-marks.tsx'
import { Icon } from './icon.tsx'
import { MoodFace } from './mood-face.tsx'

const badgeStyle = { working: '', off: ' mute', failed: ' err' } as const

interface EntryCardProps {
  item: TimelineItem
  variant: 'card' | 'row'
  timeZone: string
  language: Language
  /** The journal line of the card. Left out while it is hidden. */
  journal?: Journal | undefined
  current?: boolean
  /** Called when the card is pressed, before the route changes. Keep it stable so the card is not re-rendered. */
  onOpen?: ((id: string) => void) | undefined
}

/** A card or row of a list. It takes everything as props, so a list of hundreds stays cheap to re-render. */
export const EntryCard = memo(function EntryCard({
  item,
  variant,
  timeZone,
  language,
  journal,
  current = false,
  onOpen,
}: EntryCardProps) {
  const { t } = useTranslation()
  const time = formatTime(new Date(item.createdAt), language, timeZone)
  const length = item.hasRecordings ? ` · ${formatDuration(item.totalDurationMs)}` : ''
  return (
    <Link
      to={`/entries/${item.id}`}
      className={variant}
      aria-current={current ? 'true' : undefined}
      onClick={() => onOpen?.(item.id)}
    >
      <span className="meta">
        <Icon
          name={
            item.hasRecordings
              ? 'mic'
              : item.excerpt === null && item.photoCount > 0
                ? 'photo'
                : 'pen'
          }
        />
        <span className="visually-hidden">
          {t(item.hasRecordings ? 'a11y.icon.voice' : 'a11y.icon.text')}
        </span>
        <span>{`${time}${length}`}</span>
        {item.mood ? (
          <>
            <span className="sep" aria-hidden="true">
              ·
            </span>
            <span className="mm">
              <MoodFace value={item.mood} look="tint" />
              <span className="visually-hidden">{t('mood.prefix')} </span>
              {t(`mood.values.${String(item.mood)}`)}
            </span>
          </>
        ) : null}
        {journal ? <CardJournal journal={journal} /> : null}
        {item.badge ? (
          <span className={`badge${badgeStyle[item.badge]}`}>
            {item.badge === 'working' ? <Icon name="bird" /> : null}
            {item.badge === 'failed' ? <Icon name="alert" /> : null}
            {t(`badge.${item.badge}`)}
          </span>
        ) : null}
        <CardStar isFavourite={item.isFavourite} />
      </span>
      <span className={item.excerpt ? 'ex' : 'ex none'}>
        {item.excerpt ??
          (item.photoCount > 0 && !item.hasRecordings
            ? t('entry.photosNoText', { count: item.photoCount })
            : t('entry.noText'))}
      </span>
      <CardPhotos count={item.photoCount} firstPhotoId={item.firstPhotoId} />
    </Link>
  )
})
