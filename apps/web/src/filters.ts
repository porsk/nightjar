import { entryDateSchema, todayIn, type EntryFilters, type Mood } from '@nightjar/shared'
import { presetRange, type DatePreset } from '@nightjar/shared/filters'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { meQuery } from './api.ts'

/** What the page URL holds: a preset by name, or an own range, plus the other filters. */
export interface UrlFilters {
  when?: DatePreset | undefined
  from?: string | undefined
  to?: string | undefined
  mood?: Mood[] | undefined
  favourite?: boolean | undefined
  audio?: boolean | undefined
  photo?: boolean | undefined
}

const presets: DatePreset[] = ['week', 'month', 'year']
const isDay = (value: string | null): value is string =>
  value !== null && entryDateSchema.safeParse(value).success

/** Reads the URL and drops what is unknown or broken. */
export function readFilters(params: URLSearchParams): UrlFilters {
  const when = presets.find((preset) => preset === params.get('when'))
  const from = params.get('from')
  const to = params.get('to')
  const [low, high] =
    from !== null && to !== null && isDay(from) && isDay(to) && from > to ? [to, from] : [from, to]
  const mood = [
    ...new Set(
      (params.get('mood') ?? '')
        .split(',')
        .map(Number)
        .filter((value): value is Mood => Number.isInteger(value) && value >= 1 && value <= 5),
    ),
  ].sort()
  return {
    ...(when ? { when } : {}),
    ...(!when && isDay(low) ? { from: low } : {}),
    ...(!when && isDay(high) ? { to: high } : {}),
    ...(mood.length > 0 ? { mood } : {}),
    ...(params.get('fav') === '1' ? { favourite: true } : {}),
    ...(params.get('audio') === '1' ? { audio: true } : {}),
    ...(params.get('photo') === '1' ? { photo: true } : {}),
  }
}

export function writeFilters(filters: UrlFilters, base = new URLSearchParams()): URLSearchParams {
  const params = new URLSearchParams(base)
  for (const key of ['when', 'from', 'to', 'mood', 'fav', 'audio', 'photo']) params.delete(key)
  if (filters.when) params.set('when', filters.when)
  else {
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
  }
  if (filters.mood && filters.mood.length > 0) params.set('mood', filters.mood.join(','))
  if (filters.favourite) params.set('fav', '1')
  if (filters.audio) params.set('audio', '1')
  if (filters.photo) params.set('photo', '1')
  return params
}

/** The filters the API takes. A preset becomes its dates, counted from today. */
export function resolveFilters(filters: UrlFilters, timeZone: string, now: Date): EntryFilters {
  const range = filters.when ? presetRange(filters.when, timeZone, now) : filters
  return {
    ...(range.from ? { from: range.from } : {}),
    ...(range.to ? { to: range.to } : {}),
    ...(filters.mood && filters.mood.length > 0 ? { mood: filters.mood } : {}),
    ...(filters.favourite ? { favourite: true as const } : {}),
    ...(filters.audio ? { audio: true as const } : {}),
    ...(filters.photo ? { photo: true as const } : {}),
  }
}

export function without(filters: UrlFilters, keys: (keyof UrlFilters)[]): UrlFilters {
  return Object.fromEntries(
    Object.entries(filters).filter(([key]) => !(keys as string[]).includes(key)),
  )
}

/** The number of kinds of filter that are on: date, mood, favourites, recordings, photos. */
export const activeKinds = (filters: UrlFilters) =>
  Number(Boolean(filters.when ?? filters.from ?? filters.to)) +
  Number(Boolean(filters.mood && filters.mood.length > 0)) +
  Number(Boolean(filters.favourite)) +
  Number(Boolean(filters.audio)) +
  Number(Boolean(filters.photo))

/** The applied filters of Idővonal and Keresés, kept in the page URL. */
export function useFilters() {
  const [params, setParams] = useSearchParams()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const today = todayIn(timeZone, new Date())
  const url = useMemo(() => readFilters(params), [params])
  const api = useMemo(
    () => resolveFilters(url, timeZone, new Date()),
    // today is a key so a tab left open over midnight picks up the new week
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [url, timeZone, today],
  )
  return {
    url,
    api,
    today,
    timeZone,
    set: (next: UrlFilters) => {
      setParams((current) => writeFilters(next, current))
    },
    clear: () => {
      setParams((current) => writeFilters({}, current))
    },
  }
}
