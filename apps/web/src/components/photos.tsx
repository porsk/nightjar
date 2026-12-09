import type { Photo } from '@nightjar/shared/photos'
import { BusyButton } from './busy-button.tsx'
import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { photoDownloadUrl, photoUrl, thumbUrl } from '../api.ts'
import type { PhotoQueue } from '../use-photo-queue.ts'
import { useLimitGate } from './demo-limits.tsx'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'

const accept = 'image/jpeg,image/png,image/webp'

/** The hidden file input and a way to open it. The input has no `capture`, so phones offer library, camera and files. */
function usePicker(queue: PhotoQueue) {
  const input = useRef<HTMLInputElement>(null)
  const gate = useLimitGate()
  return {
    open: () => {
      gate.guard('photos', () => input.current?.click())()
    },
    notice: gate.notice,
    input: (
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple
        hidden
        data-testid="photo-input"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ''
          void queue.add(files)
        }}
      />
    ),
  }
}

/** "Fotó hozzáadása" in the add row of an entry that has no photos yet. */
export function AddPhotoButton({ queue }: { queue: PhotoQueue }) {
  const { t } = useTranslation()
  const picker = usePicker(queue)
  return (
    <>
      <button type="button" className="add" data-photo-add onClick={picker.open}>
        <Icon name="photo" />
        {t('photos.add')}
      </button>
      {picker.notice}
      {picker.input}
    </>
  )
}

