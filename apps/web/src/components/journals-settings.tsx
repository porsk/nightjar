import {
  confirmsName,
  huArticle,
  isSingleEmoji,
  journalNameMaxLength,
  type Journal,
} from '@nightjar/shared/journals'
import { BusyButton } from './busy-button.tsx'
import { Skeleton } from './loading.tsx'
import { RowsSkeleton } from './skeletons.tsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createJournal, deleteJournal, journalsQuery, meQuery, updateJournal } from '../api.ts'
import { mediaItems } from '../delete-text.ts'
import { refreshJournals } from '../journals.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { JournalMark } from './journal-mark.tsx'
import { TextField } from './text-field.tsx'
import { useErrorText } from './use-error-text.ts'

const suggestions = [
  ['leaf', '🌿'],
  ['moon', '🌙'],
  ['briefcase', '💼'],
  ['bear', '🧸'],
  ['plane', '✈️'],
  ['house', '🏠'],
  ['heart', '❤️'],
  ['palette', '🎨'],
  ['books', '📚'],
  ['yoga', '🧘'],
  ['cooking', '🍳'],
] as const

type DialogState =
  { kind: 'create' } | { kind: 'edit'; id: string } | { kind: 'delete'; id: string } | null

function EmojiPicker({
  picked,
  custom,
  invalid,
  onPick,
  onType,
}: {
  picked: string | null
  custom: string
  invalid: boolean
  onPick: (emoji: string | null) => void
  onType: (value: string) => void
}) {
  const { t } = useTranslation()
  const labelId = useId()
  const hintId = useId()
  const errorId = useId()
  const typed = custom !== ''
  return (
    <div className="field">
      <div className="fl" id={labelId}>
        {t('journals.emoji.label')}{' '}
        <span style={{ fontWeight: 500 }}>{t('journals.emoji.optional')}</span>
      </div>
      <div className="emgrid" role="radiogroup" aria-labelledby={labelId}>
        <button
          type="button"
          className="none"
          role="radio"
          aria-checked={picked === null && !typed}
          onClick={() => {
            onPick(null)
          }}
        >
          {t('journals.emoji.none')}
        </button>
        {suggestions.map(([name, emoji]) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={picked === emoji}
            aria-label={t(`journals.emoji.names.${name}`)}
            onClick={() => {
              onPick(emoji)
            }}
          >
            <span className="em" aria-hidden="true">
              {emoji}
            </span>
          </button>
        ))}
      </div>
      <div className="emc">
        <label htmlFor="journal-emoji">{t('journals.emoji.any')}</label>
        <div
          className={`inp emin${typed && !invalid ? ' on' : ''}`}
          data-invalid={invalid ? 'true' : undefined}
        >
          <input
            id="journal-emoji"
            autoComplete="off"
            value={custom}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={invalid ? `${errorId} ${hintId}` : hintId}
            onChange={(event) => {
              onType(event.target.value)
            }}
          />
        </div>
      </div>
      {invalid ? (
        <p className="field-error" id={errorId}>
          <Icon name="alert" />
          <span>{t('journals.emoji.error')}</span>
        </p>
      ) : null}
      <p className="hint" id={hintId}>
        {t('journals.emoji.hint')}
      </p>
    </div>
  )
}

