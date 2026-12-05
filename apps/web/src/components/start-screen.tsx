import { useTranslation } from 'react-i18next'
import { Brand } from './icon.tsx'
import { useDelayed } from './loading.tsx'

const startDelayMs = 300

/** What shows while the app asks who is signed in: only the background, then the bird if it takes long. */
export function StartScreen() {
  const { t } = useTranslation()
  const late = useDelayed(true, startDelayMs)
  if (!late) return <div className="start-page" />
  return (
    <div className="start-page">
      <div className="start">
        <Brand />
        <span className="visually-hidden" role="status">
          {t('common.loading')}
        </span>
      </div>
    </div>
  )
}