function Viewer({
  photos,
  start,
  opener,
  onDelete,
  onClose,
}: {
  photos: Photo[]
  start: number
  /** What had focus before, given back on close. Safari does not focus a button when it is tapped. */
  opener: HTMLElement
  onDelete: (photo: Photo) => Promise<void>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [index, setIndex] = useState(start)
  const [confirming, setConfirming] = useState(false)
  const [failed, setFailed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const swipe = useRef<{ x: number; at: number } | null>(null)
  const shown = Math.min(index, photos.length - 1)
  const photo = photos[shown]
  const go = (step: number) => {
    setIndex(Math.min(photos.length - 1, Math.max(0, shown + step)))
  }
  const keyed = useEffectEvent((event: KeyboardEvent) => {
    if (confirming) return
    if (event.key === 'Escape') onClose()
    else if (event.key === 'ArrowLeft') go(-1)
    else if (event.key === 'ArrowRight') go(1)
  })
  useEffect(() => {
    document.addEventListener('keydown', keyed)
    return () => {
      document.removeEventListener('keydown', keyed)
    }
  }, [])

  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      if (opener.isConnected) opener.focus()
      else document.querySelector<HTMLElement>('[data-photo-add]')?.focus()
    }
    // runs once, when the viewer opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    for (const neighbour of [photos[shown - 1], photos[shown + 1]]) {
      if (neighbour) new Image().src = photoUrl(neighbour.id)
    }
  }, [shown, photos])

  useEffect(() => {
    if (photos.length === 0) onClose()
  }, [photos.length, onClose])

  if (!photo) return null

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Tab' && root.current) {
      const items = [
        ...root.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'),
      ]
      const first = items[0]
      const last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
  }

  const remove = async () => {
    setFailed(false)
    setDeleting(true)
    try {
      await onDelete(photo)
      setConfirming(false)
    } catch {
      setFailed(true)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <div
        ref={root}
        className="pviewer"
        role="dialog"
        aria-modal="true"
        aria-label={t('photos.viewer.label', { n: shown + 1, total: photos.length })}
        onKeyDown={onKeyDown}
      >
        <div className="pv-top">
          <button
            type="button"
            className="icbtn"
            data-autofocus
            aria-label={t('photos.viewer.close')}
            onClick={onClose}
          >
            <Icon name="x" />
          </button>
          <span className="pv-count" aria-hidden="true">
            {shown + 1} / {photos.length}
          </span>
          <a className="btn sm line" href={photoDownloadUrl(photo.id)} download>
            <Icon name="dl" />
            {t('photos.viewer.download')}
          </a>
          <button
            type="button"
            className="icbtn del"
            aria-label={t('photos.viewer.delete')}
            onClick={() => {
              setConfirming(true)
            }}
          >
            <Icon name="trash" />
          </button>
        </div>
        <div
          className="pv-stage"
          onPointerDown={(event) => {
            swipe.current = { x: event.clientX, at: event.timeStamp }
          }}
          onPointerUp={(event) => {
            const start = swipe.current
            swipe.current = null
            if (!start) return
            const moved = event.clientX - start.x
            const quick = event.timeStamp - start.at < 300 && Math.abs(moved) > 25
            if (Math.abs(moved) > 50 || quick) go(moved < 0 ? 1 : -1)
          }}
        >
          <img src={photoUrl(photo.id)} alt={t('photos.viewer.alt', { n: shown + 1 })} />
          <button
            type="button"
            className="pv-nav prev"
            aria-label={t('photos.viewer.prev')}
            disabled={shown === 0}
            onClick={() => {
              go(-1)
            }}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="pv-nav next"
            aria-label={t('photos.viewer.next')}
            disabled={shown === photos.length - 1}
            onClick={() => {
              go(1)
            }}
          >
            <Icon name="next" />
          </button>
        </div>
        <p className="pv-hint pv-keys">{t('photos.viewer.hintKeys')}</p>
        <p className="pv-hint pv-swipe">{t('photos.viewer.hintSwipe')}</p>
        <div className="pv-dots" aria-hidden="true">
          {photos.map((item, at) => (
            <i key={item.id} className={at === shown ? 'on' : ''} />
          ))}
        </div>
      </div>
      {confirming ? (
        <Dialog
          role="alertdialog"
          title={t('photos.deleteTitle')}
          onClose={() => {
            setConfirming(false)
          }}
        >
          <p>{t('photos.deleteText')}</p>
          {failed ? (
            <div className="alert" role="alert">
              <Icon name="alert" />
              <span>{t('error.generic')}</span>
            </div>
          ) : null}
          <div className="actions">
            <BusyButton
              className="btn danger block"
              busy={deleting}
              busyLabel={t('busy.deleting')}
              onClick={() => void remove()}
            >
              {t('entry.delete')}
            </BusyButton>
            <button
              type="button"
              className="btn line block"
              data-autofocus
              onClick={() => {
                setConfirming(false)
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  )
}

/** The tile that opens the viewer. A thumbnail that does not load shows a placeholder, its words sit outside the button. */
function ThumbButton({
  photo,
  label,
  onOpen,
}: {
  photo: Photo
  label: string
  onOpen: (opener: HTMLElement) => void
}) {
  const { t } = useTranslation()
  const [broken, setBroken] = useState(false)
  return (
    <>
      <button
        type="button"
        className="pt-open"
        aria-label={label}
        onClick={(event) => {
          onOpen(event.currentTarget)
        }}
      >
        {broken ? (
          <span className="pbroken" role="img" aria-label={t('photos.brokenLabel')}>
            <Icon name="imgx" />
          </span>
        ) : (
          <img
            src={thumbUrl(photo.id)}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => {
              setBroken(true)
            }}
          />
        )}
      </button>
      {broken ? (
        <span className="pbroken-text" aria-hidden="true">
          {t('photos.broken')}
        </span>
      ) : null}
    </>
  )
}

/**
 * The photos of an entry as a square grid, with the uploads in progress, their messages, the limit note and the
 * viewer. `writer` tiles have a × and a full "add" tile; the entry page has the short one.
 */
export function PhotoSection({
  queue,
  variant,
}: {
  queue: PhotoQueue
  variant: 'writer' | 'entry'
}) {
  const { t } = useTranslation()
  const picker = usePicker(queue)
  const [viewing, setViewing] = useState<{ index: number; opener: HTMLElement } | null>(null)
  const { photos } = queue
  const hasTiles = photos.length > 0 || queue.queue.length > 0
  if (!hasTiles && variant === 'entry' && queue.messages.length === 0 && !queue.showLimit) {
    return null
  }
  const label = queue.progress
    ? t('photos.uploaded', queue.progress)
    : t('photos.count', { count: photos.length })

  return (
    <section className="photos" aria-label={t('photos.section')}>
      <div className="lab">
        <span>{t('photos.section')}</span>
        <span className="pcount">{label}</span>
      </div>
      <div className="pgrid">
        {photos.map((photo, at) => (
          <div className="ptile" key={photo.id}>
            <ThumbButton
              photo={photo}
              label={t('photos.open', { n: at + 1 })}
              onOpen={(opener) => {
                setViewing({ index: at, opener })
              }}
            />
            {variant === 'writer' ? (
              <button
                type="button"
                className="pt-x"
                data-overlay
                aria-label={t('photos.remove', { n: at + 1 })}
                onClick={(event) => {
                  const next = event.currentTarget.closest('.ptile')?.nextElementSibling ?? null
                  queue.remove(photo.id).catch(() => undefined)
                  requestAnimationFrame(() => {
                    const target =
                      next?.isConnected === true
                        ? next.matches('button')
                          ? next
                          : next.querySelector('button')
                        : document.querySelector('[data-photo-add]')
                    if (target instanceof HTMLElement) target.focus()
                  })
                }}
              >
                <Icon name="x" />
              </button>
            ) : null}
          </div>
        ))}
        {queue.queue.map((item) => (
          <div className="ptile q" key={item.key} data-state={item.state}>
            <img src={item.preview} alt="" />
            <div className="pt-state">
              {item.state === 'waiting' ? <span>{t('photos.waiting')}</span> : null}
              {item.state === 'uploading' ? (
                <>
                  <span>{`${String(Math.round(item.progress * 100))}%`}</span>
                  <div
                    className="pt-bar"
                    role="progressbar"
                    aria-label={t('photos.uploading')}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(item.progress * 100)}
                  >
                    <i style={{ width: `${String(Math.round(item.progress * 100))}%` }} />
                  </div>
                </>
              ) : null}
              {item.state === 'failed' ? (
                <>
                  <span>{t('photos.failed')}</span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      queue.retry(item.key)
                    }}
                  >
                    {t('photos.retry')}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ))}
        {queue.full ? null : (
          <button type="button" className="ptile add" data-photo-add onClick={picker.open}>
            <Icon name="photo" />
            <span>{t(variant === 'writer' ? 'photos.add' : 'photos.addShort')}</span>
          </button>
        )}
      </div>
      {picker.notice}
      {queue.showLimit ? (
        <p className="plimit" role="status">
          <Icon name="info" />
          {t('photos.limit')}
        </p>
      ) : null}
      {queue.removeFailed ? (
        <div className="pmsgs">
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{t('photos.removeFailed')}</span>
            <button
              type="button"
              className="icbtn"
              aria-label={t('photos.errors.close')}
              onClick={queue.dismissRemoveFailed}
            >
              <Icon name="x" />
            </button>
          </div>
        </div>
      ) : null}
      {queue.messages.length > 0 ? (
        <div className="pmsgs">
          {queue.messages.map((message) => (
            <div className="alert" role="alert" key={message.key}>
              <Icon name="alert" />
              <span>
                <b>{message.title}</b>
                <br />
                {message.text}
              </span>
              <button
                type="button"
                className="icbtn"
                aria-label={t('photos.errors.close')}
                onClick={() => {
                  queue.dismiss(message.key)
                }}
              >
                <Icon name="x" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {picker.input}
      {viewing !== null ? (
        <Viewer
          photos={photos}
          start={viewing.index}
          opener={viewing.opener}
          onDelete={(photo) => queue.remove(photo.id)}
          onClose={() => {
            setViewing(null)
          }}
        />
      ) : null}
    </section>
  )
}
