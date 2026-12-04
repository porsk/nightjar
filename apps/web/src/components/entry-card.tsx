import type { Language, TimelineItem } from '@nightjar/shared'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { meQuery } from '../api.ts'
import { formatDuration, formatTime } from '../format.ts'
import { CardJournal, CardPhotos, CardStar } from './card-marks.tsx'
import { Icon } from './icon.tsx'
import { MoodFace } from './mood-face.tsx'

const badgeStyle = { working: '', off: ' mute', failed: ' err' } as const

interface EntryCardProps {
  item: TimelineItem
  variant: 'card' | 'row'
  current?: boolean
  onOpen?: () => void
}

export function EntryCard({ item, variant, current = false, onOpen }: EntryCardProps) {
  const { t, i18n } = useTranslation()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const time = formatTime(new Date(item.createdAt), i18n.language as Language, timeZone)
  const length = item.hasRecordings ? ` · ${formatDuration(item.totalDurationMs)}` : ''
  return (
    <Link
      to={`/entries/${item.id}`}
      className={variant}
      aria-current={current ? 'true' : undefined}
      onClick={onOpen}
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
        <CardJournal journalId={item.journalId} />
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
}
