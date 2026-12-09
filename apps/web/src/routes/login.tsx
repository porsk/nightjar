import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BusyButton } from '../components/busy-button.tsx'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { ApiError, meQuery, setupStatusQuery, signIn } from '../api.ts'
import { BareLayout } from '../components/bare-layout.tsx'
import { DemoPopup, type TryError } from '../components/demo-popup.tsx'
import { Icon } from '../components/icon.tsx'
import { TextField } from '../components/text-field.tsx'
import { forgetGuest, hadGuest } from '../demo.ts'

type LoginError = 'invalid' | 'tooMany' | 'generic'

const errorKey = (error: unknown): LoginError => {
  if (!(error instanceof ApiError)) return 'generic'
  if (error.status === 429) return 'tooMany'
  return error.status === 401 ? 'invalid' : 'generic'
}

function SignInForm() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<LoginError>()
  const [busy, setBusy] = useState(false)

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await signIn({ username, password })
      forgetGuest()
      // with a session the app swaps to its signed-in routes, where this page sends the user on to `next`
      await queryClient.query({ ...meQuery, staleTime: 0 })
    } catch (caught) {
      setError(errorKey(caught))
      setBusy(false)
    }
  }

  return (
    <>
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
    </>
  )
}

type DemoView = 'try' | 'ended' | 'form'

/** "Already have an account?" with the quiet link to the normal form. */
function HaveAccount({ onShow }: { onShow: () => void }) {
  const { t } = useTranslation()
  return (
    <p className="haveacc">
      {t('demo.signIn.haveAccount')}
      <button type="button" className="btn text" onClick={onShow}>
        {t('demo.signIn.showForm')}
      </button>
    </p>
  )
}

/** The sign-in page of a demo instance: "Try it" first, the normal form behind "Sign in", "Your demo ended" for a gone guest. */
function DemoSignIn({ siteKey }: { siteKey: string }) {
  const { t } = useTranslation()
  const [view, setView] = useState<DemoView>(() => (hadGuest() ? 'ended' : 'try'))
  const [popup, setPopup] = useState(false)
  const [failed, setFailed] = useState<TryError>()

  const open = () => {
    setFailed(undefined)
    setPopup(true)
  }
  const showForm = () => {
    setView('form')
  }

  return (
    <>
      {view === 'form' ? <SignInForm /> : null}
      {view === 'try' ? (
        <>
          <h1 className="title">{t('demo.signIn.title')}</h1>
          {failed ? (
            <div className="errbox">
              <div className="alert" role="alert">
                <Icon name="alert" />
                <span>
                  <b>{t(`demo.errors.${failed}.title`)}</b> {t(`demo.errors.${failed}.text`)}
                </span>
              </div>
              <button
                type="button"
                className="btn block"
                {...(failed === 'demo_full' ? { 'aria-disabled': true } : { onClick: open })}
              >
                {failed === 'demo_bot_check_failed' || failed === 'server'
                  ? t('demo.tryAgain')
                  : t('demo.signIn.try')}
              </button>
            </div>
          ) : (
            <>
              <p className="lead try-lead">{t('demo.signIn.lead')}</p>
              <div className="actions">
                <button type="button" className="btn big block" onClick={open}>
                  {t('demo.signIn.try')}
                </button>
              </div>
              <p className="hint tryhint">{t('demo.signIn.hint')}</p>
            </>
          )}
          <HaveAccount onShow={showForm} />
        </>
      ) : null}
      {view === 'ended' ? (
        <div className="endbox">
          <div className="endmark" aria-hidden="true">
            <Icon name="clock" />
          </div>
          <h1>{t('demo.ended.title')}</h1>
          <p className="lead">{t('demo.ended.text')}</p>
          <div className="actions">
            <button
              type="button"
              className="btn big block"
              onClick={() => {
                forgetGuest()
                setView('try')
                open()
              }}
            >
              {t('demo.ended.again')}
            </button>
          </div>
          <HaveAccount onShow={showForm} />
        </div>
      ) : null}
      {popup ? (
        <DemoPopup
          siteKey={siteKey}
          onClose={() => {
            setPopup(false)
          }}
          onFailed={(error) => {
            setPopup(false)
            setFailed(error)
          }}
        />
      ) : null}
    </>
  )
}

function LoginContent() {
  const demo = useQuery(setupStatusQuery).data?.demo ?? null
  return (
    <BareLayout>
      {demo ? <DemoSignIn siteKey={demo.turnstileSiteKey} /> : <SignInForm />}
    </BareLayout>
  )
}

export function LoginPage() {
  const location = useLocation()
  // the app asked already: a 401 is not asked again just because this page mounts
  const me = useQuery({ ...meQuery, retryOnMount: false })
  const next = (location.state as { next?: string } | null)?.next ?? '/'
  if (me.isSuccess) return <Navigate to={next} replace />
  return <LoginContent />
}
