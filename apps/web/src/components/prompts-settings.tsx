import type { Language, Me } from '@nightjar/shared'
import { promptMaxLength, promptTextSchema } from '@nightjar/shared'
import { promptLibrary, type PromptSource } from '@nightjar/shared/prompts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createOwnPrompt, deleteOwnPrompt, ownPromptsQuery, updateOwnPrompt } from '../api.ts'
import { useSaveSettings } from '../use-save-settings.ts'
import { BusyButton } from './busy-button.tsx'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { Skeleton } from './loading.tsx'
import { RowsSkeleton } from './skeletons.tsx'
import { useErrorText } from './use-error-text.ts'

interface OwnPrompt {
  id: string
  text: string
}

type DialogState =
  { kind: 'create' } | { kind: 'edit'; id: string } | { kind: 'delete'; id: string } | null

/** The dialog that adds an own question or changes one. */
function PromptDialog({
  prompt,
  onClose,
  onDelete,
}: {
  prompt?: OwnPrompt
  onClose: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const [text, setText] = useState(prompt?.text ?? '')
  const [fieldError, setFieldError] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const fieldId = useId()
  const counterId = useId()
  const errorId = useId()

  const save = useMutation({
    mutationFn: () => {
      const input = { text: text.trim() }
      return prompt ? updateOwnPrompt(prompt.id, input) : createOwnPrompt(input)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ownPromptsQuery.queryKey })
      await queryClient.invalidateQueries({ queryKey: ['prompt'] })
      onClose()
    },
    onError: (error) => {
      const message = errorText(error)
      if (message === t('error.prompt_taken')) setFieldError(message)
      else setFailure(message)
    },
  })

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(undefined)
    setFieldError(undefined)
    if (!promptTextSchema.safeParse(text).success) {
      setFieldError(t('field.error.required'))
      return
    }
    save.mutate()
  }

  return (
    <Dialog
      role="dialog"
      title={prompt ? t('prompts.editTitle') : t('prompts.new')}
      wide
      onClose={onClose}
    >
      <form noValidate onSubmit={submit} style={{ marginTop: 16 }}>
        <div className="field">
          <label htmlFor={fieldId}>{t('prompts.field')}</label>
          <textarea
            id={fieldId}
            className="pta"
            maxLength={promptMaxLength}
            value={text}
            data-autofocus
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? `${counterId} ${errorId}` : counterId}
            onChange={(event) => {
              setText(event.target.value)
            }}
          />
          <div className="cnt2" id={counterId}>
            {t('prompts.counter', { count: text.length, max: promptMaxLength })}
          </div>
          {fieldError ? (
            <p className="field-error" id={errorId}>
              <Icon name="alert" />
              <span>{fieldError}</span>
            </p>
          ) : null}
        </div>
        {prompt ? (
          <div className="dz">
            <button type="button" className="btn dangerline" onClick={onDelete}>
              <Icon name="trash" />
              {t('prompts.delete')}
            </button>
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
            busy={save.isPending}
            busyLabel={t('busy.saving')}
          >
            {t('common.save')}
          </BusyButton>
          <button type="button" className="btn line block" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function DeletePromptDialog({
  prompt,
  onCancel,
  onDone,
}: {
  prompt: OwnPrompt
  onCancel: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const [failure, setFailure] = useState<string>()

  const remove = useMutation({
    mutationFn: () => deleteOwnPrompt(prompt.id),
    onSuccess: async () => {
      onDone()
      await queryClient.invalidateQueries({ queryKey: ownPromptsQuery.queryKey })
      await queryClient.invalidateQueries({ queryKey: ['prompt'] })
    },
    onError: (error) => {
      setFailure(errorText(error))
    },
  })

  return (
    <Dialog role="alertdialog" title={t('prompts.deleteTitle')} wide onClose={onCancel}>
      <p>{t('prompts.deleteQuote', { text: prompt.text })}</p>
      <p style={{ marginTop: 8 }}>{t('prompts.deleteKeep')}</p>
      {failure ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{failure}</span>
        </div>
      ) : null}
      <div className="actions">
        <BusyButton
          className="btn danger block"
          busy={remove.isPending}
          busyLabel={t('busy.deleting')}
          onClick={() => {
            setFailure(undefined)
            remove.mutate()
          }}
        >
          {t('prompts.deleteConfirm')}
        </BusyButton>
        <button type="button" className="btn line block" data-autofocus onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </Dialog>
  )
}

/** The built-in questions in the UI language, read only, grouped by theme. */
function LibraryDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const groups = promptLibrary[i18n.language as Language]
  const count = groups.reduce((sum, group) => sum + group.items.length, 0)
  return (
    <Dialog
      role="dialog"
      title={t('prompts.library.title')}
      wide
      className="lib"
      closeLabel={t('prompts.library.close')}
      onClose={onClose}
    >
      <p style={{ marginBottom: 14 }}>{t('prompts.library.lead', { count })}</p>
      {groups.map((group) => (
        <section key={group.theme} className="libsec">
          <h3>{t(`prompts.themes.${group.theme}`)}</h3>
          <ul>
            {group.items.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  )
}

function OwnPrompts() {
  const { t } = useTranslation()
  const result = useQuery(ownPromptsQuery)
  const prompts = result.data ?? []
  const [dialog, setDialog] = useState<DialogState>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const close = () => {
    setDialog(null)
  }
  const target =
    dialog && dialog.kind !== 'create'
      ? prompts.find((candidate) => candidate.id === dialog.id)
      : undefined

  return (
    <>
      <div className="uhead">
        <div>
          <h2 className="sec" style={{ margin: '0 0 4px' }}>
            {t('prompts.own')}
          </h2>
          <p>{t('prompts.ownText')}</p>
        </div>
        <button
          ref={newButton}
          type="button"
          className="btn sm"
          onClick={() => {
            setDialog({ kind: 'create' })
          }}
        >
          <Icon name="plus" />
          {t('prompts.new')}
        </button>
      </div>
      {result.isError ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <div className="ab">
            <span>{t('error.generic')}</span>
            <button
              type="button"
              className="btn sm line"
              onClick={() => {
                void result.refetch()
              }}
            >
              <Icon name="retry" />
              {t('common.retry')}
            </button>
          </div>
        </div>
      ) : (
        <div className="ulist">
          <Skeleton when={result.isPending}>
            <RowsSkeleton />
          </Skeleton>
          {prompts.map((prompt) => (
            <div key={prompt.id} className="urow prow">
              <span className="ui">
                <b className="pt">
                  <button
                    type="button"
                    className="ulink"
                    aria-label={t('prompts.editLabel', { text: prompt.text })}
                    onClick={() => {
                      setDialog({ kind: 'edit', id: prompt.id })
                    }}
                  >
                    {prompt.text}
                  </button>
                </b>
              </span>
              <Icon name="next" />
            </div>
          ))}
          {result.isSuccess && prompts.length === 0 ? (
            <div className="empty" style={{ padding: '28px 16px' }}>
              <Icon name="bulb" />
              <h2>{t('prompts.empty.title')}</h2>
              <p>{t('prompts.empty.text')}</p>
            </div>
          ) : null}
        </div>
      )}
      {dialog?.kind === 'create' ? <PromptDialog onClose={close} onDelete={close} /> : null}
      {dialog?.kind === 'edit' && target ? (
        <PromptDialog
          key={target.id}
          prompt={target}
          onClose={close}
          onDelete={() => {
            setDialog({ kind: 'delete', id: target.id })
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' && target ? (
        <DeletePromptDialog
          prompt={target}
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

/** Settings > Questions: the switch, where questions come from, the built-in list and own questions. */
export function PromptsSettings({ me }: { me: Me }) {
  const { t } = useTranslation()
  const { save, failure } = useSaveSettings(me)
  const ownCount = useQuery(ownPromptsQuery).data?.length
  const [library, setLibrary] = useState(false)
  const sources: { value: PromptSource; label: string }[] = [
    { value: 'all', label: t('prompts.sourceAll') },
    { value: 'own', label: t('prompts.sourceOwn') },
  ]
  const hintEmpty = me.promptSource === 'own' && ownCount === 0

  return (
    <>
      {failure ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t(failure)}</span>
        </div>
      ) : null}
      <div className="group">
        <div className="srow">
          <div className="trow">
            <div>
              <b id="daily-prompt-label">{t('prompts.daily')}</b>
              <p>{t('prompts.dailyText')}</p>
            </div>
            <button
              type="button"
              className="toggle"
              role="switch"
              aria-checked={me.dailyPrompt}
              aria-labelledby="daily-prompt-label"
              onClick={() => {
                save.mutate({ dailyPrompt: !me.dailyPrompt })
              }}
            />
          </div>
        </div>
        <div className="srow">
          <div className="fl" id="prompt-source-label">
            {t('prompts.source')}
          </div>
          <div className="rrows" role="radiogroup" aria-labelledby="prompt-source-label">
            {sources.map((source) => (
              <label key={source.value}>
                <input
                  className="visually-hidden"
                  type="radio"
                  name="promptSource"
                  value={source.value}
                  checked={me.promptSource === source.value}
                  onChange={() => {
                    save.mutate({ promptSource: source.value })
                  }}
                />
                <span className="mark" aria-hidden="true" />
                {source.label}
              </label>
            ))}
          </div>
          <p className="hint">{t(hintEmpty ? 'prompts.sourceHintEmpty' : 'prompts.sourceHint')}</p>
          <button
            type="button"
            className="btn text libbtn"
            onClick={() => {
              setLibrary(true)
            }}
          >
            <Icon name="list" />
            {t('prompts.seeLibrary')}
          </button>
        </div>
      </div>
      <OwnPrompts />
      {library ? (
        <LibraryDialog
          onClose={() => {
            setLibrary(false)
          }}
        />
      ) : null}
    </>
  )
}
