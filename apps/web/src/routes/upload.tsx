import { todayIn, type EntryLanguage } from '@nightjar/shared'
import {
  maxRecordingMs,
  maxUploadBytes,
  uploadPartRange,
  type Upload,
} from '@nightjar/shared/recordings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { ApiError, meQuery } from '../api.ts'
import { useDemoStatus } from '../demo.ts'
import { useJournals } from '../journals.ts'
import { DateDialog } from '../components/date-dialog.tsx'
import { Icon } from '../components/icon.tsx'
import { Segmented } from '../components/segmented.tsx'
import { longDate } from '../dates.ts'
import { formatDuration, formatSize } from '../format.ts'
import {
  clearPendingUpload,
  readPendingUpload,
  writePendingUpload,
  type PendingUpload,
} from '../pending-upload.ts'
import { defaultUploadDay } from '../upload-date.ts'
import {
  discardUpload,
  fetchUpload,
  finishUpload,
  uploadAudio,
  UploadInterrupted,
} from '../upload-client.ts'

const hasMessage = (i18n: { exists: (key: string) => boolean }, code: string) =>
  i18n.exists(`error.${code}`) || i18n.exists(`demo.errors.${code}.title`)

const accepted = 'audio/*,.m4a,.aac,.mp3,.wav,.flac,.ogg,.opus,.webm'

type Phase = 'ready' | 'uploading' | 'cutoff' | 'finishing'

interface Resumable {
  record: PendingUpload
  upload: Upload
}

/** Reads the length of the file in the browser, so it can be shown before uploading. */
function useDuration(file: File | undefined) {
  const [probed, setProbed] = useState<{ file: File; seconds: number }>()
  useEffect(() => {
    if (!file) return undefined
    const url = URL.createObjectURL(file)
    const probe = new Audio()
    probe.preload = 'metadata'
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration)) setProbed({ file, seconds: probe.duration })
    }
    probe.src = url
    return () => {
      probe.onloadedmetadata = null
      URL.revokeObjectURL(url)
    }
  }, [file])
  return probed?.file === file ? probed?.seconds : undefined
}

