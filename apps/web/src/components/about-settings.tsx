import { releaseNotes, unseenNotes } from '@nightjar/shared/release-notes'
import { appVersion } from '@nightjar/shared/version'
import type { Me } from '@nightjar/shared'
import { useTranslation } from 'react-i18next'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { longNoteDate } from '../dates.ts'
import { shownVersions } from '../whats-new-session.ts'
import { Icon } from './icon.tsx'
import { NoteList } from './note-list.tsx'

const sourceUrl = 'https://github.com/porsk/nightjar'

/** Settings › About: the version, where the code lives, the intro and every release up to the running one. */
export function AboutSettings({ me }: { me: Me }) {
  const { t, i18n } = useTranslation()
  const history = unseenNotes(releaseNotes, '0.0.0', appVersion, me.isAdmin)
  const fresh = shownVersions()
  const target = (useLocation().state as { whatsNewVersion?: string } | null)?.whatsNewVersion
  useEffect(() => {
    if (target) document.getElementById(`v-${target}`)?.scrollIntoView({ block: 'start' })
  }, [target])
  return (
    <>
      <div className="group">
        <div className="vrow">
          <span>{t('about.version')}</span>
          <span>{t('about.versionValue', { version: appVersion })}</span>
        </div>
        <div className="vrow">
          <span>{t('about.source')}</span>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            github.com/porsk/nightjar
            <Icon name="ext" />
          </a>
        </div>
        <div className="vrow">
          <span>{t('about.licence')}</span>
          <span>AGPL-3.0</span>
        </div>
      </div>
      <h2 className="sec">{t('settings.help.title')}</h2>
      <div className="group">
        <Link to="/intro" className="srow help-row">
          <Icon name="star" />
          <span>
            <b>{t('settings.help.intro')}</b>
            <span className="hint">{t('settings.help.introText')}</span>
          </span>
          <Icon name="next" />
        </Link>
      </div>
      <h2 className="sec">{t('whatsNew.title')}</h2>
      {history.map((note) => (
        <section
          key={note.version}
          id={`v-${note.version}`}
          className={fresh.includes(note.version) ? 'ver fresh' : 'ver'}
        >
          <div className="ver-h">
            <h3>{note.version}</h3>
            <span className="vdate">{longNoteDate(note.date, i18n.language)}</span>
            {fresh.includes(note.version) ? (
              <span className="newb">{t('whatsNew.new')}</span>
            ) : null}
          </div>
          <NoteList items={note.items} />
        </section>
      ))}
    </>
  )
}
