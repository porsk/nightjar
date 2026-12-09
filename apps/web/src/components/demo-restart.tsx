import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { meQuery, restartDemo } from '../api.ts'
import { clearPendingUploads } from '../pending-upload.ts'
import { forgetUserData } from '../session.ts'
import { BusyButton } from './busy-button.tsx'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'
import { useErrorText } from './use-error-text.ts'

/** "Start over?": deletes the guest and signs in a new one with a fresh sample journal. */
export function RestartDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const errorText = useErrorText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  const restart = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const fresh = await restartDemo()
      await queryClient.cancelQueries({ queryKey: meQuery.queryKey })
      forgetUserData(queryClient)
      clearPendingUploads()
      queryClient.setQueryData(meQuery.queryKey, fresh)
      onClose()
      await navigate('/', { replace: true })
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }

  return (
    <Dialog
      role="alertdialog"
      title={t('demo.restart.title')}
      className="demo-d"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <p>{t('demo.restart.text')}</p>
      {error ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{errorText(error)}</span>
        </div>
      ) : null}
      <div className="actions">
        <BusyButton
          className="btn danger block"
          busy={busy}
          busyLabel={t('demo.restart.busy')}
          onClick={() => void restart()}
        >
          {t('demo.restart.confirm')}
        </BusyButton>
        <button
          type="button"
          className="btn line block"
          data-autofocus
          disabled={busy}
          onClick={onClose}
        >
          {t('demo.restart.cancel')}
        </button>
      </div>
    </Dialog>
  )
}
