import { todayIn, type Mood } from '@nightjar/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { findMatches } from '@nightjar/shared/search-match'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import {
  ApiError,
  deleteEntry,
  entryQuery,
  entryPhotosQuery,
  entryRecordingsQuery,
  meQuery,
  updateEntry,
} from '../api.ts'
import { useLimitGate } from '../components/demo-limits.tsx'
import { DateDialog } from '../components/date-dialog.tsx'
import { DeleteDialog } from '../components/delete-dialog.tsx'
import { EntryMenu, MoveDialog } from '../components/entry-move.tsx'
import { Icon } from '../components/icon.tsx'
import { JournalMark } from '../components/journal-mark.tsx'
import { MoodFace } from '../components/mood-face.tsx'
import { MoodPicker } from '../components/mood-picker.tsx'
import { AddPhotoButton, PhotoSection } from '../components/photos.tsx'
import { Skeleton } from '../components/loading.tsx'
import { RecordingCard } from '../components/recording-card.tsx'
import { EntrySkeleton } from '../components/skeletons.tsx'
import { TimelineList } from '../components/timeline-list.tsx'
import { longDate } from '../dates.ts'
import { useJournals } from '../journals.ts'
import { highlightOf, hitAttribute, markHtml } from '../highlight.tsx'
import { renderMarkdown } from '../markdown.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { usePhotoQueue } from '../use-photo-queue.ts'
import { ErrorNotice } from '../components/error-notice.tsx'

export function EntryError({ error }: { error: unknown }) {
  const { t } = useTranslation()
  const notFound = error instanceof ApiError && error.status === 404
  return <ErrorNotice message={t(notFound ? 'error.entry_not_found' : 'error.generic')} />
}

/** The top bar and placeholder of an entry that is still on its way. */
function EntryLoading({ split }: { split: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="topbar entry-top" aria-hidden={split ? undefined : 'true'}>
        {split ? null : (
          <>
            <span className="back">
              <Icon name="back" />
              {t('common.back')}
            </span>
            <div>
              <span className="icbtn">
                <Icon name="star" />
              </span>
              <span className="icbtn">
                <Icon name="more" />
              </span>
            </div>
          </>
        )}
      </div>
      <h1 className="visually-hidden">{t('common.loading')}</h1>
      <Skeleton when>
        <EntrySkeleton />
      </Skeleton>
    </>
  )
}

