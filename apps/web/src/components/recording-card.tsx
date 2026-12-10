import type { Recording } from '@nightjar/shared/recordings'
import { BusyButton } from './busy-button.tsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { splitWords } from '@nightjar/shared/words'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ApiError,
  audioUrl,
  downloadUrl,
  entryRecordingsQuery,
  meQuery,
  retranscribeRecording,
  retryRecording,
  saveTranscript,
  transcriptionAvailabilityQuery,
} from '../api.ts'
import { clockTime } from '../dates.ts'
import { formatDuration } from '../format.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import {
  FollowPill,
  TimedWords,
  bubbleLabel,
  usePlaybackView,
  useWordBubble,
  type WordMarker,
} from './playback.tsx'
import { useErrorText } from './use-error-text.ts'
import { useDemoStatus } from '../demo.ts'
import { HighlightedText } from '../highlight.tsx'

const noop = () => undefined

const isBusy = (recording: Recording) =>
  recording.status === 'pending' || recording.status === 'transcribing'

/** Everything the card needs to transcribe a recording again, including the confirm for edited text. */
function useTranscribeAgain(recording: Recording) {
  const queryClient = useQueryClient()
  const listKey = entryRecordingsQuery(recording.entryId).queryKey
  const [confirming, setConfirming] = useState(false)
  const mutation = useMutation({
    mutationFn: (replaceEdited: boolean) => retranscribeRecording(recording.id, replaceEdited),
    onSuccess: (changed) => {
      queryClient.setQueryData<Recording[]>(listKey, (list) =>
        list?.map((item) => (item.id === changed.id ? changed : item)),
      )
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: listKey })
      }
    },
  })
  return {
    mutation,
    confirming,
    cancelConfirm: () => {
      setConfirming(false)
    },
    confirm: () => {
      mutation.mutate(true, {
        onSettled: () => {
          setConfirming(false)
        },
      })
    },
    request: () => {
      if (recording.transcript?.isUserEdited) setConfirming(true)
      else mutation.mutate(false)
    },
  }
}

type TranscribeAgain = ReturnType<typeof useTranscribeAgain>

function RecordingMenu({ recording, onAgain }: { recording: Recording; onAgain: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const item = useRef<HTMLButtonElement>(null)
  const hintId = useId()
  const timingsId = useId()
  const availabilityData = useQuery({ ...transcriptionAvailabilityQuery, enabled: open }).data
  const availability = availabilityData?.state

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    item.current?.focus()
    const onOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !button.current?.contains(target)) {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('click', onOutsideClick)
    return () => {
      document.removeEventListener('click', onOutsideClick)
    }
  }, [open])

  const moveFocus = (step: number) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const current = items.indexOf(document.activeElement as HTMLElement)
    items[(current + step + items.length) % items.length]?.focus()
  }

  const loading = availability === undefined
  const timings = recording.transcript !== null && recording.transcript.wordTimes === null
  const hint =
    availability === 'off'
      ? t('recording.againOff')
      : availability === 'not_ready'
        ? availabilityData?.engine.kind === 'cloud'
          ? t('recording.againNoKey')
          : t('recording.againNoModel')
        : isBusy(recording)
          ? t('recording.againRunning')
          : undefined

  return (
    <>
      <button
        ref={button}
        type="button"
        className="icbtn more"
        aria-label={t('recording.menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Icon name="more" />
      </button>
      {open ? (
        <div
          ref={menu}
          className="menu"
          role="menu"
          aria-label={t('recording.menu')}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              close()
            } else if (event.key === 'Tab') {
              setOpen(false)
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              moveFocus(event.key === 'ArrowDown' ? 1 : -1)
            }
          }}
        >
          <button
            ref={item}
            type="button"
            role="menuitem"
            className="mi"
            aria-disabled={hint || loading ? true : undefined}
            aria-describedby={hint ? hintId : timings ? timingsId : undefined}
            onClick={() => {
              if (hint || loading) return
              close()
              onAgain()
            }}
          >
            <Icon name="retry" />
            <span>
              <span className="ml">{t('recording.transcribeAgain')}</span>
              {hint ? <small id={hintId}>{hint}</small> : null}
              {timings ? (
                <small id={timingsId} aria-hidden="true">
                  {t('recording.againAddsTimings')}
                </small>
              ) : null}
            </span>
          </button>
          <a
            role="menuitem"
            className="mi"
            href={downloadUrl(recording.id)}
            download
            onClick={() => {
              setTimeout(close, 0)
            }}
          >
            <Icon name="dl" />
            <span>
              <span className="ml">{t('recording.download')}</span>
              <small>{recording.fileName}</small>
            </span>
          </a>
        </div>
      ) : null}
    </>
  )
}

