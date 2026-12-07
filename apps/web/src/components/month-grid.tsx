import type { CalendarDay } from '@nightjar/shared/calendar'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { monthCells } from '../calendar.ts'
import { dayName, monthTitle, shiftMonth, weekdayNames } from '../dates.ts'
import { Icon } from './icon.tsx'
import { MonthPicker } from './month-picker.tsx'
import { MoodFace } from './mood-face.tsx'

interface MonthGridProps {
  month: string
  today: string
  language: string
  /** The days with entries. Undefined while the month loads. */
  days: Map<string, CalendarDay> | undefined
  /** Draw bars where the marks will be. */
  loading: boolean
  picked: string | undefined
  /** Whether the month has any entry, for the legend. */
  hasMarks: boolean
  journal: string | undefined
  onPick: (day: string) => void
  onMonth: (month: string) => void
  onToday: () => void
}

export function MonthGrid({
  month,
  today,
  language,
  days,
  loading,
  picked,
  hasMarks,
  journal,
  onPick,
  onMonth,
  onToday,
}: MonthGridProps) {
  const { t } = useTranslation()
  const [picking, setPicking] = useState(false)
  const title = useRef<HTMLButtonElement>(null)
  const { blanks, days: cells } = monthCells(month)
  const current = today.slice(0, 7)
  const onCurrent = month === current
  const heading = monthTitle(month, language)

  const nameOf = (day: string) => {
    const date = dayName(day, language)
    const info = days?.get(day)
    if (day > today || !days) return date
    const entries = info ? t('calendar.entries', { count: info.entries }) : t('calendar.noEntries')
    const mood = info?.mood
      ? t('calendar.dayMood', { mood: t(`mood.values.${String(info.mood)}`) })
      : ''
    return [date, entries, mood].filter(Boolean).join(', ')
  }

  const mark = (day: string) => {
    if (day > today) return null
    if (loading) return <span className="skb skdot" aria-hidden="true" />
    const info = days?.get(day)
    if (!info) return null
    return info.mood ? <MoodFace value={info.mood} look="tint" /> : <span className="cdot" />
  }

  return (
    <section className="mcal">
      <div className="mhead">
        <button
          type="button"
          className="icbtn"
          aria-label={t('calendar.prevMonth')}
          onClick={() => {
            onMonth(shiftMonth(month, -1))
          }}
        >
          <Icon name="back" />
        </button>
        <span className="jwrap">
          <button
            ref={title}
            type="button"
            className="mt"
            aria-haspopup="dialog"
            aria-expanded={picking}
            onClick={() => {
              setPicking(!picking)
            }}
          >
            {heading}
            <Icon name="down" />
          </button>
          {picking ? (
            <MonthPicker
              month={month}
              today={today}
              language={language}
              journal={journal}
              trigger={title}
              onPick={(next) => {
                setPicking(false)
                title.current?.focus()
                onMonth(next)
              }}
              onToday={() => {
                setPicking(false)
                title.current?.focus()
                onToday()
              }}
              onClose={() => {
                setPicking(false)
              }}
            />
          ) : null}
        </span>
        <div className="nb">
          {onCurrent ? null : (
            <button type="button" className="btn text" onClick={onToday}>
              {t('calendar.today')}
            </button>
          )}
          <button
            type="button"
            className="icbtn"
            aria-label={t('calendar.nextMonth')}
            {...(onCurrent ? { 'aria-disabled': true } : {})}
            onClick={() => {
              if (!onCurrent) onMonth(shiftMonth(month, 1))
            }}
          >
            <Icon name="next" />
          </button>
        </div>
      </div>
      <div className="mgrid" role="group" aria-label={heading}>
        {weekdayNames(language).map((name, index) => (
          <span key={index} className="dow" aria-hidden="true">
            {name}
          </span>
        ))}
        {Array.from({ length: blanks }, (_, index) => (
          <span key={`blank-${String(index)}`} aria-hidden="true" />
        ))}
        {cells.map((day) => {
          const future = day > today
          const classes = ['dc', future ? 'fut' : '', day === today ? 'tdy' : '']
          return (
            <button
              key={day}
              type="button"
              className={classes.filter(Boolean).join(' ')}
              aria-pressed={day === picked}
              aria-label={nameOf(day)}
              {...(future ? { 'aria-disabled': true } : {})}
              onClick={() => {
                if (!future) onPick(day)
              }}
            >
              <span className="n" aria-hidden="true">
                {Number(day.slice(8))}
              </span>
              <span className="mk" aria-hidden="true">
                {mark(day)}
              </span>
            </button>
          )
        })}
      </div>
      {hasMarks ? (
        <p className="mleg">
          <span>
            <MoodFace value={3} look="tint" />
            {t('calendar.legend.mood')}
          </span>
          <span>
            <i className="cdot" />
            {t('calendar.legend.noMood')}
          </span>
        </p>
      ) : null}
    </section>
  )
}