function EntryView({ id, split }: { id: string; split: boolean }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const cameFromApp = location.key !== 'default'
  const askMood = (location.state as { askMood?: boolean } | null)?.askMood === true
  const queryClient = useQueryClient()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const entry = useQuery(entryQuery(id))
  const recordingsQuery = useQuery(entryRecordingsQuery(id))
  const recordings = recordingsQuery.data ?? []
  const journals = useJournals()
  const ensureEntry = useCallback(() => Promise.resolve(id), [id])
  const photoQueue = usePhotoQueue({ entryId: id, ensureEntry })
  const gate = useLimitGate()
  const [dialog, setDialog] = useState<'date' | 'delete' | 'move' | null>(null)
  const [starFailed, setStarFailed] = useState(false)
  const [dateFailed, setDateFailed] = useState(false)
  const [dateSaving, setDateSaving] = useState(false)
  // the state is cleared right after the first render, the note stays
  const [demoStopped] = useState(
    () => (location.state as { demoStopped?: boolean } | null)?.demoStopped === true,
  )
  const [moodCard, setMoodCard] = useState<'ask' | 'edit' | null>(askMood ? 'ask' : null)
  const [moodFailed, setMoodFailed] = useState(false)
  const highlight = highlightOf(location.state)
  const body = useMemo(
    () => markHtml(renderMarkdown(entry.data?.bodyMd ?? ''), highlight),
    [entry.data?.bodyMd, highlight],
  )
  const transcriptTexts = recordings.map((recording) => recording.transcript?.text ?? '').join('\n')
  const hasHits = useMemo(
    () =>
      body.hits > 0 ||
      (highlight !== undefined && findMatches(transcriptTexts, highlight).length > 0),
    [body.hits, transcriptTexts, highlight],
  )
  const scrolledFor = useRef<string | null>(null)
  const photosLoaded = !useQuery(entryPhotosQuery(id)).isPending
  const ready = entry.isSuccess && recordingsQuery.isSuccess && photosLoaded

  const clearHighlight = useCallback(() => {
    if (highlight) {
      void navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
    }
  }, [highlight, location.pathname, location.search, navigate])

  useEffect(() => {
    if (!highlight || !ready || scrolledFor.current === location.key) return
    scrolledFor.current = location.key
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    document
      .querySelector(`mark[${hitAttribute}]`)
      ?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
  }, [highlight, ready, location.key])

  useEffect(() => {
    if (askMood) {
      void navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
    }
  }, [askMood, location.pathname, location.search, navigate])

  if (!entry.data) {
    return entry.isError ? <EntryError error={entry.error} /> : <EntryLoading split={split} />
  }
  const { entryDate, mood, isFavourite, journalId } = entry.data
  const journal = journals.byId(journalId)
  const moodWord = mood ? t(`mood.values.${String(mood)}`) : ''
  const showMoodCard = moodCard === 'edit' || (moodCard === 'ask' && mood === null)

  const changeMood = async (next: Mood | null) => {
    setMoodFailed(false)
    try {
      queryClient.setQueryData(entryQuery(id).queryKey, await updateEntry(id, { mood: next }))
      setMoodCard(null)
      await queryClient.invalidateQueries({ queryKey: ['timeline'] })
    } catch {
      setMoodFailed(true)
    }
  }

  const toggleStar = async () => {
    const key = entryQuery(id).queryKey
    const before = entry.data
    setStarFailed(false)
    queryClient.setQueryData(key, { ...before, isFavourite: !before.isFavourite })
    try {
      queryClient.setQueryData(key, await updateEntry(id, { isFavourite: !before.isFavourite }))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['timeline'] }),
        queryClient.invalidateQueries({ queryKey: ['search'] }),
      ])
    } catch {
      queryClient.setQueryData(key, before)
      setStarFailed(true)
    }
  }

  const changeDate = async (day: string) => {
    setDateFailed(false)
    setDateSaving(true)
    try {
      queryClient.setQueryData(entryQuery(id).queryKey, await updateEntry(id, { entryDate: day }))
      setDialog(null)
      await queryClient.invalidateQueries({ queryKey: ['timeline'] })
    } catch {
      setDialog(null)
      setDateFailed(true)
    } finally {
      setDateSaving(false)
    }
  }

  const remove = async () => {
    await deleteEntry(id)
    queryClient.removeQueries({ queryKey: entryQuery(id).queryKey })
    await queryClient.invalidateQueries({ queryKey: ['timeline'] })
    await queryClient.invalidateQueries({ queryKey: ['prompt'] })
    await navigate('/', { replace: true })
  }

  return (
    <>
      <div className="topbar entry-top">
        <Link
          to="/timeline"
          state={{ restoreScroll: true }}
          className="back"
          onClick={(event) => {
            if (!cameFromApp) return
            event.preventDefault()
            void navigate(-1)
          }}
        >
          <Icon name="back" />
          {t('common.back')}
        </Link>
        <div>
          <button
            type="button"
            className="icbtn star"
            aria-pressed={isFavourite}
            aria-label={t('favourite.label')}
            onClick={() => void toggleStar()}
          >
            <Icon name={isFavourite ? 'starf' : 'star'} />
          </button>
          <Link
            to={`/entries/${id}/edit`}
            className="icbtn"
            aria-label={t('entry.edit')}
            onClick={clearHighlight}
          >
            <Icon name="pen" />
          </Link>
          <button
            type="button"
            className="icbtn del"
            aria-label={t('entry.delete')}
            onClick={() => {
              setDialog('delete')
            }}
          >
            <Icon name="trash" />
          </button>
          {journals.multiple && journal ? (
            <EntryMenu
              journalName={journal.name}
              onMove={() => {
                setDialog('move')
              }}
            />
          ) : null}
        </div>
      </div>
      {starFailed ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t('error.generic')}</span>
        </div>
      ) : null}
      {journals.multiple && journal ? (
        <p className="jline">
          <JournalMark journal={journal} />
          <span>
            <span className="visually-hidden">{t('journal.prefix')} </span>
            {journal.name}
          </span>
        </p>
      ) : null}
      {highlight && hasHits ? (
        <div className="active hl-chip">
          <span className="tg fc2">
            <span className="fcl">
              <Icon name="search" />
              <span className="hlw">{t('entry.highlight.label', { words: highlight.trim() })}</span>
            </span>
            <button
              type="button"
              className="rm"
              aria-label={t('entry.highlight.clear')}
              onClick={clearHighlight}
            >
              <Icon name="x" />
            </button>
          </span>
        </div>
      ) : null}
      <h1 className="entry-date">{longDate(entryDate, i18n.language)}</h1>
      <div className="chips">
        <button
          type="button"
          className="chip"
          onClick={() => {
            setDialog('date')
          }}
        >
          <Icon name="cal" />
          {t('entry.changeDate')}
        </button>
        <button
          type="button"
          className={mood ? 'chip' : 'chip addm'}
          aria-label={mood ? t('mood.chipLabel', { mood: moodWord }) : t('mood.addLabel')}
          onClick={() => {
            setMoodFailed(false)
            setMoodCard('edit')
          }}
        >
          {mood ? <MoodFace value={mood} look="tint" /> : <Icon name="plus" />}
          {mood ? moodWord : t('mood.add')}
        </button>
      </div>
      {showMoodCard ? (
        <section className="mprompt" aria-labelledby="mood-card-title">
          <div className="mp-h">
            <h2 id="mood-card-title">{t(moodCard === 'ask' ? 'mood.ask' : 'mood.label')}</h2>
            <button
              type="button"
              className="btn text"
              onClick={() => {
                setMoodCard(null)
              }}
            >
              {t(moodCard === 'ask' ? 'mood.notNow' : 'mood.close')}
            </button>
          </div>
          <MoodPicker name="entry-mood" value={mood} onChange={(next) => void changeMood(next)} />
          {moodFailed ? (
            <div className="alert" role="alert">
              <Icon name="alert" />
              <span>{t('error.generic')}</span>
            </div>
          ) : null}
        </section>
      ) : null}
      {dateFailed ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t('error.generic')}</span>
        </div>
      ) : null}
      {entry.data.promptText ? (
        <p className="pask">
          <Icon name="bulb" />
          <span>
            <span className="visually-hidden">{t('prompt.entryLabel')}</span>
            {entry.data.promptText}
          </span>
        </p>
      ) : null}
      <div
        className="body-text md"
        data-testid="entry-body"
        dangerouslySetInnerHTML={{ __html: body.html }}
      />
      <PhotoSection queue={photoQueue} variant="entry" />
      {recordings.length > 0 ? (
        <>
          <div className="lab">{t('entry.recordings')}</div>
          {recordings.map((recording) => (
            <RecordingCard
              key={recording.id}
              recording={recording}
              highlight={highlight}
              onEditStart={clearHighlight}
            />
          ))}
        </>
      ) : null}
      {demoStopped ? (
        <div className="lim" role="status">
          <Icon name="info" />
          <div>
            <b>{t('demo.recorder.stopped')}</b>
            <p>{t('demo.recorder.stoppedText')}</p>
          </div>
        </div>
      ) : null}
      <div className="addrow">
        <Link className="add" to={`/record?entry=${id}`} onClick={gate.guard('recordings')}>
          <Icon name="mic" />
          {t('entry.recordAnother')}
        </Link>
        <Link className="add" to={`/upload?entry=${id}`} onClick={gate.guard('recordings')}>
          <Icon name="upload" />
          {t('entry.uploadAnother')}
        </Link>
        {photoQueue.photos.length === 0 && photoQueue.queue.length === 0 ? (
          <AddPhotoButton queue={photoQueue} />
        ) : null}
      </div>
      {gate.notice}
      {dialog === 'date' ? (
        <DateDialog
          value={entryDate}
          today={todayIn(timeZone, new Date())}
          busy={dateSaving}
          onCancel={() => {
            setDialog(null)
          }}
          onConfirm={(day) => void changeDate(day)}
        />
      ) : null}
      {dialog === 'move' ? (
        <MoveDialog
          entryId={id}
          currentId={journalId}
          onClose={() => {
            setDialog(null)
          }}
        />
      ) : null}
      {dialog === 'delete' ? (
        <DeleteDialog
          recordings={recordings.length}
          photos={photoQueue.photos.length}
          onCancel={() => {
            setDialog(null)
          }}
          onConfirm={remove}
        />
      ) : null}
    </>
  )
}

export function EntryPage() {
  const { id = '' } = useParams()
  const sideBySide = useMediaQuery('(min-width: 1024px)')
  // the reading pane renders first, the long list beside it right after, so opening an entry never waits for it
  const listReady = useDeferredValue(true, false)
  if (!sideBySide) return <EntryView id={id} split={false} />
  return (
    <div className="split">
      {listReady ? <TimelineList variant="row" currentId={id} /> : <div className="list" />}
      <article className="read">
        <div className="read-in">
          <EntryView id={id} split />
        </div>
      </article>
    </div>
  )
}
