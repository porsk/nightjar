import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { rangeLabel } from '../dates.ts'
import { activeKinds, without } from '../filters.ts'
import type { useFilters } from '../filters.ts'
import { FilterSheet } from './filter-sheet.tsx'
import { Icon } from './icon.tsx'
import { JournalPill } from './journal-pill.tsx'
import { MoodFace } from './mood-face.tsx'
import { Panel } from './panel.tsx'

type Filters = ReturnType<typeof useFilters>

function Chip({
  icon,
  label,
  removeLabel,
  onRemove,
}: {
  icon: ReactNode
  label: string
  removeLabel: string
  onRemove: () => void
}) {
  const { t } = useTranslation()
  return (
    <span className="tg fc2">
      <span className="fcl">
        {icon}
        {label}
      </span>
      <button
        type="button"
        className="rm"
        aria-label={t('filters.remove', { label: removeLabel })}
        onClick={onRemove}
      >
        <Icon name="x" />
      </button>
    </span>
  )
}

/** One chip per kind of filter that is on, each with its ×, and "clear all". */
export function ActiveFilters({ filters }: { filters: Filters }) {
  const { t, i18n } = useTranslation()
  const { url, today } = filters
  if (activeKinds(url) === 0) return null
  const dateLabel = url.when
    ? t(`filters.presets.${url.when}`)
    : rangeLabel(url, today, i18n.language)
  return (
    <div className="active" role="group" aria-label={t('filters.active')}>
      {(url.when ?? url.from ?? url.to) ? (
        <Chip
          icon={<Icon name="cal" />}
          label={dateLabel}
          removeLabel={dateLabel}
          onRemove={() => {
            filters.set(without(url, ['when', 'from', 'to']))
          }}
        />
      ) : null}
      {url.mood ? (
        <Chip
          icon={url.mood.map((mood) => (
            <MoodFace key={mood} value={mood} look="tint" />
          ))}
          label={t('filters.chips.mood', {
            moods: url.mood.map((mood) => t(`mood.values.${String(mood)}`)).join(', '),
          })}
          removeLabel={t('filters.mood')}
          onRemove={() => {
            filters.set(without(url, ['mood']))
          }}
        />
      ) : null}
      {url.favourite ? (
        <Chip
          icon={<Icon name="starf" />}
          label={t('filters.chips.favourites')}
          removeLabel={t('filters.chips.favourites')}
          onRemove={() => {
            filters.set(without(url, ['favourite']))
          }}
        />
      ) : null}
      {url.audio ? (
        <Chip
          icon={<Icon name="mic" />}
          label={t('filters.chips.audio')}
          removeLabel={t('filters.chips.audio')}
          onRemove={() => {
            filters.set(without(url, ['audio']))
          }}
        />
      ) : null}
      {url.photo ? (
        <Chip
          icon={<Icon name="photo" />}
          label={t('filters.chips.photo')}
          removeLabel={t('filters.chips.photo')}
          onRemove={() => {
            filters.set(without(url, ['photo']))
          }}
        />
      ) : null}
      <button type="button" className="btn text" onClick={filters.clear}>
        {t('filters.clearAll')}
      </button>
    </div>
  )
}

/** The journal pill and the filter button, with the sheet behind it. */
export function FilterTools({ filters, terms = '' }: { filters: Filters; terms?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const kinds = activeKinds(filters.url)
  return (
    <div className="tools">
      <JournalPill />
      <span className="jwrap">
        <button
          ref={button}
          type="button"
          className="btn sm line"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
          }}
        >
          <Icon name="filter" />
          {t('filters.open')}
          {kinds > 0 ? (
            <span className="cnt">
              <span className="visually-hidden">{t('filters.activeCount', { count: kinds })}</span>
              <span aria-hidden="true">{kinds}</span>
            </span>
          ) : null}
        </button>
        {open ? (
          <Panel
            title={t('filters.open')}
            closeLabel={t('filters.close')}
            trigger={button}
            wide
            onClose={() => {
              setOpen(false)
            }}
          >
            <FilterSheet
              applied={filters.url}
              today={filters.today}
              timeZone={filters.timeZone}
              terms={terms}
              onApply={filters.set}
              onClose={() => {
                setOpen(false)
              }}
            />
          </Panel>
        ) : null}
      </span>
    </div>
  )
}
