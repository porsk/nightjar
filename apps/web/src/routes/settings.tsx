import {
  nameSchema,
  passwordMaxLength,
  passwordMinLength,
  type EntryLanguage,
  type Language,
  type Me,
  type Theme,
} from '@nightjar/shared'
import { BusyButton } from '../components/busy-button.tsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import {
  ApiError,
  changePassword,
  meQuery,
  setupStatusQuery,
  signOut,
  transcriptionAvailabilityQuery,
  updateSettings,
} from '../api.ts'
import { DemoSettings } from '../components/demo-settings.tsx'
import { useTimeLeftText } from '../components/demo-banner.tsx'
import { RestartDialog } from '../components/demo-restart.tsx'
import { Icon } from '../components/icon.tsx'
import { AboutSettings } from '../components/about-settings.tsx'
import { JournalsSettings } from '../components/journals-settings.tsx'
import { PromptsSettings } from '../components/prompts-settings.tsx'
import { StatsSettings } from '../components/stats-settings.tsx'
import { Segmented } from '../components/segmented.tsx'
import { TextField } from '../components/text-field.tsx'
import { TranscriptionSettings } from '../components/transcription-settings.tsx'
import { UsersSettings } from '../components/users-settings.tsx'
import { browserLanguage, setLanguage } from '../i18n/index.ts'
import { forgetUserData } from '../session.ts'
import { useSaveSettings } from '../use-save-settings.ts'
import { timeZoneOptions } from '../time-zones.ts'

const tabs = [
  'general',
  'journals',
  'stats',
  'prompts',
  'transcription',
  'users',
  'demo',
  'account',
  'about',
] as const
type Tab = (typeof tabs)[number]

const adminOnly: Tab[] = ['transcription', 'users', 'demo']

const guestTabs: Tab[] = ['general', 'journals', 'stats', 'prompts', 'account', 'about']

const uiLanguages: { value: Language; label: string }[] = [
  { value: 'hu', label: 'Magyar' },
  { value: 'en', label: 'English' },
]

const themes: Theme[] = ['system', 'light', 'dark']

function TranscriptionInfo() {
  const { t, i18n } = useTranslation()
  const availability = useQuery(transcriptionAvailabilityQuery).data
  if (!availability) return null
  const { state, engine } = availability
  const nameKey = `${engine.kind === 'cloud' ? 'providers' : 'models'}.${engine.id}.name`
  const text =
    state === 'off'
      ? t('settings.transcriptionInfo.off')
      : t(`settings.transcriptionInfo.${engine.kind}`, {
          engine: i18n.exists(nameKey) ? t(nameKey) : engine.id,
        })
  return (
    <div className="srow">
      <div className="fl">{t('settings.transcriptionInfo.label')}</div>
      <p className="info">
        {state !== 'off' && engine.kind === 'cloud' ? <Icon name="cloud" /> : null}
        <span>{text}</span>
      </p>
    </div>
  )
}

function GeneralSettings({ me }: { me: Me }) {
  const { t } = useTranslation()
  const { save, failure } = useSaveSettings(me)
  const timeZones = useMemo(() => timeZoneOptions(new Date(), me.timeZone), [me.timeZone])

  const entryLanguages: { value: EntryLanguage; label: string }[] = [
    ...uiLanguages,
    { value: 'auto', label: t('settings.auto') },
  ]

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
          <div className="fl" id="ui-language-label">
            {t('settings.uiLanguage')}
          </div>
          <Segmented
            name="uiLanguage"
            labelledBy="ui-language-label"
            options={uiLanguages}
            value={me.uiLanguage}
            onChange={(uiLanguage) => {
              save.mutate({ uiLanguage })
            }}
          />
        </div>
        <div className="srow">
          <div className="fl" id="theme-label">
            {t('settings.theme')}
          </div>
          <Segmented
            name="theme"
            labelledBy="theme-label"
            options={themes.map((value) => ({ value, label: t(`settings.themes.${value}`) }))}
            value={me.theme}
            onChange={(theme) => {
              save.mutate({ theme })
            }}
          />
          <p className="hint">{t('settings.themeHint')}</p>
        </div>
        <div className="srow">
          <div className="fl" id="entry-language-label">
            {t('settings.entryLanguage')}
          </div>
          <Segmented
            name="entryLanguage"
            labelledBy="entry-language-label"
            options={entryLanguages}
            value={me.entryLanguage}
            onChange={(entryLanguage) => {
              save.mutate({ entryLanguage })
            }}
          />
          <p className="hint">{t('settings.entryLanguageHint')}</p>
        </div>
        <div className="srow">
          <label className="fl" htmlFor="timeZone">
            {t('settings.timeZone')}
          </label>
          <div className="inp sel">
            <select
              id="timeZone"
              value={me.timeZone}
              onChange={(event) => {
                save.mutate({ timeZone: event.target.value })
              }}
            >
              {timeZones.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
            <Icon name="down" />
          </div>
        </div>
        {me.isAdmin ? null : <TranscriptionInfo />}
      </div>
      <h2 className="sec">{t('settings.homePage')}</h2>
      <div className="group">
        <div className="srow">
          <div className="trow">
            <div>
              <b id="lookbacks-label">{t('settings.lookbacks')}</b>
              <p>{t('settings.lookbacksHint')}</p>
            </div>
            <button
              type="button"
              className="toggle"
              role="switch"
              aria-checked={me.lookbacks}
              aria-labelledby="lookbacks-label"
              onClick={() => {
                save.mutate({ lookbacks: !me.lookbacks })
              }}
            />
          </div>
        </div>
      </div>
    </>
  )
}

