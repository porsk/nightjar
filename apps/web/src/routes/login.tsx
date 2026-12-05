import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BusyButton } from '../components/busy-button.tsx'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { ApiError, meQuery, signIn } from '../api.ts'
import { BareLayout } from '../components/bare-layout.tsx'
import { Icon } from '../components/icon.tsx'
import { TextField } from '../components/text-field.tsx'

type LoginError = 'invalid' | 'tooMany' | 'generic'

const errorKey = (error: unknown): LoginError => {
  if (!(error instanceof ApiError)) return 'generic'
  if (error.status === 429) return 'tooMany'
  return error.status === 401 ? 'invalid' : 'generic'
}

export function LoginPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const location = useLocation()
  // the app asked already: a 401 is not asked again just because this page mounts
  const me = useQuery({ ...meQuery, retryOnMount: false })
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<LoginError>()
  const [busy, setBusy] = useState(false)
  const next = (location.state as { next?: string } | null)?.next ?? '/'

  if (me.isSuccess) return <Navigate to={next} replace />

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await signIn({ username, password })
      // with a session the app swaps to its signed-in routes, where this page sends the user on to `next`
      await queryClient.query({ ...meQuery, staleTime: 0 })
    } catch (caught) {
      setError(errorKey(caught))
      setBusy(false)
    }
  }

  return (
    <BareLayout>
      <h1 className="title">{t('login.title')}</h1>
      <p className="lead">{t('login.lead')}</p>
      <form onSubmit={(event) => void submit(event)} noValidate>
        {error ? (
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{error === 'generic' ? t('error.generic') : t(`login.error.${error}`)}</span>
          </div>
        ) : null}
        <TextField
          id="username"
          label={t('field.username')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(event) => {
            setUsername(event.target.value)
          }}
        />
        <TextField
          id="password"
          label={t('field.password')}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value)
          }}
        />
        <div className="actions">
          <BusyButton
            className="btn block"
            type="submit"
            busy={busy}
            busyLabel={t('busy.signingIn')}
          >
            {t('login.submit')}
          </BusyButton>
        </div>
      </form>
    </BareLayout>
  )
}
