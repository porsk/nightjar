import type { Language } from '@nightjar/shared'
import type { TFunction } from 'i18next'
import { dateFormat, numberFormat } from '../intl.ts'
import { formatTime } from '../format.ts'

/** "58 400" or "58,400". Groups four digits too, which Hungarian would not do by itself. */
export const formatCount = (value: number, language: Language) =>
  numberFormat(language, { useGrouping: 'always', maximumFractionDigits: 0 }).format(value)

/** "1,2" or "1.2". */
export const formatTimes = (value: number, language: Language) =>
  numberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)

/** Whole minutes of a length in milliseconds: at least 1 for anything above 0. */
export const wholeMinutes = (milliseconds: number) =>
  milliseconds > 0 ? Math.max(1, Math.round(milliseconds / 60_000)) : 0

/** "41 ó 20 p" or "38 perc" (short), "41 óra 20 perc" (long). */
export function formatMinutes(minutes: number, form: 'short' | 'long', t: TFunction) {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return t(`stats.duration.${form}Minutes`, { m: rest })
  if (rest === 0) return t(`stats.duration.${form}Hours`, { h: hours })
  return t(`stats.duration.${form}`, { h: hours, m: rest })
}

const dayNumber = (date: Date, timeZone: string) => {
  const parts = Object.fromEntries(
    dateFormat('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone })
      .formatToParts(date)
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<'year' | 'month' | 'day', number>
  return { year: parts.year, days: Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000 }
}

/** "ma, 8:12", "tegnap, 21:40", "október 30.", "2025. október 30." or the never-signed-in text. */
export function formatWhen(
  iso: string | null,
  now: Date,
  language: Language,
  timeZone: string,
  t: TFunction,
) {
  if (!iso) return t('stats.when.never')
  const date = new Date(iso)
  const then = dayNumber(date, timeZone)
  const today = dayNumber(now, timeZone)
  const time = formatTime(date, language, timeZone)
  if (then.days === today.days) return t('stats.when.today', { time })
  if (then.days === today.days - 1) return t('stats.when.yesterday', { time })
  return dateFormat(language, {
    ...(then.year === today.year ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric',
    timeZone,
  }).format(date)
}

/** "2026. március 14." or "March 14, 2026". */
export const formatLongDate = (iso: string, language: Language, timeZone: string) =>
  dateFormat(language, { year: 'numeric', month: 'long', day: 'numeric', timeZone }).format(
    new Date(iso),
  )