export function UploadPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const entryId = params.get('entry') ?? undefined
  const me = useQuery(meQuery).data
  const demo = useDemoStatus()
  const { newEntryJournalId } = useJournals()
  const size = (bytes: number) => formatSize(bytes, i18n.language === 'hu' ? 'hu' : 'en')

  const picker = useRef<HTMLInputElement>(null)
  const abort = useRef<AbortController | undefined>(undefined)
  const uploadId = useRef<string | undefined>(undefined)
  const chosenAt = useRef(0)
  const dayTouched = useRef(false)
  const [file, setFile] = useState<File>()
  const [language, setLanguage] = useState<EntryLanguage>(me?.entryLanguage ?? 'en')
  const [day, setDay] = useState('')
  const [phase, setPhase] = useState<Phase>('ready')
  const [progress, setProgress] = useState({ done: 0, total: 1 })
  const [attempt, setAttempt] = useState(0)
  const [failure, setFailure] = useState<string>()
  const [expired, setExpired] = useState(false)
  const [wrongFile, setWrongFile] = useState(false)
  const [resume, setResume] = useState<Resumable>()
  const [finishing, setFinishing] = useState<PendingUpload>()
  const [pickingDay, setPickingDay] = useState(false)
  const seconds = useDuration(file)
  const timeZone = me?.timeZone ?? 'UTC'
  const today = todayIn(timeZone, new Date())
  const userId = me?.id

  useEffect(() => {
    if (!userId) return undefined
    const record = readPendingUpload(userId)
    if (!record) return undefined
    let cancelled = false
    fetchUpload(record.uploadId).then(
      (upload) => {
        if (cancelled) return
        if (upload.status === 'done' && upload.entryId) {
          clearPendingUpload(userId)
          void navigate(`/entries/${upload.entryId}`, { replace: true })
        } else if (upload.status === 'failed') {
          clearPendingUpload(userId)
          setFailure(upload.error ?? '')
        } else if (upload.status === 'joining' || upload.received.length === upload.partCount) {
          // the server has every part and is (or soon will be) finishing: no need to pick the file again
          setFinishing(record)
          finishUpload(record.uploadId).then(
            (result) => {
              if (cancelled) return
              clearPendingUpload(userId)
              void queryClient.invalidateQueries({ queryKey: ['entries', result.entryId] })
              void navigate(`/entries/${result.entryId}`, { replace: true })
            },
            (error: unknown) => {
              if (cancelled) return
              setFinishing(undefined)
              if (error instanceof UploadInterrupted) {
                setResume({ record, upload })
                return
              }
              clearPendingUpload(userId)
              setFailure(
                error instanceof ApiError && hasMessage(i18n, error.code) ? error.code : '',
              )
            },
          )
        } else {
          setResume({ record, upload })
        }
      },
      (error: unknown) => {
        if (cancelled || !(error instanceof ApiError) || error.status !== 404) return
        clearPendingUpload(userId)
        setExpired(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [userId, navigate, queryClient, i18n])

  const messageFor = (code: string) => {
    if (me?.guestExpiresAt && i18n.exists(`demo.errors.${code}.title`)) {
      return `${t(`demo.errors.${code}.title`)} ${t(`demo.errors.${code}.text`)}`
    }
    return i18n.exists(`error.${code}`) ? t(`error.${code}`) : t('error.generic')
  }

  const blocked =
    file && file.size > (demo?.limits.maxUploadBytes ?? maxUploadBytes)
      ? 'file_too_large'
      : seconds !== undefined && seconds * 1000 > (demo?.limits.maxRecordingMs ?? maxRecordingMs)
        ? 'recording_too_long'
        : undefined

  const choose = (picked: File | undefined) => {
    if (!picked) return
    if (resume) {
      const { record, upload } = resume
      if (picked.name !== record.name || picked.size !== record.size) {
        setWrongFile(true)
        return
      }
      setWrongFile(false)
      setFile(picked)
      setLanguage(record.language)
      setDay(record.entryDate ?? today)
      setResume(undefined)
      void run(picked, upload.id)
      return
    }
    setFile(picked)
    setFailure(undefined)
    setExpired(false)
    const modified = todayIn(timeZone, new Date(picked.lastModified))
    setDay(modified > today ? today : modified)
    dayTouched.current = false
    const mine = ++chosenAt.current
    void defaultUploadDay(picked, timeZone, new Date()).then((found) => {
      if (mine === chosenAt.current && !dayTouched.current) setDay(found)
    })
    setPhase('ready')
  }

  const leave = () => {
    if (location.key === 'default') void navigate('/', { replace: true })
    else void navigate(-1)
  }

  const forget = () => {
    if (userId) clearPendingUpload(userId)
    uploadId.current = undefined
  }

  const run = async (source: File, carryOn?: string) => {
    abort.current = new AbortController()
    uploadId.current = carryOn
    setPhase('uploading')
    setAttempt(0)
    setProgress({ done: 0, total: source.size })
    setFailure(undefined)
    try {
      const result = await uploadAudio(
        source,
        {
          language,
          entryId,
          entryDate: entryId ? undefined : day,
          journalId: entryId ? undefined : newEntryJournalId,
        },
        {
          uploadId: carryOn,
          signal: abort.current.signal,
          onProgress: (done, total) => {
            setProgress({ done, total })
          },
          onRetrying: setAttempt,
          onFinishing: () => {
            setPhase('finishing')
          },
          onCreated: (created) => {
            uploadId.current = created.id
            if (userId) {
              writePendingUpload(userId, {
                uploadId: created.id,
                name: source.name,
                size: source.size,
                language,
                entryDate: entryId ? undefined : day,
                entryId,
              })
            }
          },
        },
      )
      forget()
      void queryClient.invalidateQueries({ queryKey: ['entries', result.entryId] })
      await navigate(`/entries/${result.entryId}`, { replace: true })
    } catch (error) {
      if (error instanceof DOMException) return
      if (error instanceof UploadInterrupted) {
        setPhase('cutoff')
        return
      }
      forget()
      setPhase('ready')
      if (carryOn && error instanceof ApiError && error.code === 'upload_not_found') {
        setFile(undefined)
        setExpired(true)
        return
      }
      setFailure(error instanceof ApiError && hasMessage(i18n, error.code) ? error.code : '')
    }
  }

  const cancel = async () => {
    abort.current?.abort()
    const id = uploadId.current
    forget()
    setPhase('ready')
    setAttempt(0)
    if (id) await discardUpload(id)
  }

  const discardUnfinished = async () => {
    const id = resume?.upload.id
    forget()
    setResume(undefined)
    setWrongFile(false)
    if (id) await discardUpload(id)
  }

  const languages: { value: EntryLanguage; label: string }[] = [
    { value: 'hu', label: t('lang.hu') },
    { value: 'en', label: t('lang.en') },
    { value: 'auto', label: t('lang.auto') },
  ]
  const busy = phase !== 'ready'
  const fraction = progress.total > 0 ? progress.done / progress.total : 0
  const percent = Math.round(fraction * 100)
  const fullSize = file ? size(file.size) : ''
  const alertCode = failure ?? blocked
  const onServer = resume
    ? resume.upload.received.reduce((sum, n) => {
        const range = uploadPartRange(n, resume.upload.size, resume.upload.partSize)
        return sum + range.end - range.start
      }, 0)
    : 0
  const onServerPercent = resume ? Math.round((onServer / resume.upload.size) * 100) : 0

  return (
    <>
      <div className="wr-top">
        <button type="button" className="back" onClick={leave}>
          <Icon name="back" />
          {t('common.back')}
        </button>
      </div>
      <h1 className="title">{t('upload.title')}</h1>
      <p className="lead">{entryId ? t('upload.leadExisting') : t('upload.lead')}</p>
      <input
        ref={picker}
        type="file"
        accept={accepted}
        hidden
        onChange={(event) => {
          choose(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      {phase === 'cutoff' ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>
            <b>{t('upload.cutOff')}</b> {t('upload.cutOffText', { done: size(progress.done) })}
          </span>
        </div>
      ) : null}
      {alertCode !== undefined ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{alertCode ? messageFor(alertCode) : t('error.generic')}</span>
        </div>
      ) : null}
      {wrongFile && resume ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>
            {t('upload.wrongFile', { name: resume.record.name, size: size(resume.record.size) })}
          </span>
        </div>
      ) : null}
      {expired ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t('upload.expired')}</span>
        </div>
      ) : null}
      {finishing && !file ? (
        <div className="file">
          <span className="fi">
            <Icon name="file" />
          </span>
          <div className="fn">
            <b>{finishing.name}</b>
            <small>{size(finishing.size)}</small>
            <div
              className="progress"
              role="progressbar"
              aria-valuenow={100}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('upload.submit')}
            >
              <i style={{ width: '100%' }} />
            </div>
            <p className="upstate turning" role="status">
              <Icon name="retry" />
              {t('upload.finishing')}
            </p>
          </div>
        </div>
      ) : resume && !file ? (
        <section className="cut" aria-labelledby="unfinished-title">
          <div className="top">
            <span className="fi">
              <Icon name="upload" />
            </span>
            <div className="tx">
              <h2 id="unfinished-title">{t('upload.unfinished')}</h2>
              <span className="nm">{resume.record.name}</span>
              <small>
                {[
                  t('upload.unfinishedSize', {
                    done: size(onServer),
                    total: size(resume.record.size),
                  }),
                  t(`lang.${resume.record.language}`),
                  resume.record.entryDate ? longDate(resume.record.entryDate, i18n.language) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
          </div>
          <div
            className="progress paused"
            role="progressbar"
            aria-valuenow={onServerPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t('upload.unfinished')}
          >
            <i style={{ width: `${String(onServerPercent)}%` }} />
          </div>
          <p>{t('upload.unfinishedText')}</p>
          <div className="actions">
            <button
              type="button"
              className="btn block"
              onClick={() => {
                picker.current?.click()
              }}
            >
              <Icon name="file" />
              {t('upload.pickAndContinue')}
            </button>
            <button
              type="button"
              className="btn line block"
              onClick={() => void discardUnfinished()}
            >
              {t('upload.discard')}
            </button>
          </div>
        </section>
      ) : !file ? (
        <div
          className="drop"
          onDragOver={(event) => {
            event.preventDefault()
          }}
          onDrop={(event) => {
            event.preventDefault()
            choose(event.dataTransfer.files[0])
          }}
        >
          <Icon name="upload" />
          <p>{t('upload.drop')}</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              picker.current?.click()
            }}
          >
            {t('upload.choose')}
          </button>
        </div>
      ) : (
        <>
          <div className="file">
            <span className="fi">
              <Icon name="file" />
            </span>
            <div className="fn">
              <b>{file.name}</b>
              <small>
                {phase === 'cutoff'
                  ? t('upload.cutOffShort', { done: size(progress.done), total: fullSize })
                  : busy
                    ? t('upload.progress', {
                        done: size(progress.done),
                        total: fullSize,
                        pct: percent,
                      })
                    : [fullSize, seconds === undefined ? undefined : formatDuration(seconds * 1000)]
                        .filter(Boolean)
                        .join(' · ')}
              </small>
              {busy ? (
                <div
                  className={`progress${phase === 'cutoff' || attempt > 0 ? ' paused' : ''}`}
                  role="progressbar"
                  aria-valuenow={phase === 'finishing' ? 100 : percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('upload.submit')}
                >
                  <i style={{ width: `${String(phase === 'finishing' ? 100 : percent)}%` }} />
                </div>
              ) : null}
              {phase === 'uploading' && attempt > 0 ? (
                <p className="upstate turning" role="status">
                  <Icon name="retry" />
                  {t('upload.retrying', { attempt })}
                </p>
              ) : null}
              {phase === 'finishing' ? (
                <p className="upstate turning" role="status">
                  <Icon name="retry" />
                  {t('upload.finishing')}
                </p>
              ) : null}
            </div>
            {phase === 'ready' ? (
              <button
                type="button"
                className="btn text"
                onClick={() => {
                  picker.current?.click()
                }}
              >
                {t('upload.replace')}
              </button>
            ) : null}
          </div>
          {phase === 'uploading' && attempt === 0 ? (
            <p className="tip">
              <Icon name="info" />
              {t('upload.resumeHint')}
            </p>
          ) : null}
          <div className="field">
            <div className="fl" id="upload-language">
              {t('upload.language')}
            </div>
            <Segmented
              name="uploadLanguage"
              labelledBy="upload-language"
              options={languages}
              value={language}
              onChange={setLanguage}
              locked={busy}
            />
          </div>
          {entryId ? null : (
            <div className="field">
              <div className="fl">{t('upload.whichDay')}</div>
              <button
                type="button"
                className="chip"
                disabled={busy}
                onClick={() => {
                  setPickingDay(true)
                }}
              >
                <Icon name="cal" />
                {longDate(day, i18n.language)}
              </button>
            </div>
          )}
          <div className="actions">
            {phase === 'ready' && !blocked ? (
              <button type="button" className="btn block" onClick={() => void run(file)}>
                {t('upload.submit')}
              </button>
            ) : null}
            {phase === 'cutoff' ? (
              <button
                type="button"
                className="btn block"
                onClick={() => void run(file, uploadId.current)}
              >
                <Icon name="retry" />
                {t('upload.continue')}
              </button>
            ) : null}
            {phase === 'finishing' ? null : (
              <button
                type="button"
                className="btn line block"
                onClick={() => {
                  if (phase === 'ready') leave()
                  else void cancel()
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </>
      )}
      {pickingDay ? (
        <DateDialog
          value={day}
          today={today}
          onCancel={() => {
            setPickingDay(false)
          }}
          onConfirm={(picked) => {
            dayTouched.current = true
            setDay(picked)
            setPickingDay(false)
          }}
        />
      ) : null}
    </>
  )
}
