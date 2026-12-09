import type { DemoAdmin, DemoGuestRow, Language } from '@nightjar/shared'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { demoAdminQuery, demoGuestsQuery } from '../api.ts'
import { dateFormat } from '../intl.ts'
import { formatCount, formatMinutes, formatTimes, wholeMinutes } from '../stats/format.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { ErrorNotice } from './error-notice.tsx'
import { Icon } from './icon.tsx'
import { Bar, Skeleton } from './loading.tsx'

const minuteMs = 60_000

const percentOf = (value: number, max: number) => (max > 0 ? Math.round((value / max) * 100) : 0)

function Tile({
  value,
  of,
  label,
  sub,
  percent,
}: {
  value: string
  of?: string
  label: string
  sub?: string
  percent?: number
}) {
  const { t } = useTranslation()
  const filled = Math.min(100, percent ?? 0)
  return (
    <div className="tile">
      <b>
        {value}
        {of ? <span className="of"> / {of}</span> : null}
      </b>
      <span className="l">{label}</span>
      {sub ? <small>{sub}</small> : null}
      {percent === undefined ? null : (
        <div
          className="progress"
          role="progressbar"
          aria-label={label}
          aria-valuetext={t('demo.admin.meter', { value, max: of })}
          aria-valuenow={filled}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <i style={{ width: `${String(filled)}%` }} />
        </div>
      )}
    </div>
  )
}

function TodayTiles({ data, count }: { data: DemoAdmin['today']; count: (n: number) => string }) {
  const { t } = useTranslation()
  return (
    <div className="tiles">
      <Tile
        value={count(data.guests)}
        of={count(data.guestCap)}
        label={t('demo.admin.newGuests')}
        percent={percentOf(data.guests, data.guestCap)}
      />
      <Tile
        value={count(data.liveGuests)}
        label={t('demo.admin.liveGuests')}
        sub={t('demo.admin.liveGuestsHint')}
      />
      <Tile
        value={count(Math.round(data.transcribedMs / minuteMs))}
        of={count(Math.round(data.transcribeCapMs / minuteMs))}
        label={t('demo.admin.minutes')}
        percent={percentOf(data.transcribedMs, data.transcribeCapMs)}
      />
      <Tile
        value={count(data.blocked)}
        label={t('demo.admin.blocked')}
        sub={t('demo.admin.blockedHint')}
      />
    </div>
  )
}

function AllTimeTiles({
  data,
  language,
  count,
}: {
  data: DemoAdmin['allTime']
  language: Language
  count: (n: number) => string
}) {
  const { t } = useTranslation()
  const huPercent = percentOf(data.hu, data.guests)
  const enPercent = data.guests > 0 ? 100 - huPercent : 0
  const huText = `${formatCount(huPercent, language)}%`
  const enText = `${formatCount(enPercent, language)}%`
  return (
    <div className="tiles">
      <div className="tile hero">
        <b>{count(data.guests)}</b>
        <span className="l">{t('demo.admin.guests')}</span>
        <div
          className="vt"
          role="img"
          aria-label={t('demo.admin.languageSplit', { hu: huText, en: enText })}
        >
          <i style={{ width: `${String(huPercent)}%` }} />
          <i className="w" style={{ flex: 1 }} />
        </div>
        <div className="lgd" aria-hidden="true">
          <span>
            <i />
            {t('demo.admin.hungarian')} <b>{huText}</b>
          </span>
          <span>
            <i className="w" />
            {t('demo.admin.english')} <b>{enText}</b>
          </span>
        </div>
      </div>
      <Tile value={count(data.recordings)} label={t('demo.admin.recordings')} />
      <Tile
        value={formatMinutes(wholeMinutes(data.transcribedMs), 'short', t)}
        label={t('demo.admin.transcribed')}
      />
      <Tile value={count(data.textEntries)} label={t('demo.admin.textEntries')} />
      <Tile value={count(data.photos)} label={t('demo.admin.photos')} />
    </div>
  )
}

