import { entryDateSchema, todayIn, type Entry, type Mood } from '@nightjar/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import {
  createEntry,
  deleteEntry,
  entryQuery,
  entryRecordingsQuery,
  meQuery,
  updateEntry,
} from '../api.ts'
import { DateDialog } from '../components/date-dialog.tsx'
import { DeleteDialog } from '../components/delete-dialog.tsx'
import { Icon } from '../components/icon.tsx'
import { JournalMark } from '../components/journal-mark.tsx'
import { JournalOptions } from '../components/journal-options.tsx'
import { PhotoSection } from '../components/photos.tsx'
import { Skeleton } from '../components/loading.tsx'
import { Panel } from '../components/panel.tsx'
import { WriterSkeleton } from '../components/skeletons.tsx'
import { MoodPicker } from '../components/mood-picker.tsx'
import { clockTime, dateLabel } from '../dates.ts'
import { useJournals } from '../journals.ts'
import { usePhotoQueue } from '../use-photo-queue.ts'
import { EntryError } from './entry.tsx'

const autosaveDelayMs = 1000

type Status = { kind: 'idle' } | { kind: 'saved'; time: string } | { kind: 'failed' }

export function WriterPage() {
  const { id } = useParams()
  const entry = useQuery({ ...entryQuery(id ?? ''), enabled: Boolean(id) })
  if (id && !entry.data) {
    return entry.isError ? <EntryError error={entry.error} /> : <WriterLoading />
  }
  return <Writer initial={entry.data} />
}

/** The top bar of the writer and a placeholder for the paper while an entry loads. */
function WriterLoading() {
  const { t } = useTranslation()
  return (
    <>
      <div className="wr-top" aria-hidden="true">
        <span className="back">
          <Icon name="back" />
          {t('common.back')}
        </span>
        <span className="btn sm">{t('writer.done')}</span>
      </div>
      <h1 className="visually-hidden">{t('common.loading')}</h1>
      <Skeleton when>
        <WriterSkeleton />
      </Skeleton>
    </>
  )
}

const questionOf = (state: unknown) => (state as { prompt?: string } | null)?.prompt

/** The day a new entry starts on: the `date` of the URL when it is a real day that is not in the future, else today. */
function wantedDay(date: string | null, today: string) {
  return date !== null && entryDateSchema.safeParse(date).success && date <= today ? date : today
}