/** The dialog that makes a journal or changes one. */
function JournalDialog({
  journal,
  onClose,
  onDelete,
}: {
  journal?: Journal
  onClose: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const known = suggestions.some(([, emoji]) => emoji === journal?.emoji)
  const [name, setName] = useState(journal?.name ?? '')
  const [picked, setPicked] = useState<string | null>(known ? (journal?.emoji ?? null) : null)
  const [custom, setCustom] = useState(!known && journal?.emoji ? journal.emoji : '')
  const [nameError, setNameError] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const lockId = useId()
  const invalid = custom.trim() !== '' && !isSingleEmoji(custom.trim())
  const emoji = custom.trim() !== '' ? custom.trim() : picked

  const save = useMutation({
    mutationFn: () => {
      const trimmed = name.trim()
      return journal
        ? updateJournal(journal.id, { name: trimmed, emoji })
        : createJournal({ name: trimmed, ...(emoji ? { emoji } : {}) })
    },
    onSuccess: async () => {
      await refreshJournals(queryClient)
      onClose()
    },
    onError: (error) => {
      const message = errorText(error)
      if (message === t('error.journal_name_taken')) setNameError(message)
      else setFailure(message)
    },
  })

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(undefined)
    setNameError(undefined)
    if (name.trim() === '') {
      setNameError(t('field.error.required'))
      return
    }
    save.mutate()
  }

  return (
    <Dialog
      role="dialog"
      title={journal ? t('journals.editTitle') : t('journals.create.title')}
      wide
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} style={{ marginTop: 16 }}>
        <TextField
          id="journal-name"
          label={t('journals.name')}
          value={name}
          maxLength={journalNameMaxLength}
          autoComplete="off"
          data-autofocus
          error={nameError}
          onChange={(event) => {
            setName(event.target.value)
          }}
        />
        <EmojiPicker
          picked={picked}
          custom={custom}
          invalid={invalid}
          onPick={(next) => {
            setPicked(next)
            setCustom('')
          }}
          onType={(value) => {
            setCustom(value)
            if (value.trim() !== '') setPicked(null)
          }}
        />
        {journal ? (
          <div className="dz">
            <button
              type="button"
              className="btn dangerline"
              aria-disabled={journal.isDefault ? true : undefined}
              aria-describedby={journal.isDefault ? lockId : undefined}
              onClick={() => {
                if (!journal.isDefault) onDelete()
              }}
            >
              <Icon name="trash" />
              {t('journals.delete')}
            </button>
            {journal.isDefault ? (
              <p className="lock" id={lockId}>
                <Icon name="info" />
                <span>{t('journals.defaultLocked')}</span>
              </p>
            ) : null}
          </div>
        ) : null}
        {failure ? (
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{failure}</span>
          </div>
        ) : null}
        <div className="actions">
          <BusyButton
            type="submit"
            className="btn block"
            disabled={invalid}
            busy={save.isPending}
            busyLabel={t(journal ? 'busy.saving' : 'busy.creating')}
          >
            {journal ? t('common.save') : t('journals.create.submit')}
          </BusyButton>
          <button type="button" className="btn line block" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

type Mode = 'move' | 'delete'

function DeleteJournalDialog({
  journal,
  others,
  onCancel,
  onDone,
}: {
  journal: Journal
  others: Journal[]
  onCancel: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const empty = journal.entryCount === 0
  const [mode, setMode] = useState<Mode>('move')
  const [target, setTarget] = useState(
    () => (others.find((other) => other.isDefault) ?? others[0])?.id ?? '',
  )
  const [typed, setTyped] = useState('')
  const [failure, setFailure] = useState<string>()
  const article = huArticle(journal.name)
  const matches = confirmsName(typed, journal.name)
  const counts = { count: journal.entryCount, recordings: journal.recordingCount }
  const items = mediaItems(t, journal.recordingCount, journal.photoCount)

  const remove = useMutation({
    mutationFn: () =>
      deleteJournal(
        journal.id,
        empty || mode === 'move'
          ? { mode: 'move', targetJournalId: target }
          : { mode: 'delete', confirmName: typed },
      ),
    onSuccess: async () => {
      queryClient.setQueryData(meQuery.queryKey, (me) =>
        me?.currentJournalId === journal.id ? { ...me, currentJournalId: null } : me,
      )
      onDone()
      await refreshJournals(queryClient)
    },
    onError: (error) => {
      setFailure(errorText(error))
    },
  })

  const locked = !empty && mode === 'delete' && !matches

  return (
    <Dialog
      role="alertdialog"
      title={t('journals.deleteTitle', { article, name: journal.name })}
      wide
      onClose={onCancel}
    >
      <p className="warn">
        {empty
          ? t('journals.deleteEmpty')
          : journal.photoCount > 0
            ? t('journals.deleteHasMedia', { count: journal.entryCount, items })
            : t(
                journal.recordingCount > 0 ? 'journals.deleteHasRecordings' : 'journals.deleteHas',
                counts,
              )}
      </p>
      {empty ? null : (
        <div role="radiogroup" aria-label={t('journals.deleteChoice')} style={{ marginTop: 14 }}>
          <div className="radio" data-checked={mode === 'move'}>
            <label className="rlabel">
              <input
                type="radio"
                name="journal-delete-mode"
                className="visually-hidden"
                checked={mode === 'move'}
                onChange={() => {
                  setMode('move')
                }}
              />
              <span className="r" aria-hidden="true" />
              <span>
                <b>{t('journals.deleteMove')}</b>
                <span className="t">{t('journals.deleteMoveText')}</span>
              </span>
            </label>
            {mode === 'move' ? (
              <div className="rmore">
                <label className="fl" htmlFor="journal-target" style={{ fontSize: 14 }}>
                  {t('journals.deleteMoveTo')}
                </label>
                <span className="inp sel">
                  <select
                    id="journal-target"
                    value={target}
                    onChange={(event) => {
                      setTarget(event.target.value)
                    }}
                  >
                    {others.map((other) => (
                      <option key={other.id} value={other.id}>
                        {other.name}
                      </option>
                    ))}
                  </select>
                  <Icon name="down" />
                </span>
              </div>
            ) : null}
          </div>
          <div className="radio dz2" data-checked={mode === 'delete'}>
            <label className="rlabel">
              <input
                type="radio"
                name="journal-delete-mode"
                className="visually-hidden"
                checked={mode === 'delete'}
                onChange={() => {
                  setMode('delete')
                }}
              />
              <span className="r" aria-hidden="true" />
              <span>
                <b>{t('journals.deleteAll')}</b>
                <span className="t">
                  {journal.photoCount > 0
                    ? t('journals.deleteAllTextMedia', { count: journal.entryCount, items })
                    : t('journals.deleteAllText', counts)}
                </span>
              </span>
            </label>
          </div>
        </div>
      )}
      {!empty && mode === 'delete' ? (
        <div className="field" style={{ marginTop: 6 }}>
          <label htmlFor="journal-confirm">
            {t('journals.deleteConfirmLabel', { name: journal.name })}
          </label>
          <div className="inp">
            <input
              id="journal-confirm"
              autoComplete="off"
              data-autofocus
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value)
              }}
            />
          </div>
        </div>
      ) : null}
      {failure ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{failure}</span>
        </div>
      ) : null}
      <div className="actions" style={{ marginTop: 14 }}>
        <BusyButton
          className="btn danger block"
          aria-disabled={locked ? true : undefined}
          busy={remove.isPending}
          busyLabel={t('busy.deleting')}
          onClick={() => {
            if (locked) return
            setFailure(undefined)
            remove.mutate()
          }}
        >
          {t(!empty && mode === 'delete' ? 'journals.deleteForGood' : 'journals.deleteSubmit')}
        </BusyButton>
        <button type="button" className="btn line block" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </Dialog>
  )
}