function NameField({ me }: { me: Me }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState(me.name)
  const [error, setError] = useState<string>()

  const save = useMutation({
    mutationFn: updateSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(meQuery.queryKey, saved)
      setName(saved.name)
    },
    onError: () => {
      setName(me.name)
      setError(t('settings.saveFailed'))
    },
  })

  const commit = () => {
    setError(undefined)
    const parsed = nameSchema.safeParse(name)
    if (!parsed.success) {
      setError(t('field.error.name'))
      return
    }
    if (parsed.data !== me.name) save.mutate({ name: parsed.data })
  }

  return (
    <div className="srow">
      <label className="fl" htmlFor="name">
        {t('field.name')}
      </label>
      <div className="inp" data-invalid={error ? 'true' : undefined}>
        <input
          id="name"
          autoComplete="given-name"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'name-error' : undefined}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
          }}
        />
      </div>
      {error ? (
        <p className="field-error" id="name-error">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  )
}

interface PasswordValues {
  current: string
  next: string
  again: string
}

type PasswordErrors = Partial<Record<keyof PasswordValues, string>>

const emptyPassword: PasswordValues = { current: '', next: '', again: '' }

function PasswordForm() {
  const { t } = useTranslation()
  const [values, setValues] = useState(emptyPassword)
  const [errors, setErrors] = useState<PasswordErrors>({})
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tooMany, setTooMany] = useState(false)

  const set = (key: keyof PasswordValues, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }))
  }

  const check = (): PasswordErrors => {
    const found: PasswordErrors = {}
    if (values.current === '') found.current = t('field.error.required')
    if (values.next === '') found.next = t('field.error.required')
    else if (values.next.length < passwordMinLength) found.next = t('field.error.passwordShort')
    if (values.again === '') found.again = t('field.error.required')
    else if (!found.next && values.next !== values.again) {
      found.again = t('field.error.passwordMismatch')
    }
    return found
  }

  const focusFirst = (found: PasswordErrors) => {
    const first = (['current', 'next', 'again'] as const).find((field) => found[field])
    if (first) document.getElementById(`password-${first}`)?.focus()
  }

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setDone(false)
    setTooMany(false)
    const found = check()
    setErrors(found)
    if (Object.keys(found).length > 0) {
      focusFirst(found)
      return
    }
    setBusy(true)
    try {
      await changePassword({ currentPassword: values.current, newPassword: values.next })
      setValues(emptyPassword)
      setDone(true)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'wrong_current_password') {
        const wrong = { current: t('error.wrong_current_password') }
        setErrors(wrong)
        focusFirst(wrong)
      } else if (error instanceof ApiError && error.status === 429) {
        setTooMany(true)
      } else {
        setErrors({ next: t('error.generic') })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2 className="sec">{t('settings.password.title')}</h2>
      <div className="group">
        <form className="srow" noValidate onSubmit={(event) => void submit(event)}>
          <TextField
            id="password-current"
            type="password"
            autoComplete="current-password"
            maxLength={passwordMaxLength}
            label={t('settings.password.current')}
            value={values.current}
            error={errors.current}
            onChange={(event) => {
              set('current', event.target.value)
            }}
          />
          <TextField
            id="password-next"
            type="password"
            autoComplete="new-password"
            maxLength={passwordMaxLength}
            label={t('settings.password.new')}
            hint={t('settings.password.hint')}
            value={values.next}
            error={errors.next}
            onChange={(event) => {
              set('next', event.target.value)
            }}
          />
          <TextField
            id="password-again"
            type="password"
            autoComplete="new-password"
            maxLength={passwordMaxLength}
            label={t('settings.password.again')}
            value={values.again}
            error={errors.again}
            onChange={(event) => {
              set('again', event.target.value)
            }}
          />
          {tooMany ? (
            <div className="alert" role="alert">
              <Icon name="alert" />
              <span>{t('login.error.tooMany')}</span>
            </div>
          ) : null}
          <div className="actions">
            <BusyButton
              type="submit"
              className="btn"
              busy={busy}
              busyLabel={t('busy.saving')}
              icon={<Icon name="lock" />}
            >
              {t('settings.password.submit')}
            </BusyButton>
          </div>
          {done ? (
            <p className="okmsg" role="status">
              <Icon name="check" />
              {t('settings.password.done')}
            </p>
          ) : null}
        </form>
      </div>
    </>
  )
}

