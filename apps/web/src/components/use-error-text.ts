import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError, meQuery } from '../api.ts'

/**
 * The text for a failed request: the message for its error code when there is one, else the generic one.
 * A demo guest gets the demo wording where it has one, like the 1 minute and 10 MB limits.
 */
export function useErrorText() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  return (error: unknown) => {
    const guest = queryClient.getQueryData(meQuery.queryKey)?.guestExpiresAt != null
    if (!(error instanceof ApiError)) return t('error.generic')
    const demoKey = `demo.errors.${error.code}`
    if ((guest || error.code.startsWith('demo_')) && i18n.exists(`${demoKey}.title`)) {
      return `${t(`${demoKey}.title`)} ${t(`${demoKey}.text`)}`
    }
    return i18n.exists(`error.${error.code}`) ? t(`error.${error.code}`) : t('error.generic')
  }
}