function Writer({ initial }: { initial: Entry | undefined }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const today = todayIn(timeZone, new Date())

  const [isNew] = useState(!initial)
  const [text, setText] = useState(initial?.bodyMd ?? '')
  const [params] = useSearchParams()
  const [day, setDay] = useState(initial?.entryDate ?? wantedDay(params.get('date'), today))
  const [mood, setMood] = useState<Mood | null>(initial?.mood ?? null)
  const [question, setQuestion] = useState<string | null>(
    () => initial?.promptText ?? (initial ? null : questionOf(location.state)) ?? null,
  )
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [dialog, setDialog] = useState<'date' | 'delete' | null>(null)
  const journals = useJournals()
  const [pickedJournal, setPickedJournal] = useState<string>()
  const [picking, setPicking] = useState(false)
  const journalButton = useRef<HTMLButtonElement>(null)
  const journalId = pickedJournal ?? journals.newEntryJournalId
  const journal = journals.journals.find((candidate) => candidate.id === journalId)

  const entryId = useRef(initial?.id)
  const [currentId, setCurrentId] = useState(initial?.id)
  const latest = useRef({ text, day, mood, question })
  const journalRef = useRef(journalId)
  useEffect(() => {
    journalRef.current = journalId
  }, [journalId])
  const savedJournal = useRef(initial?.journalId)
  const saved = useRef({
    text: initial?.bodyMd,
    day: initial?.entryDate,
    mood: initial?.mood,
    question: initial?.promptText ?? null,
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const mounted = useRef(false)
  const deleted = useRef(false)
  const leaving = useRef(false)

  const persist = async (force = false): Promise<boolean> => {
    if (deleted.current) return true
    const draft = latest.current
    try {
      const id = entryId.current
      if (!id) {
        if (draft.text === '' && !force) return true
        const created = await createEntry({
          bodyMd: draft.text,
          entryDate: draft.day,
          ...(draft.mood === null ? {} : { mood: draft.mood }),
          ...(draft.question === null ? {} : { promptText: draft.question }),
          ...(journalRef.current ? { journalId: journalRef.current } : {}),
        })
        entryId.current = created.id
        setCurrentId(created.id)
        savedJournal.current = created.journalId
        queryClient.setQueryData(entryQuery(created.id).queryKey, created)
        if (mounted.current && !leaving.current)
          void navigate(`/entries/${created.id}/edit`, { replace: true })
      } else {
        const movedTo =
          isNew && journalRef.current && journalRef.current !== savedJournal.current
            ? journalRef.current
            : undefined
        const changes = {
          ...(movedTo ? { journalId: movedTo } : {}),
          ...(draft.text !== saved.current.text ? { bodyMd: draft.text } : {}),
          ...(draft.day !== saved.current.day ? { entryDate: draft.day } : {}),
          ...(draft.mood !== saved.current.mood ? { mood: draft.mood } : {}),
          ...(draft.question === null && saved.current.question !== null
            ? { promptText: null }
            : {}),
        }
        if (Object.keys(changes).length === 0) return true
        queryClient.setQueryData(entryQuery(id).queryKey, await updateEntry(id, changes))
        if (movedTo) savedJournal.current = movedTo
      }
      if (draft.question !== saved.current.question) {
        void queryClient.invalidateQueries({ queryKey: ['prompt'] })
      }
      saved.current = {
        text: draft.text,
        day: draft.day,
        mood: draft.mood,
        question: draft.question,
      }
      setStatus({ kind: 'saved', time: clockTime(new Date(), timeZone, i18n.language) })
      return true
    } catch {
      setStatus({ kind: 'failed' })
      return false
    }
  }

  const save = () => {
    const result = queue.current.then(() => persist())
    queue.current = result
    return result
  }

  /** The id of the entry, made first (with no text if need be) when the first photo comes before any text. */
  const ensureEntry = useCallback(async () => {
    const result = queue.current.then(() => persist(true))
    queue.current = result
    if (!(await result) || !entryId.current) throw new Error('the entry could not be saved')
    return entryId.current
    // persist only reads refs and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const photoQueue = usePhotoQueue({ entryId: currentId, ensureEntry })
  const recordingsOfEntry = useQuery({
    ...entryRecordingsQuery(currentId ?? ''),
    enabled: Boolean(currentId) && !isNew,
  }).data

  useEffect(() => {
    if (questionOf(location.state)) {
      void navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
    }
    // runs once: the question is kept in state, a reload starts without it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
      void save()
    }
    // runs once: the cleanup flushes what is still unsaved, through refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const change = (next: Partial<typeof latest.current>) => {
    latest.current = { ...latest.current, ...next }
    clearTimeout(timer.current)
    if (next.text !== undefined) timer.current = setTimeout(() => void save(), autosaveDelayMs)
    else if (entryId.current || next.question !== undefined) void save()
  }

  /** Saves and goes to the entry. Photos that are still uploading carry on there. */
  const finish = async () => {
    clearTimeout(timer.current)
    leaving.current = true
    const done = await save()
    leaving.current = false
    if (!done) return
    if (!entryId.current && photoQueue.queue.length > 0) {
      // photos are waiting for an entry that has no text yet: make it, so they have somewhere to go
      photoQueue.bind(await ensureEntry())
    }
    await navigate(entryId.current ? `/entries/${entryId.current}` : '/', { replace: true })
  }

  const remove = async () => {
    const id = entryId.current
    if (id) {
      await deleteEntry(id)
      queryClient.removeQueries({ queryKey: entryQuery(id).queryKey })
    }
    deleted.current = true
    await queryClient.invalidateQueries({ queryKey: ['timeline'] })
    await queryClient.invalidateQueries({ queryKey: ['prompt'] })
    await navigate('/', { replace: true })
  }

  return (
    <>
      <div className="wr-top">
        <button type="button" className="back" onClick={() => void finish()}>
          <Icon name="back" />
          {t('common.back')}
        </button>
        <button type="button" className="btn sm" onClick={() => void finish()}>
          {t('writer.done')}
        </button>
      </div>
      <h1 className="title wr-title">{t(isNew ? 'writer.newTitle' : 'writer.editTitle')}</h1>
      <div className="chips">
        <button
          type="button"
          className="chip"
          onClick={() => {
            setDialog('date')
          }}
        >
          <Icon name="cal" />
          {dateLabel(day, today, i18n.language, t)}
        </button>
        {isNew && journals.multiple && journal ? (
          <span className="jwrap">
            <button
              ref={journalButton}
              type="button"
              className="chip jc"
              aria-haspopup="dialog"
              aria-expanded={picking}
              aria-label={t('journal.pickerLabel', { name: journal.name })}
              onClick={() => {
                setPicking(!picking)
              }}
            >
              <JournalMark journal={journal} />
              <span className="cn">{journal.name}</span>
              <Icon name="down" />
            </button>
            {picking ? (
              <Panel
                title={t('journal.label')}
                trigger={journalButton}
                onClose={() => {
                  setPicking(false)
                }}
              >
                <JournalOptions
                  label={t('journal.label')}
                  journals={journals.journals}
                  value={journal.id}
                  onPick={(id) => {
                    setPickedJournal(id)
                    journalRef.current = id
                    change({})
                    setPicking(false)
                  }}
                />
              </Panel>
            ) : null}
          </span>
        ) : null}
      </div>
      {question === null ? null : (
        <div className="pline">
          <Icon name="bulb" />
          <p>
            <small>{t('prompt.today')}</small>
            {question}
          </p>
          <button
            type="button"
            className="icbtn"
            aria-label={t('prompt.remove')}
            onClick={() => {
              setQuestion(null)
              change({ question: null })
            }}
          >
            <Icon name="x" />
          </button>
        </div>
      )}
      <textarea
        className="paper"
        aria-label={t('writer.textLabel')}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          change({ text: event.target.value })
        }}
      />
      <div className="wr-foot">
        {status.kind === 'failed' ? (
          <span className="saved failed" role="alert">
            <Icon name="alert" />
            {t('writer.saveFailed')}
            <button type="button" className="btn text" onClick={() => void save()}>
              {t('common.retry')}
            </button>
          </span>
        ) : (
          <span className="saved" role="status">
            {status.kind === 'saved' ? (
              <>
                <Icon name="check" />
                {t('writer.savedAt', { time: status.time })}
              </>
            ) : null}
          </span>
        )}
        <span className="saved">{t('writer.markdownHint')}</span>
      </div>
      <PhotoSection queue={photoQueue} variant="writer" />
      <section className="moodbox" aria-labelledby="writer-mood-label">
        <div className="mlab" id="writer-mood-label">
          {t('mood.label')} <span>{t('mood.optional')}</span>
        </div>
        <MoodPicker
          name="writer-mood"
          value={mood}
          onChange={(next) => {
            setMood(next)
            change({ mood: next })
          }}
        />
      </section>
      {isNew ? null : (
        <div className="actions">
          <button
            type="button"
            className="btn dangerline block"
            onClick={() => {
              setDialog('delete')
            }}
          >
            <Icon name="trash" />
            {t('entry.deleteEntry')}
          </button>
        </div>
      )}
      {dialog === 'date' ? (
        <DateDialog
          value={day}
          today={today}
          onCancel={() => {
            setDialog(null)
          }}
          onConfirm={(picked) => {
            setDialog(null)
            setDay(picked)
            change({ day: picked })
          }}
        />
      ) : null}
      {dialog === 'delete' ? (
        <DeleteDialog
          recordings={recordingsOfEntry?.length ?? 0}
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
