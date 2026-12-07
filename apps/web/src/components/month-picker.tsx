import { useQuery } from '@tanstack/react-query'
import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { calendarYearQuery } from '../api.ts'
import { shortMonthName } from '../dates.ts'
import { Icon } from './icon.tsx'
import { Panel } from './panel.tsx'

interface MonthPickerProps {
  /** The month on screen, `YYYY-MM`. */
  month: string
  today: string
  language: string
  journal: string | undefined
  trigger: RefObject<HTMLElement | null>
  onPick: (month: string) => void
  onToday: () => void
  onClose: () => void
}

const pad = (value: number) => String(value).padStart(2, '0')

/** "Jump to a month": a year of months with how many entries each has. */
export function MonthPicker({
  month,
  today,
  language,
  journal,
  trigger,
  onPick,
  onToday,
  onClose,
}: MonthPickerProps) {
  const { t } = useTranslation()
  const [year, setYear] = useState(Number(month.slice(0, 4)))
  const counts = useQuery(calendarYearQuery(year, journal))
  const thisYear = Number(today.slice(0, 4))

  return (
    <Panel
      title={t('calendar.picker.title')}
      closeLabel={t('calendar.picker.close')}
      trigger={trigger}
      wide
      onClose={onClose}
    >
      <div className="yh">
        <button
          type="button"
          className="icbtn"
          aria-label={t('calendar.picker.prevYear')}
          onClick={() => {
            setYear(year - 1)
          }}
        >
          <Icon name="back" />
        </button>
        <span>{year}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('calendar.picker.nextYear')}
          {...(year >= thisYear ? { 'aria-disabled': true } : {})}
          onClick={() => {
            if (year < thisYear) setYear(year + 1)
          }}
        >
          <Icon name="next" />
        </button>
      </div>
      <div className="ygrid">
        {Array.from({ length: 12 }, (_, index) => {
          const value = `${String(year)}-${pad(index + 1)}`
          const future = value > today.slice(0, 7)
          const count = counts.data?.months[index]
          return (
            <button
              key={value}
              type="button"
              className="mpick"
              {...(value === month ? { 'aria-current': 'true' as const } : {})}
              {...(future ? { 'aria-disabled': true } : {})}
              onClick={() => {
                if (!future) onPick(value)
              }}
            >
              {shortMonthName(value, language)}
              <small>
                {future || count === undefined
                  ? ' '
                  : count > 0
                    ? t('calendar.entries', { count })
                    : t('calendar.noEntries')}
              </small>
            </button>
          )
        })}
      </div>
      {counts.isError ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t('error.generic')}</span>
        </div>
      ) : null}
      <div className="actions">
        <button type="button" className="btn line block" onClick={onToday}>
          {t('calendar.picker.back')}
        </button>
      </div>
    </Panel>
  )
}
