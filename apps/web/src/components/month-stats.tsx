import type { Mood } from '@nightjar/shared'
import type { CalendarMonth } from '@nightjar/shared/calendar'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { runWhen } from '../calendar.ts'
import { monthName } from '../dates.ts'
import { formatCount } from '../stats/format.ts'
import type { Language } from '@nightjar/shared'
import { Icon } from './icon.tsx'
import { MoodFace } from './mood-face.tsx'

const moods: Mood[] = [1, 2, 3, 4, 5]
const tallestBarPx = 92
/** A run shorter than this is not worth a line. */
const shortestRun = 3

function MoodBars({ counts }: { counts: number[] }) {
  const { t } = useTranslation()
  const most = Math.max(...counts, 1)
  const name = (mood: Mood) => t(`mood.values.${String(mood)}`)
  const label = moods.map((mood) => `${name(mood)}: ${String(counts[mood - 1] ?? 0)}`).join(', ')
  return (
    <>
      <div className="mbars" role="img" aria-label={label}>
        {moods.map((mood) => {
          const count = counts[mood - 1] ?? 0
          return (
            <div key={mood} className="mbar">
              <span className="v">{count}</span>
              {count > 0 ? (
                <i
                  style={{
                    background: `var(--mood-${String(mood)})`,
                    height: `${String(Math.round((count / most) * tallestBarPx))}px`,
                  }}
                />
              ) : null}
            </div>
          )
        })}
      </div>
      <div className="mlabs" aria-hidden="true">
        {moods.map((mood) => (
          <span key={mood}>
            <MoodFace value={mood} look="tint" />
            {name(mood)}
          </span>
        ))}
      </div>
    </>
  )
}

interface MonthStatsProps {
  data: CalendarMonth
  /** The month on screen, `YYYY-MM`. */
  month: string
  language: Language
}

/** The numbers of the month on screen: tiles, mood, the longest run and the way to all numbers. */
export function MonthStats({ data, month, language }: MonthStatsProps) {
  const { t } = useTranslation()
  const monthIn = t(`calendar.monthIn.${String(Number(month.slice(5)))}`)
  const withMood = data.moods.reduce((sum, count) => sum + count, 0)
  const run = data.longestRun && data.longestRun.days >= shortestRun ? data.longestRun : null
  const tiles = [
    { value: data.entries, label: t('calendar.stats.entries', { count: data.entries }) },
    { value: data.activeDays, label: t('calendar.stats.days', { count: data.activeDays }) },
    { value: data.words, label: t('calendar.stats.words', { count: data.words }) },
  ]
  return (
    <section className="stats" aria-labelledby="calendar-stats">
      <h2 className="sec" id="calendar-stats">
        {t('calendar.stats.title', {
          monthIn: monthIn.slice(0, 1).toLocaleUpperCase(language) + monthIn.slice(1),
        })}
      </h2>
      <div className="cmtiles">
        {tiles.map((tile) => (
          <div key={tile.label} className="cmtile">
            <b>{formatCount(tile.value, language)}</b>
            <span>{tile.label}</span>
          </div>
        ))}
      </div>
      <div className="chartc">
        <h3>{t('calendar.mood.title', { monthIn })}</h3>
        {withMood > 0 ? (
          <>
            <p className="hint">{t('calendar.mood.hint', { count: withMood })}</p>
            <MoodBars counts={data.moods} />
          </>
        ) : (
          <div className="empty">
            <MoodFace value={3} />
            <p>{t('calendar.mood.empty')}</p>
          </div>
        )}
      </div>
      {run ? (
        <p className="gentle">
          <Icon name="starf" />
          <span>
            {t('calendar.run.text', {
              count: run.days,
              when: t(`calendar.run.${runWhen(run.start)}`, {
                month: monthName(run.start, language),
              }),
            })}
          </span>
        </p>
      ) : null}
      <Link to="/settings/stats" className="statlink">
        <Icon name="chart" />
        <span>
          {t('calendar.statsLink.lead')} <b>{t('calendar.statsLink.target')}</b>
        </span>
        <Icon name="next" />
      </Link>
    </section>
  )
}