const shortDay = (day: string, language: Language) =>
  dateFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00Z`),
  )

function GuestsChart({
  days,
  cap,
  language,
}: {
  days: DemoAdmin['last90']
  cap: number
  language: Language
}) {
  const { t } = useTranslation()
  const top = Math.max(cap, ...days.map((day) => day.guests), 1) * 1.1
  const axis = [0, Math.floor(days.length / 3), Math.floor((days.length * 2) / 3)]
  const label = t('demo.admin.chartLabel', { count: days.length })
  return (
    <section className="chart" aria-labelledby="demo-chart" style={{ marginTop: 26 }}>
      <h3 id="demo-chart">{t('demo.admin.chartTitle')}</h3>
      <p className="cs">{t('demo.admin.chartHint', { cap })}</p>
      <div className="bars90" role="img" aria-label={label}>
        <div className="capl" style={{ bottom: `${String((cap / top) * 100)}%` }}>
          <span>{cap}</span>
        </div>
        {days.map((day) => (
          <i
            key={day.day}
            className={cap > 0 && day.guests >= cap ? 'full' : undefined}
            style={{ height: `${String((day.guests / top) * 100)}%` }}
          />
        ))}
      </div>
      <div className="axis" aria-hidden="true">
        {axis.map((index) => (
          <span key={index}>{days[index] ? shortDay(days[index].day, language) : ''}</span>
        ))}
        <span>{t('demo.admin.today')}</span>
      </div>
      <table className="visually-hidden">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{t('demo.admin.day')}</th>
            <th scope="col">{t('demo.admin.guests')}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <th scope="row">{day.day}</th>
              <td>{day.guests}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function DemoSkeleton() {
  return (
    <Skeleton when>
      <Bar width="60%" className="skline" />
      <Bar height={96} className="skline" />
      <Bar height={96} className="skline" />
    </Skeleton>
  )
}

function Overview({ onGuests }: { onGuests: () => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const result = useQuery({ ...demoAdminQuery, refetchOnMount: 'always' })
  const data = result.data
  const count = (value: number) => formatCount(value, language)

  if (result.isError) return <ErrorNotice />
  if (!data) return <DemoSkeleton />
  return (
    <>
      <div className="uhead">
        <p>{t('demo.admin.intro')}</p>
        <button type="button" className="btn sm" onClick={onGuests}>
          <Icon name="users" />
          {t('demo.admin.guestsButton')}
        </button>
      </div>
      <h2 className="sec">{t('demo.admin.todayTitle')}</h2>
      <TodayTiles data={data.today} count={count} />
      <h2 className="sec" style={{ marginTop: 26 }}>
        {t('demo.admin.allTimeTitle')}
      </h2>
      <AllTimeTiles data={data.allTime} language={language} count={count} />
      <GuestsChart days={data.last90} cap={data.today.guestCap} language={language} />
      <p className="privnote">
        <Icon name="lock" />
        <span>{t('demo.admin.privacy')}</span>
      </p>
    </>
  )
}

function guestFields(guest: DemoGuestRow, language: Language, t: TFunction) {
  const created = Math.max(
    0,
    Math.floor((Date.now() - new Date(guest.createdAt).getTime()) / minuteMs),
  )
  const expires = Math.max(
    0,
    Math.ceil((new Date(guest.expiresAt).getTime() - Date.now()) / minuteMs),
  )
  return {
    name: t('demo.admin.guestCode', { code: guest.code }),
    language: guest.language.toUpperCase(),
    created:
      created < 60
        ? t('demo.admin.agoMinutes', { count: created })
        : t('demo.admin.agoHours', { count: Math.floor(created / 60) }),
    expires: formatMinutes(expires, 'short', t),
    entries: formatCount(guest.entries, language),
    recordings: formatCount(guest.recordings, language),
    minutes: formatTimes(guest.recordedMs / minuteMs, language),
    photos: formatCount(guest.photos, language),
  }
}

const columns = [
  'name',
  'language',
  'created',
  'expires',
  'entries',
  'recordings',
  'minutes',
  'photos',
] as const
const numberColumns: readonly string[] = ['entries', 'recordings', 'minutes', 'photos']

function GuestTable({ guests, language }: { guests: DemoGuestRow[]; language: Language }) {
  const { t } = useTranslation()
  return (
    <div role="table" aria-label={t('demo.admin.guestsButton')}>
      <div className="gl-h" role="row">
        {columns.map((column) => (
          <span
            key={column}
            role="columnheader"
            className={numberColumns.includes(column) ? 'r' : undefined}
          >
            {t(`demo.admin.list.${column}`)}
          </span>
        ))}
      </div>
      {guests.map((guest) => {
        const row = guestFields(guest, language, t)
        return (
          <div key={guest.code} className="gl-r" role="row">
            {columns.map((column) => (
              <span
                key={column}
                role="cell"
                className={
                  column === 'name'
                    ? 'nm'
                    : numberColumns.includes(column)
                      ? 'r'
                      : column === 'language'
                        ? undefined
                        : 'mu'
                }
              >
                {column === 'language' ? <span className="role">{row.language}</span> : row[column]}
              </span>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function GuestRows({ guests, language }: { guests: DemoGuestRow[]; language: Language }) {
  const { t } = useTranslation()
  return (
    <div role="list" aria-label={t('demo.admin.guestsButton')}>
      {guests.map((guest) => {
        const row = guestFields(guest, language, t)
        return (
          <div key={guest.code} className="gl-m" role="listitem">
            <div className="l1">
              <span>{row.name}</span>
              <span className="role">{row.language}</span>
            </div>
            <div className="l2">
              {t('demo.admin.list.age', { created: row.created, expires: row.expires })}
            </div>
            <div className="l3">
              {t('demo.admin.list.counts', {
                entries: row.entries,
                recordings: row.recordings,
                minutes: row.minutes,
                photos: row.photos,
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function GuestList({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const wide = useMediaQuery('(min-width: 900px)')
  const result = useQuery({ ...demoGuestsQuery, refetchOnMount: 'always' })
  const guests = result.data

  return (
    <>
      <div className="topbar backrow">
        <button type="button" className="back" onClick={onBack}>
          <Icon name="back" />
          {t('demo.admin.back')}
        </button>
      </div>
      <h1 className="title" style={{ marginBottom: 6 }}>
        {t('demo.admin.guestsButton')}
      </h1>
      {result.isError ? <ErrorNotice /> : null}
      {!guests && !result.isError ? <DemoSkeleton /> : null}
      {guests ? (
        <>
          <p className="stlead">{t('demo.admin.list.lead', { count: guests.length })}</p>
          {guests.length === 0 ? (
            <p className="hint" role="status">
              {t('demo.admin.list.empty')}
            </p>
          ) : (
            <div className="group glist">
              {wide ? (
                <GuestTable guests={guests} language={language} />
              ) : (
                <GuestRows guests={guests} language={language} />
              )}
            </div>
          )}
        </>
      ) : null}
    </>
  )
}

/** The admin's numbers for the public demo, and the list of live guests (counts only). */
export function DemoSettings() {
  const [listing, setListing] = useState(false)
  return listing ? (
    <GuestList
      onBack={() => {
        setListing(false)
      }}
    />
  ) : (
    <Overview
      onGuests={() => {
        setListing(true)
      }}
    />
  )
}