function Player({
  recording,
  menu,
  audio,
}: {
  recording: Recording
  menu: ReactNode
  audio: RefObject<HTMLAudioElement | null>
}) {
  const { t } = useTranslation()
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const length = recording.durationMs / 1000

  const toggle = () => {
    const element = audio.current
    if (!element) return
    if (element.paused) void element.play()
    else element.pause()
  }

  return (
    <div className="player">
      <audio
        ref={audio}
        src={audioUrl(recording.id)}
        preload="none"
        onPlay={() => {
          setPlaying(true)
        }}
        onPause={() => {
          setPlaying(false)
        }}
        onEnded={() => {
          setPlaying(false)
          setPosition(0)
        }}
        onTimeUpdate={(event) => {
          setPosition(event.currentTarget.currentTime)
        }}
      />
      <button
        type="button"
        className="pl"
        aria-label={playing ? t('player.pause') : t('player.play')}
        onClick={toggle}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <input
        type="range"
        className="track"
        aria-label={t('player.seek')}
        min={0}
        max={length}
        step={0.1}
        value={Math.min(position, length)}
        onChange={(event) => {
          const target = Number(event.target.value)
          if (audio.current) audio.current.currentTime = target
          setPosition(target)
        }}
      />
      <span className="time">
        {formatDuration(position * 1000)} / {formatDuration(recording.durationMs)}
      </span>
      {menu}
    </div>
  )
}

/** The transcript text. When the recording has word times its words can be tapped and the spoken one is marked. */
function TranscriptText({
  recording,
  busy,
  markerRef,
  seek,
  highlight,
}: {
  recording: Recording
  busy: boolean
  highlight: string | undefined
  markerRef: RefObject<WordMarker | null>
  /** Jumps to a time in the recording, plays, and starts following the spoken word again. */
  seek: (ms: number) => void
}) {
  const text = recording.transcript?.text ?? ''
  const times = recording.transcript?.wordTimes ?? null
  const timed = times !== null && times.length === splitWords(text).length * 2
  const { bubble, hover, tap } = useWordBubble()
  const className = `${busy ? 'tr old' : 'tr'}${timed ? ' timed' : ''}`
  if (!timed) {
    return (
      <p className={className} data-testid="transcript">
        <HighlightedText text={text} query={highlight} />
      </p>
    )
  }

  const wordOf = (target: EventTarget) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-w]') : null

  const anchorOf = (word: HTMLElement) => ({
    ms: times[Number(word.dataset['w']) * 2] ?? 0,
    left: word.offsetLeft + word.offsetWidth / 2,
    top: word.offsetTop,
  })
  return (
    <p
      className={className}
      data-testid="transcript"
      onClick={(event) => {
        const word = wordOf(event.target)
        const selection = window.getSelection()
        if (
          !word ||
          (selection &&
            selection.toString() !== '' &&
            event.currentTarget.contains(selection.anchorNode))
        )
          return
        const anchor = anchorOf(word)
        seek(anchor.ms)
        tap(anchor)
      }}
      onMouseOver={(event) => {
        if (!window.matchMedia('(hover: hover)').matches) return
        const word = wordOf(event.target)
        if (word) hover(anchorOf(word))
      }}
      onMouseLeave={() => {
        hover(null)
      }}
    >
      <TimedWords text={text} markerRef={markerRef} highlight={highlight} />
      {bubble ? (
        <span className="wbub" aria-hidden="true" style={{ left: bubble.left, top: bubble.top }}>
          {bubbleLabel(bubble.ms)}
        </span>
      ) : null}
    </p>
  )
}

