import { appVersion } from '@nightjar/shared/version'
import { releaseNotes, unseenNotes } from '@nightjar/shared/release-notes'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { markWhatsNewSeen, meQuery } from '../api.ts'
import { rememberShownVersions } from '../whats-new-session.ts'
import { Icon } from './icon.tsx'
import { shortVersion } from './note-list.tsx'
import type { Me } from '@nightjar/shared'

/** The update bar's twin for a user with unread notes. Opening the notes or closing it marks them seen. */
export default function WhatsNewNotice({ me }: { me: Me }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const notes = useMemo(
    () => unseenNotes(releaseNotes, me.lastSeenVersion, appVersion, me.isAdmin),
    [me.lastSeenVersion, me.isAdmin],
  )
  const newest = notes[0]

  useEffect(() => {
    if (notes.length > 0) rememberShownVersions(notes.map((note) => note.version))
  }, [notes])

  if (!newest) return null

  const markSeen = () => {
    queryClient.setQueryData(meQuery.queryKey, (current: Me | undefined) =>
      current ? { ...current, lastSeenVersion: appVersion } : current,
    )
    markWhatsNewSeen(appVersion).catch(() => undefined)
  }

  return (
    <div className="upbar">
      <span>
        <Icon name="spark" />
        <span>{t('whatsNew.notice', { version: shortVersion(newest.version) })}</span>
      </span>
      <button
        type="button"
        className="btn sm"
        onClick={() => {
          markSeen()
          void navigate('/settings/about', { state: { whatsNewVersion: newest.version } })
        }}
      >
        {t('whatsNew.open')}
      </button>
      <button type="button" className="icbtn" aria-label={t('whatsNew.close')} onClick={markSeen}>
        <Icon name="x" />
      </button>
    </div>
  )
}
