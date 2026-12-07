import type { TFunction } from 'i18next'

/** "1 recording and 5 photos" in the user's language. The recording part is left out when there are none. */
export function mediaItems(t: TFunction, recordings: number, photos: number): string {
  return [
    ...(recordings > 0 ? [t('deleteDialog.recordings', { count: recordings })] : []),
    ...(photos > 0 ? [t('deleteDialog.photos', { count: photos })] : []),
  ].join(t('deleteDialog.and'))
}

/** The text of the entry delete dialog. Without photos it is the text it always was. */
export const entryDeleteText = (t: TFunction, recordings: number, photos: number): string =>
  photos > 0
    ? t('deleteDialog.withMedia', { items: mediaItems(t, recordings, photos) })
    : t('deleteDialog.text')
