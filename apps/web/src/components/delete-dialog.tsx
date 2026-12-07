import { useState } from 'react'
import { BusyButton } from './busy-button.tsx'
import { useTranslation } from 'react-i18next'
import { entryDeleteText } from '../delete-text.ts'
import { Dialog } from './dialog.tsx'
import { Icon } from './icon.tsx'

interface DeleteDialogProps {
  onConfirm: () => Promise<void>
  onCancel: () => void
  /** What goes with the entry, so the text can name it. */
  recordings?: number
  photos?: number
}

export function DeleteDialog({
  onConfirm,
  onCancel,
  recordings = 0,
  photos = 0,
}: DeleteDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const confirm = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await onConfirm()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <Dialog role="alertdialog" title={t('deleteDialog.title')} onClose={onCancel}>
      <p>{entryDeleteText(t, recordings, photos)}</p>
      {failed ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{t('error.generic')}</span>
        </div>
      ) : null}
      <div className="actions">
        <BusyButton
          className="btn danger block"
          busy={busy}
          busyLabel={t('busy.deleting')}
          onClick={() => void confirm()}
        >
          {t('entry.delete')}
        </BusyButton>
        <button type="button" className="btn line block" data-autofocus onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </Dialog>
  )
}
