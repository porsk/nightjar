import type { Language, Me } from '@nightjar/shared'
import type { OwnStats } from '@nightjar/shared/stats'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ownStatsQuery, transcriptionAvailabilityQuery } from '../api.ts'
import {
  audioToGo,
  bookProgress,
  booksFor,
  roundAudioMinutes,
  roundBookWords,
  wordsToGo,
  type Measure,
} from '../stats/books.ts'
import {
  formatCount,
  formatLongDate,
  formatMinutes,
  formatTimes,
  formatWhen,
  wholeMinutes,
} from '../stats/format.ts'
import { ErrorNotice } from './error-notice.tsx'
import { Icon } from './icon.tsx'
import { Bar, Skeleton } from './loading.tsx'

interface Format {
  t: TFunction
  language: Language
  count: (value: number) => string
}

function AccountLines({ stats, me }: { stats: OwnStats; me: Me }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  return (
    <div className="group acct2">
      <div className="vrow">
        <span>{t('stats.memberSince')}</span>
        <span>
          {t('stats.since', { date: formatLongDate(stats.memberSince, language, me.timeZone) })}
        </span>
      </div>
      <div className="vrow">
        <span>{t('stats.lastSignIn')}</span>
        <span>{formatWhen(stats.lastSignInAt, new Date(), language, me.timeZone, t)}</span>
      </div>
    </div>
  )
}

function PrivacyNote() {
  const { t } = useTranslation()
  return (
    <p className="privnote">
      <Icon name="lock" />
      <span>{t('stats.privacy')}</span>
    </p>
  )
}

function Tile({
  value,
  label,
  sub,
  off = false,
}: {
  value: string
  label: string
  sub?: string
  off?: boolean
}) {
  return (
    <div className={off ? 'tile off' : 'tile'}>
      <b aria-hidden={off ? true : undefined}>{value}</b>
      <span className="l">{label}</span>
      {sub ? <small>{sub}</small> : null}
    </div>
  )
}

function HeroTile({ stats, format }: { stats: OwnStats; format: Format }) {
  const { t, count } = format
  const voicePercent = stats.entries ? Math.round((stats.voiceEntries / stats.entries) * 100) : 0
  return (
    <div className="tile hero">
      <b>{count(stats.entries)}</b>
      <span className="l">{t('stats.entries')}</span>
      <div
        className="vt"
        role="img"
        aria-label={t('stats.voiceWrittenLabel', {
          voice: count(stats.voiceEntries),
          written: count(stats.writtenEntries),
        })}
      >
        <i style={{ width: `${String(voicePercent)}%` }} />
        <i className="w" style={{ flex: 1 }} />
      </div>
      <div className="vtl" aria-hidden="true">
        <span>
          <Icon name="mic" />
          {t('stats.withVoice', { n: count(stats.voiceEntries) })}
        </span>
        <span>
          <Icon name="pen" />
          {t('stats.written', { n: count(stats.writtenEntries) })}
        </span>
      </div>
    </div>
  )
}

function Tiles({ stats, off, format }: { stats: OwnStats; off: boolean; format: Format }) {
  const { t, count } = format
  const spokenOff = off && stats.wordsSpoken === 0
  return (
    <div className="tiles">
      <HeroTile stats={stats} format={format} />
      <Tile value={count(stats.journals)} label={t('stats.journals')} />
      <Tile
        value={formatMinutes(wholeMinutes(stats.recordingMs), 'short', t)}
        label={t('stats.recorded')}
        sub={t('stats.recordings', { count: stats.recordings, n: count(stats.recordings) })}
      />
      <Tile value={count(stats.wordsWritten)} label={t('stats.wordsWritten')} />
      {spokenOff ? (
        <Tile off value="–" label={t('stats.wordsSpoken')} sub={t('stats.transcriptionOff')} />
      ) : (
        <Tile
          value={count(stats.wordsSpoken)}
          label={t('stats.wordsSpoken')}
          sub={t('stats.fromTranscripts')}
        />
      )}
      <Tile value={count(stats.photos)} label={t('stats.photos')} />
      <Tile value={count(stats.favourites)} label={t('stats.favourites')} />
    </div>
  )
}

