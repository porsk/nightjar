import { moods, type EntryFilters, type Mood } from '@nightjar/shared'
import { presetRange, type DatePreset } from '@nightjar/shared/filters'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchCountQuery, searchQuery, type ListScope } from '../api.ts'
import { fieldDay } from '../dates.ts'
import { resolveFilters, without, type UrlFilters } from '../filters.ts'
import { useJournals } from '../journals.ts'
import { DateDialog } from './date-dialog.tsx'
import { Icon, type IconName } from './icon.tsx'
import { MoodFace } from './mood-face.tsx'

const presetNames: DatePreset[] = ['week', 'month', 'year']
const countDelayMs = 300

interface FilterSheetProps {
  applied: UrlFilters
  today: string
  timeZone: string
  /** The words of the search page. Without them the count comes from the timeline. */
  terms: string
  onApply: (filters: UrlFilters) => void
  onClose: () => void
}

function useDebounced<T>(value: T, delayMs: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value)
    }, delayMs)
    return () => {
      clearTimeout(timer)
    }
  }, [value, delayMs])
  return settled
}

/** The number of entries the draft would show, a moment after the last change. */
function useMatchCount(draft: UrlFilters, timeZone: string, terms: string) {
  const journals = useJournals()
  const settled = useDebounced(JSON.stringify(draft), countDelayMs)
  const filters: EntryFilters = resolveFilters(
    JSON.parse(settled) as UrlFilters,
    timeZone,
    new Date(),
  )
  const scope: ListScope = { journal: journals.scope, filters }
  const fromSearch = terms !== ''
  const searched = useQuery({
    ...searchQuery(terms, scope),
    enabled: fromSearch,
    placeholderData: keepPreviousData,
  })
  const counted = useQuery({
    ...matchCountQuery(scope),
    enabled: !fromSearch && Object.keys(filters).length > 0,
    placeholderData: keepPreviousData,
  })
  const withoutFilters = journals.current ? journals.current.entryCount : journals.total
  let fresh: number | undefined
  if (fromSearch) fresh = searched.data?.total
  else if (Object.keys(filters).length === 0)
    fresh = journals.journals.length > 0 ? withoutFilters : undefined
  else fresh = counted.data ?? undefined
  const [last, setLast] = useState<number>()
  if (fresh !== undefined && fresh !== last) setLast(fresh)
  return fresh ?? last
}

export function FilterSheet({
  applied,
  today,
  timeZone,
  terms,
  onApply,
  onClose,
}: FilterSheetProps) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState<UrlFilters>(applied)
  const [picking, setPicking] = useState<'from' | 'to' | null>(null)
  const count = useMatchCount(draft, timeZone, terms)

  const range = draft.when
    ? presetRange(draft.when, timeZone, new Date())
    : { from: draft.from, to: draft.to }
  const hasDate = Boolean(range.from ?? range.to)

  const pickPreset = (preset: DatePreset | undefined) => {
    const rest = without(draft, ['when', 'from', 'to'])
    setDraft(preset ? { ...rest, when: preset } : rest)
  }

  const pickDay = (side: 'from' | 'to', day: string) => {
    const other = side === 'from' ? range.to : range.from
    let from = side === 'from' ? day : other
    let to = side === 'to' ? day : other
    if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from]
    setDraft({
      ...without(draft, ['when', 'from', 'to']),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    })
    setPicking(null)
  }

  const toggleMood = (mood: Mood) => {
    const current = draft.mood ?? []
    const next = current.includes(mood)
      ? current.filter((value) => value !== mood)
      : [...current, mood].sort()
    const rest = without(draft, ['mood'])
    setDraft(next.length > 0 ? { ...rest, mood: next } : rest)
  }

  const flip = (key: 'favourite' | 'audio' | 'photo') => {
    const rest = without(draft, [key])
    setDraft(draft[key] ? rest : { ...rest, [key]: true })
  }

  const field = (side: 'from' | 'to') => {
    const value = range[side]
    const label = t(`filters.${side}`)
    return (
      <button
        type="button"
        className="inp"
        aria-label={`${label}: ${value ? fieldDay(value, i18n.language) : t('filters.notSet')}`}
        onClick={() => {
          setPicking(side)
        }}
      >
        <Icon name="cal" />
        {value ? (
          <span>{fieldDay(value, i18n.language)}</span>
        ) : (
          <span className="ph">{label}</span>
        )}
      </button>
    )
  }

  return (
    <>
      <section className="fsec" aria-labelledby="filter-date">
        <h3 id="filter-date">{t('filters.date')}</h3>
        <p className="hint">{t('filters.dateHint')}</p>
        <div className="presets" role="radiogroup" aria-labelledby="filter-date">
          {[undefined, ...presetNames].map((preset) => {
            const checked = preset === undefined ? !hasDate : draft.when === preset
            return (
              <button
                key={preset ?? 'any'}
                type="button"
                role="radio"
                className="topt"
                aria-checked={checked}
                onClick={() => {
                  pickPreset(preset)
                }}
              >
                <span className="ck">
                  <Icon name="check" />
                </span>
                <span className="tn">{t(`filters.presets.${preset ?? 'any'}`)}</span>
              </button>
            )
          })}
        </div>
        <div className="dr">
          {field('from')}
          <span className="to" aria-hidden="true">
            –
          </span>
          {field('to')}
        </div>
      </section>
      <section className="fsec" aria-labelledby="filter-mood">
        <h3 id="filter-mood">{t('filters.mood')}</h3>
        <p className="hint">{t('filters.moodHint')}</p>
        <div className="moodA multi" role="group" aria-labelledby="filter-mood">
          {moods.map((mood) => {
            const checked = draft.mood?.includes(mood) ?? false
            return (
              <button
                key={mood}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => {
                  toggleMood(mood)
                }}
              >
                <span className="ckb">
                  <Icon name="check" />
                </span>
                <MoodFace value={mood} look={checked ? 'on' : 'plain'} />
                <span>{t(`mood.values.${String(mood)}`)}</span>
              </button>
            )
          })}
        </div>
      </section>
      <section className="fsec">
        {(['favourite', 'audio', 'photo'] as const).map((key) => (
          <div className="ftog" key={key}>
            <span className="fl2" id={`filter-${key}`}>
              <Icon name={{ favourite: 'starf', audio: 'mic', photo: 'photo' }[key] as IconName} />
              {t(`filters.${{ favourite: 'favourites', audio: 'audio', photo: 'photo' }[key]}`)}
            </span>
            <button
              type="button"
              className="toggle"
              role="switch"
              aria-checked={draft[key] === true}
              aria-labelledby={`filter-${key}`}
              onClick={() => {
                flip(key)
              }}
            />
          </div>
        ))}
      </section>
      <div className="actions">
        <button
          type="button"
          className="btn block"
          onClick={() => {
            onApply(draft)
            onClose()
          }}
        >
          {count === undefined ? t('filters.showLoading') : t('filters.show', { count })}
        </button>
        <button
          type="button"
          className="btn line block"
          onClick={() => {
            onApply({})
            onClose()
          }}
        >
          {t('filters.clear')}
        </button>
      </div>
      {picking ? (
        <DateDialog
          value={range[picking] ?? today}
          today={today}
          onCancel={() => {
            setPicking(null)
          }}
          onConfirm={(day) => {
            pickDay(picking, day)
          }}
        />
      ) : null}
    </>
  )
}
