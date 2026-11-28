import { moods, type Mood } from '@nightjar/shared'
import { useTranslation } from 'react-i18next'
import { MoodFace } from './mood-face.tsx'

interface MoodPickerProps {
  name: string
  value: Mood | null
  /** Called with the new mood, or `null` when the selected face is chosen again. */
  onChange: (value: Mood | null) => void
}

export function MoodPicker({ name, value, onChange }: MoodPickerProps) {
  const { t } = useTranslation()
  return (
    <div className="moodA" role="radiogroup" aria-label={t('mood.label')}>
      {moods.map((mood) => (
        <label key={mood}>
          <input
            className="visually-hidden"
            type="radio"
            name={name}
            value={mood}
            checked={value === mood}
            readOnly
            onClick={() => {
              onChange(value === mood ? null : mood)
            }}
          />
          <MoodFace value={mood} look={value === mood ? 'on' : 'plain'} />
          <span>{t(`mood.values.${String(mood)}`)}</span>
        </label>
      ))}
    </div>
  )
}
