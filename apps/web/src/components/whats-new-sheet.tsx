import { appVersion } from '@nightjar/shared/version'
import { releaseNotes, unseenNotes } from '@nightjar/shared/release-notes'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { markWhatsNewSeen, meQuery } from '../api.ts'
import { longNoteDate } from '../dates.ts'
import { rememberShownVersions } from '../whats-new-session.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { NoteList, shortVersion } from './note-list.tsx'
import type { Me } from '@nightjar/shared'

/** The notes since the user's last visit, in a dialog. Closing it marks them seen. */
export default function WhatsNewSheet({ me }: { me: Me }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const notes = useMemo(
    () => unseenNotes(releaseNotes, me.lastSeenVersion, appVersion, me.isAdmin),
    [me.lastSeenVersion, me.isAdmin],
  )

  useEffect(() => {
    if (notes.length > 0) rememberShownVersions(notes.map((note) => note.version))
  }, [notes])

  if (notes.length === 0) return null

  const close = () => {
    queryClient.setQueryData(meQuery.queryKey, (current: Me | undefined) =>
      current ? { ...current, lastSeenVersion: appVersion } : current,
    )
    markWhatsNewSeen(appVersion).catch(() => undefined)
  }

  const several = notes.length > 1
  return (
    <Dialog
      role="dialog"
      title={t('whatsNew.title')}
      className="wn-d"
      onClose={close}
      before={
        <span className="wn-ic" aria-hidden="true">
          <Icon name="spark" />
        </span>
      }
      after={[...notes].reverse().map((note) => (
        <span key={note.version} className="vbadge">
          <span className="visually-hidden">{t('whatsNew.versionPrefix')} </span>
          {shortVersion(note.version)}
        </span>
      ))}
    >
      <p className="wn-sub">
        {several ? t('whatsNew.updates', { count: notes.length }) : t('whatsNew.updated')}
      </p>
      {several ? (
        notes.map((note) => (
          <div key={note.version} className="vgroup">
            <h3 className="vh3">
              {shortVersion(note.version)}
              <small>{longNoteDate(note.date, i18n.language)}</small>
            </h3>
            <NoteList items={note.items} />
          </div>
        ))
      ) : (
        <NoteList items={notes[0]?.items ?? []} />
      )}
      <div className="actions">
        <button type="button" className="btn block" data-autofocus onClick={close}>
          {t('whatsNew.ok')}
        </button>
      </div>
      <p className="later">{t('whatsNew.later')}</p>
    </Dialog>
  )
}