function JournalRow({
  journal,
  wide,
  onOpen,
}: {
  journal: Journal
  wide: boolean
  onOpen: () => void
}) {
  const { t } = useTranslation()
  const count =
    journal.entryCount === 0
      ? t('journal.empty')
      : t('journal.count', { count: journal.entryCount })
  return (
    <div className="urow jrow">
      <span className="jic">
        <JournalMark journal={journal} />
      </span>
      <span className="ui">
        <b>
          <button
            type="button"
            className="ulink"
            aria-label={t('journals.edit', { name: journal.name })}
            onClick={onOpen}
          >
            {journal.name}
          </button>
          {journal.isDefault ? <span className="def">{t('journals.default')}</span> : null}
        </b>
        {wide ? null : <span className="uc">{count}</span>}
      </span>
      {wide ? <span className="uc">{count}</span> : null}
      <Icon name="next" />
    </div>
  )
}

export function JournalsSettings() {
  const { t } = useTranslation()
  const wide = useMediaQuery('(min-width: 900px)')
  const journalsResult = useQuery(journalsQuery)
  const journals = journalsResult.data?.journals ?? []
  const [dialog, setDialog] = useState<DialogState>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const close = () => {
    setDialog(null)
  }
  const target =
    dialog && dialog.kind !== 'create'
      ? journals.find((candidate) => candidate.id === dialog.id)
      : undefined

  return (
    <>
      <div className="uhead">
        <p>{t('journals.intro')}</p>
        <button
          ref={newButton}
          type="button"
          className="btn sm"
          onClick={() => {
            setDialog({ kind: 'create' })
          }}
        >
          <Icon name="plus" />
          {t('journals.new')}
        </button>
      </div>
      <div className="ulist">
        {wide ? (
          <div className="jth" aria-hidden="true">
            <span />
            <span>{t('journals.columns.name')}</span>
            <span>{t('journals.columns.entries')}</span>
            <span />
          </div>
        ) : null}
        <Skeleton when={journalsResult.isPending}>
          <RowsSkeleton />
        </Skeleton>
        {journals.map((journal) => (
          <JournalRow
            key={journal.id}
            journal={journal}
            wide={wide}
            onOpen={() => {
              setDialog({ kind: 'edit', id: journal.id })
            }}
          />
        ))}
      </div>
      <div className="rules">
        <div>
          <Icon name="info" />
          <span>{t(journals.length > 1 ? 'journals.rule' : 'journals.oneRule')}</span>
        </div>
      </div>
      {dialog?.kind === 'create' ? <JournalDialog onClose={close} onDelete={close} /> : null}
      {dialog?.kind === 'edit' && target ? (
        <JournalDialog
          key={target.id}
          journal={target}
          onClose={close}
          onDelete={() => {
            setDialog({ kind: 'delete', id: target.id })
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' && target ? (
        <DeleteJournalDialog
          journal={target}
          others={journals.filter((candidate) => candidate.id !== target.id)}
          onCancel={() => {
            setDialog({ kind: 'edit', id: target.id })
          }}
          onDone={() => {
            close()
            setTimeout(() => newButton.current?.focus(), 0)
          }}
        />
      ) : null}
    </>
  )
}