function Transcript({
  recording,
  again,
  markerRef,
  seek,
  highlight,
  onEditStart,
}: {
  recording: Recording
  again: TranscribeAgain
  markerRef: RefObject<WordMarker | null>
  seek: (ms: number) => void
  highlight: string | undefined
  onEditStart: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const me = useQuery(meQuery).data
  const timeZone = me?.timeZone ?? 'UTC'
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const listKey = entryRecordingsQuery(recording.entryId).queryKey

  const replace = (changed: Recording) => {
    queryClient.setQueryData<Recording[]>(listKey, (list) =>
      list?.map((item) => (item.id === changed.id ? changed : item)),
    )
  }

  const retry = useMutation({ mutationFn: () => retryRecording(recording.id), onSuccess: replace })
  const save = useMutation({
    mutationFn: () => saveTranscript(recording.id, draft),
    onSuccess: (transcript) => {
      replace({ ...recording, transcript })
      setEditing(false)
    },
  })

  const { transcript, status } = recording
  const demo = useDemoStatus()
  const busy = isBusy(recording)
  const time = clockTime(new Date(recording.createdAt), timeZone, i18n.language)
  const spoken =
    transcript?.language ?? (recording.language === 'auto' ? undefined : recording.language)
  const localKnown = transcript !== null && i18n.exists(`models.${transcript.model}.name`)
  const cloudKnown = transcript !== null && i18n.exists(`providers.${transcript.model}.name`)
  const reason = recording.failure
  const failureText = (fallback: string) =>
    reason && i18n.exists(`failure.${reason}`) ? t(`failure.${reason}`) : fallback
  const canEdit = transcript !== null && !busy && !editing
  const tags = (
    <div className="tag">
      {spoken ? <span>{t(`lang.${spoken}`)}</span> : null}
      <span>{time}</span>
      {localKnown ? (
        <span className="mdl">
          <Icon name="chip" />
          <span className="visually-hidden">
            {t(me?.isAdmin ? 'transcript.modelPrefix' : 'transcript.where.label')}{' '}
          </span>
          {t(me?.isAdmin ? `models.${transcript.model}.name` : 'transcript.where.local')}
        </span>
      ) : null}
      {cloudKnown ? (
        <span className="mdl">
          <Icon name="cloud" />
          <span className="visually-hidden">
            {t(me?.isAdmin ? 'transcript.cloudPrefix' : 'transcript.where.label')}{' '}
          </span>
          {t(me?.isAdmin ? `providers.${transcript.model}.name` : 'transcript.where.cloud')}
        </span>
      ) : null}
      {canEdit ? (
        <button
          type="button"
          className="btn text"
          onClick={() => {
            onEditStart()
            setDraft(transcript.text)
            setEditing(true)
          }}
        >
          <Icon name="pen" />
          {t('transcript.edit')}
        </button>
      ) : null}
    </div>
  )

  if (
    transcript === null &&
    status === 'pending' &&
    demo?.transcriptionPaused &&
    demo.heldRecordingIds.includes(recording.id)
  ) {
    return (
      <div className="lim" role="status">
        <Icon name="clock" />
        <div>
          <b>{t('demo.paused.title')}</b>
          <p>{t('demo.paused.text')}</p>
        </div>
      </div>
    )
  }

  if (transcript === null && busy) {
    return (
      <>
        <div className="working" role="status">
          <Icon name="bird" />
          {t('transcript.working')}
        </div>
        <div className="sk" style={{ width: '100%' }} />
        <div className="sk" style={{ width: '82%' }} />
        <div className="sk" style={{ width: '55%' }} />
      </>
    )
  }

  if (transcript === null && status === 'failed') {
    return (
      <>
        <div className="failed" role="alert">
          <Icon name="alert" />
          <div>
            <b>{t('transcript.failed')}</b>
            {reason ? (
              <>
                <p>{failureText(t('transcript.failedText'))}</p>
                <p>{t('transcript.audioKept')}</p>
              </>
            ) : (
              <p>{t('transcript.failedText')}</p>
            )}
            <button
              type="button"
              className="btn sm ghost"
              disabled={retry.isPending}
              onClick={() => {
                retry.mutate()
              }}
            >
              <Icon name="retry" />
              {t('common.retry')}
            </button>
          </div>
        </div>
        {tags}
      </>
    )
  }

  if (transcript === null && status === 'skipped') {
    return (
      <>
        <div className="offnote">
          <Icon name="info" />
          <div>
            <b>{t('transcript.off')}</b>
            <p>{t('transcript.offText')}</p>
          </div>
        </div>
        {tags}
      </>
    )
  }

  if (editing) {
    return (
      <>
        <textarea
          className="edit"
          aria-label={t('transcript.edit')}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
        />
        {save.isError ? (
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{t('transcript.saveFailed')}</span>
          </div>
        ) : null}
        <div className="editbtns">
          <button
            type="button"
            className="btn sm"
            disabled={save.isPending}
            onClick={() => {
              save.mutate()
            }}
          >
            {t('transcript.save')}
          </button>
          <button
            type="button"
            className="btn sm line"
            onClick={() => {
              save.reset()
              setEditing(false)
            }}
          >
            {t('common.cancel')}
          </button>
        </div>
        <p className="editnote">{t('transcript.editNote')}</p>
      </>
    )
  }

  return (
    <>
      {busy ? (
        <div className="working" role="status">
          <Icon name="bird" />
          {t('transcript.reworking')}
        </div>
      ) : null}
      {status === 'failed' ? (
        <div className="failed" role="alert">
          <Icon name="alert" />
          <div>
            <b>{t('transcript.againFailed')}</b>
            {reason ? (
              <>
                <p>{failureText(t('transcript.againFailedText'))}</p>
                <p>{t('transcript.oldKept')}</p>
              </>
            ) : (
              <p>{t('transcript.againFailedText')}</p>
            )}
            <button
              type="button"
              className="btn sm ghost"
              disabled={again.mutation.isPending}
              onClick={again.request}
            >
              <Icon name="retry" />
              {t('common.retry')}
            </button>
          </div>
        </div>
      ) : null}
      <TranscriptText
        recording={recording}
        busy={busy}
        markerRef={markerRef}
        seek={seek}
        highlight={highlight}
      />
      {tags}
    </>
  )
}

export function RecordingCard({
  recording,
  highlight,
  onEditStart,
}: {
  recording: Recording
  highlight?: string | undefined
  onEditStart?: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const again = useTranscribeAgain(recording)
  const audio = useRef<HTMLAudioElement>(null)
  const markerRef = useRef<WordMarker | null>(null)
  const view = usePlaybackView({
    audioRef: audio,
    times: recording.transcript?.wordTimes ?? null,
    markerRef,
    textKey: recording.transcript?.text ?? '',
  })

  const seek = (ms: number) => {
    const element = audio.current
    if (!element) return
    element.currentTime = ms / 1000
    void element.play()
    view.resume()
  }

  useEffect(() => {
    const element = audio.current
    const pauseOthers = (event: Event) => {
      if (event.target !== element) element?.pause()
    }
    document.addEventListener('play', pauseOthers, true)
    return () => {
      document.removeEventListener('play', pauseOthers, true)
    }
  }, [])

  return (
    <div className="rcard" data-testid="recording-card">
      <Player
        audio={audio}
        recording={recording}
        menu={<RecordingMenu recording={recording} onAgain={again.request} />}
      />
      {again.mutation.isError ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{errorText(again.mutation.error)}</span>
        </div>
      ) : null}
      <Transcript
        recording={recording}
        again={again}
        markerRef={markerRef}
        seek={seek}
        highlight={highlight}
        onEditStart={onEditStart ?? noop}
      />
      {view.showPill ? (
        <FollowPill label={t('playback.backToPlayback')} onClick={view.back} />
      ) : null}
      {again.confirming ? (
        <Dialog
          role="alertdialog"
          title={t('recording.replaceTitle')}
          onClose={again.cancelConfirm}
        >
          <p>{t('recording.replaceText')}</p>
          <div className="actions">
            <BusyButton
              className="btn danger block"
              busy={again.mutation.isPending}
              busyLabel={t('busy.transcribeAgain')}
              onClick={again.confirm}
            >
              {t('recording.transcribeAgain')}
            </BusyButton>
            <button
              type="button"
              className="btn line block"
              data-autofocus
              onClick={again.cancelConfirm}
            >
              {t('common.cancel')}
            </button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