function BookCard({ measure, total, format }: { measure: Measure; total: number; format: Format }) {
  const { t, language, count } = format
  const sound = measure === 'audioMinutes'
  const books = booksFor(language, measure)
  const { passed, next, pastAll } = bookProgress(total, books)
  const titleOf = (title: string) => (sound ? t('stats.books.audiobook', { title }) : title)
  const passedId = `passed-${measure}`

  const size = (length: number) =>
    sound
      ? t('stats.books.aboutTime', {
          time: formatMinutes(roundAudioMinutes(length), 'long', t),
        })
      : t('stats.books.aboutWords', { n: count(roundBookWords(length)) })

  const toGo = (remaining: number) => {
    if (!sound) return t('stats.books.wordsToGo', { n: count(wordsToGo(remaining)) })
    const left = audioToGo(remaining)
    const time =
      left.hours === undefined
        ? t('stats.duration.longMinutes', { m: left.minutes })
        : t('stats.duration.longHours', { h: left.hours })
    return t('stats.books.timeToGo', { time })
  }

  return (
    <div className="lad">
      <h3>
        <Icon name={sound ? 'wave' : 'text'} />
        {t(sound ? 'stats.books.inSound' : 'stats.books.inWords')}
        <span className="tot">
          {sound
            ? formatMinutes(total, 'short', t)
            : t('stats.books.words', { count: total, n: count(total) })}
        </span>
      </h3>
      {passed.length > 0 ? (
        <>
          <p className="pl3" id={passedId}>
            {t(sound ? 'stats.books.passedSound' : 'stats.books.passedWords')}
          </p>
          <ul className="passed" aria-labelledby={passedId}>
            {passed.map((book) => (
              <li key={book.title} className="pb">
                <Icon name="check" />
                {book.title}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {next ? (
        <>
          <div className="nx">
            <b>
              <small>{t('stats.books.next')}</small>
              {titleOf(next.book.title)}
            </b>
            <span className="p">{`${String(next.percent)}%`}</span>
          </div>
          <div
            className="progress"
            role="progressbar"
            aria-label={titleOf(next.book.title)}
            aria-valuenow={next.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: `${String(next.percent)}%` }} />
          </div>
          <p className="nxs">
            {size(next.book.length)} · {toGo(next.remaining)}
          </p>
        </>
      ) : pastAll ? (
        <p className="done2">
          <Icon name="starf" />
          <span>
            {t('stats.books.pastAll', {
              times: formatTimes(pastAll.times, language),
              title: titleOf(pastAll.book.title),
            })}
          </span>
        </p>
      ) : null}
    </div>
  )
}

function Books({ stats, off, format }: { stats: OwnStats; off: boolean; format: Format }) {
  const { t } = format
  const hintOff = off && stats.wordsSpoken === 0
  return (
    <section className="stsec" aria-labelledby="stats-books">
      <h2 className="sec" id="stats-books">
        {t('stats.books.title')}
      </h2>
      <p className="hint">{t(hintOff ? 'stats.books.hintOff' : 'stats.books.hint')}</p>
      <BookCard measure="words" total={stats.wordsWritten + stats.wordsSpoken} format={format} />
      {stats.recordingMs > 0 ? (
        <BookCard measure="audioMinutes" total={wholeMinutes(stats.recordingMs)} format={format} />
      ) : null}
    </section>
  )
}

function EmptyStats({ format }: { format: Format }) {
  const { t, language, count } = format
  const first = booksFor(language, 'words')[0]
  return (
    <div className="empty" role="status">
      <Icon name="book" />
      <h2>{t('stats.empty.title')}</h2>
      <p>{t('stats.empty.text')}</p>
      {first ? (
        <p className="hint" style={{ marginTop: 14 }}>
          {t('stats.empty.firstBook', {
            title: first.title,
            size: t('stats.books.aboutWords', { n: count(roundBookWords(first.length)) }),
          })}
        </p>
      ) : null}
    </div>
  )
}

function StatsSkeleton() {
  return (
    <Skeleton when>
      <Bar width="60%" className="skline" />
      <Bar height={96} className="skline" />
      <Bar height={96} className="skline" />
    </Skeleton>
  )
}

export function StatsSettings({ me }: { me: Me }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const result = useQuery({ ...ownStatsQuery, refetchOnMount: 'always' })
  const availability = useQuery(transcriptionAvailabilityQuery).data
  const stats = result.data
  const format: Format = { t, language, count: (value) => formatCount(value, language) }

  if (result.isError) return <ErrorNotice />
  if (!stats) return <StatsSkeleton />

  const off = availability?.state === 'off'
  return (
    <>
      {stats.entries > 0 ? <p className="stlead">{t('stats.lead')}</p> : null}
      <AccountLines stats={stats} me={me} />
      {stats.entries === 0 ? (
        <EmptyStats format={format} />
      ) : (
        <>
          <h2 className="sec">{t('stats.inNumbers')}</h2>
          <Tiles stats={stats} off={off} format={format} />
          <Books stats={stats} off={off} format={format} />
        </>
      )}
      <PrivacyNote />
    </>
  )
}