/** A guest has no name, password or sign-out to change: it shows when the account goes and how to start over. */
function GuestAccount({ expiresAt }: { expiresAt: string }) {
  const { t } = useTranslation()
  const left = useTimeLeftText(expiresAt, 'account')
  const [restarting, setRestarting] = useState(false)
  return (
    <div className="group">
      <div className="srow">
        <div className="fl">{t('demo.account.title')}</div>
        <div className="acct">
          <span>{left}</span>
        </div>
        <p className="hint">{t('demo.account.hint')}</p>
      </div>
      <div className="srow">
        <div className="fl">{t('demo.account.restartTitle')}</div>
        <p className="hint">{t('demo.account.restartText')}</p>
        <div className="actions">
          <button
            type="button"
            className="btn sm line"
            onClick={() => {
              setRestarting(true)
            }}
          >
            <Icon name="retry" />
            {t('demo.banner.restart')}
          </button>
        </div>
      </div>
      {restarting ? (
        <RestartDialog
          onClose={() => {
            setRestarting(false)
          }}
        />
      ) : null}
    </div>
  )
}

function AccountSettings({ me }: { me: Me }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const logout = async () => {
    await signOut()
    await setLanguage(browserLanguage())
    forgetUserData(queryClient)
    queryClient.removeQueries({ queryKey: meQuery.queryKey })
    await navigate('/login', { replace: true })
  }

  return (
    <>
      <div className="group">
        <NameField key={me.name} me={me} />
        <div className="srow">
          <div className="fl">{t('field.username')}</div>
          <div className="acct">
            <span>{me.username}</span>
            <button className="btn sm line" type="button" onClick={() => void logout()}>
              <Icon name="out" />
              {t('auth.logout')}
            </button>
          </div>
        </div>
      </div>
      <PasswordForm />
    </>
  )
}

export function SettingsPage() {
  const { t } = useTranslation()
  const { tab } = useParams()
  const me = useQuery(meQuery).data
  const setup = useQuery(setupStatusQuery)
  const demoOn = setup.data?.demo != null

  if (!me || (setup.isPending && tab === 'demo')) return null
  const guest = me.guestExpiresAt !== null
  const visible = tabs.filter((name) =>
    guest
      ? guestTabs.includes(name)
      : (me.isAdmin || !adminOnly.includes(name)) && (demoOn || name !== 'demo'),
  )
  const current = visible.find((name) => name === tab)
  if (!current) return <Navigate to="/settings/general" replace />

  return (
    <>
      <h1 className="title">{t('settings.title')}</h1>
      <nav
        className={visible.length > 4 ? 'stabs fade' : 'stabs'}
        aria-label={t('settings.tabs.label')}
      >
        {visible.map((name) => (
          <Link
            key={name}
            to={`/settings/${name}`}
            {...(name === current ? { 'aria-current': 'page' as const } : {})}
          >
            {t(`settings.tabs.${name}`)}
          </Link>
        ))}
      </nav>
      {current === 'general' ? <GeneralSettings me={me} /> : null}
      {current === 'journals' ? <JournalsSettings /> : null}
      {current === 'stats' ? <StatsSettings me={me} /> : null}
      {current === 'prompts' ? <PromptsSettings me={me} /> : null}
      {current === 'transcription' ? <TranscriptionSettings /> : null}
      {current === 'users' ? <UsersSettings me={me} /> : null}
      {current === 'demo' ? <DemoSettings /> : null}
      {current === 'account' ? (
        me.guestExpiresAt ? (
          <GuestAccount expiresAt={me.guestExpiresAt} />
        ) : (
          <AccountSettings me={me} />
        )
      ) : null}
      {current === 'about' ? <AboutSettings me={me} /> : null}
    </>
  )
}
