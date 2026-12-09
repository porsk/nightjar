import type { ReleaseNoteItem } from '@nightjar/shared/release-notes'
import { useTranslation } from 'react-i18next'
import { Icon } from './icon.tsx'

/** Plain text with one optional `**bold lead**`. */
function NoteText({ text }: { text: string }) {
  const match = /^(.*?)\*\*(.+?)\*\*(.*)$/s.exec(text)
  if (!match) return <>{text}</>
  return (
    <>
      {match[1]}
      <b>{match[2]}</b>
      {match[3]}
    </>
  )
}

/** The items of one release: an icon tile, the text in the UI language, a tag on admin lines. */
export function NoteList({ items }: { items: ReleaseNoteItem[] }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language === 'hu' ? 'hu' : 'en'
  return (
    <ul className="wn">
      {items.map((item) => (
        <li key={item.id}>
          <span className="wi" aria-hidden="true">
            <Icon name={item.icon} />
          </span>
          <span className="wt">
            <span className="wtx">
              <NoteText text={item[language]} />
            </span>
            {item.admins ? (
              <span className="adm">
                <Icon name="shield" />
                {t('whatsNew.forAdmins')}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** "0.8" for a minor release, the full number for a patch. */
export const shortVersion = (version: string) =>
  version.endsWith('.0') ? version.slice(0, -2) : version
