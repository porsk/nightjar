import {
  confirmsUsername,
  nameSchema,
  passwordMinLength,
  usernameSchema,
  type AdminUser,
  type Language,
  type Me,
  type UpdateUser,
} from '@nightjar/shared'
import { BusyButton } from './busy-button.tsx'
import { Skeleton, useDelayed } from './loading.tsx'
import { RowsSkeleton } from './skeletons.tsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ApiError, createUser, deleteUser, meQuery, updateUser, usersQuery } from '../api.ts'
import { formatWhen } from '../stats/format.ts'
import { useMediaQuery } from '../use-media-query.ts'
import { Dialog } from './dialog.tsx'
import { ErrorNotice } from './error-notice.tsx'
import { Icon } from './icon.tsx'
import { Segmented } from './segmented.tsx'
import { TextField } from './text-field.tsx'
import { UserOverview } from './user-overview.tsx'
import { useErrorText } from './use-error-text.ts'

type Role = 'user' | 'admin'

type DialogState =
  { kind: 'create' } | { kind: 'edit'; id: string } | { kind: 'delete'; id: string } | null

function RolePill({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation()
  return (
    <span className={isAdmin ? 'role admin' : 'role'}>
      {isAdmin ? <Icon name="shield" /> : null}
      {t(isAdmin ? 'users.role.admin' : 'users.role.user')}
    </span>
  )
}

function UserRow({
  user,
  me,
  wide,
  onOpen,
}: {
  user: AdminUser
  me: Me
  wide: boolean
  onOpen: () => void
}) {
  const { t, i18n } = useTranslation()
  const signedIn = formatWhen(
    user.lastSignInAt,
    new Date(),
    i18n.language as Language,
    me.timeZone,
    t,
  )
  const never = user.lastSignInAt === null
  const you = user.id === me.id ? <span className="you">{t('users.you')}</span> : null
  const open = (
    <button
      type="button"
      className="ulink"
      aria-label={t('users.edit', { name: user.name })}
      onClick={onOpen}
    >
      {user.name}
    </button>
  )
  return (
    <div className="urow">
      <span className="av" aria-hidden="true">
        {Array.from(user.name)[0]}
      </span>
      {wide ? (
        <>
          <span className="ui">
            <b>
              {open}
              {you}
            </b>
          </span>
          <span className="un">{user.username}</span>
          <span>
            <RolePill isAdmin={user.isAdmin} />
          </span>
          <span className={never ? 'uc never' : 'uc'}>{signedIn}</span>
        </>
      ) : (
        <span className="ui">
          <b>
            {open}
            {you}
          </b>
          <span className="un">{user.username}</span>
          <span className="rl">
            <RolePill isAdmin={user.isAdmin} />
            <span className={never ? 'uc never' : 'uc'}>
              {never ? signedIn : t('users.signedIn', { when: signedIn })}
            </span>
          </span>
        </span>
      )}
      <Icon name="next" />
    </div>
  )
}

function useRoleOptions() {
  const { t } = useTranslation()
  return [
    { value: 'user' as const, label: t('users.role.user') },
    { value: 'admin' as const, label: t('users.role.admin') },
  ]
}

function useLanguageOptions() {
  const { t } = useTranslation()
  return [
    { value: 'hu' as const, label: t('users.language.hu') },
    { value: 'en' as const, label: t('users.language.en') },
  ]
}

function CreateDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const roles = useRoleOptions()
  const languages = useLanguageOptions()
  const [values, setValues] = useState({ name: '', username: '', password: '' })
  const [role, setRole] = useState<Role>('user')
  const [uiLanguage, setUiLanguage] = useState<Language>(me.uiLanguage)
  const [errors, setErrors] = useState<Partial<Record<'name' | 'username' | 'password', string>>>(
    {},
  )
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)

  const set = (key: keyof typeof values, value: string) => {
    setValues((previous) => ({ ...previous, [key]: value }))
  }

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(undefined)
    const found: typeof errors = {}
    const name = nameSchema.safeParse(values.name)
    const username = usernameSchema.safeParse(values.username)
    if (!name.success) found.name = t('field.error.name')
    if (!username.success) found.username = t('field.error.username')
    if (values.password.length < passwordMinLength) found.password = t('field.error.passwordShort')
    setErrors(found)
    const first = (['name', 'username', 'password'] as const).find((field) => found[field])
    if (first || !name.success || !username.success) {
      if (first) document.getElementById(`user-${first}`)?.focus()
      return
    }
    setBusy(true)
    try {
      await createUser({
        name: name.data,
        username: username.data,
        isAdmin: role === 'admin',
        password: values.password,
        uiLanguage,
      })
      await queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
      onClose()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'username_taken') {
        setErrors({ username: t('error.username_taken') })
        document.getElementById('user-username')?.focus()
      } else {
        setFailure(errorText(error))
      }
      setBusy(false)
    }
  }

  return (
    <Dialog role="dialog" title={t('users.create.title')} wide onClose={onClose}>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <div style={{ marginTop: 16 }}>
          <TextField
            id="user-name"
            label={t('users.columns.name')}
            autoComplete="off"
            data-autofocus
            value={values.name}
            error={errors.name}
            onChange={(event) => {
              set('name', event.target.value)
            }}
          />
          <TextField
            id="user-username"
            label={t('field.username')}
            autoComplete="off"
            autoCapitalize="none"
            hint={t('users.usernameHint')}
            value={values.username}
            error={errors.username}
            onChange={(event) => {
              set('username', event.target.value)
            }}
          />
          <div className="field">
            <div className="fl" id="user-role-label">
              {t('users.columns.role')}
            </div>
            <Segmented
              name="newUserRole"
              labelledBy="user-role-label"
              options={roles}
              value={role}
              onChange={setRole}
            />
            <p className="hint">{t('users.roleHint')}</p>
          </div>
          <div className="field">
            <div className="fl" id="user-language-label">
              {t('users.language.label')}
            </div>
            <Segmented
              name="newUserLanguage"
              labelledBy="user-language-label"
              options={languages}
              value={uiLanguage}
              onChange={setUiLanguage}
            />
          </div>
          <TextField
            id="user-password"
            type="password"
            autoComplete="new-password"
            label={t('users.startPassword')}
            hint={t('users.startPasswordHint')}
            value={values.password}
            error={errors.password}
            onChange={(event) => {
              set('password', event.target.value)
            }}
          />
        </div>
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
            busy={busy}
            busyLabel={t('busy.creating')}
          >
            {t('users.create.submit')}
          </BusyButton>
          <button type="button" className="btn line block" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function EditDialog({
  user,
  users,
  me,
  onClose,
  onDelete,
}: {
  user: AdminUser
  users: AdminUser[]
  me: Me
  onClose: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const roles = useRoleOptions()
  const isSelf = user.id === me.id
  const onlyAdmin = user.isAdmin && users.filter((candidate) => candidate.isAdmin).length === 1
  const [name, setName] = useState(user.name)
  const [role, setRole] = useState<Role>(user.isAdmin ? 'admin' : 'user')
  const [settingPassword, setSettingPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Partial<Record<'name' | 'password', string>>>({})
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)

  const save = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(undefined)
    const patch: UpdateUser = {}
    const found: typeof errors = {}
    const parsedName = nameSchema.safeParse(name)
    if (!parsedName.success) found.name = t('field.error.name')
    else if (parsedName.data !== user.name) patch.name = parsedName.data
    if ((role === 'admin') !== user.isAdmin) patch.isAdmin = role === 'admin'
    if (settingPassword) {
      if (password.length < passwordMinLength) found.password = t('field.error.passwordShort')
      else patch.password = password
    }
    setErrors(found)
    const first = (['name', 'password'] as const).find((field) => found[field])
    if (first) {
      document.getElementById(`edit-${first}`)?.focus()
      return
    }
    if (Object.keys(patch).length === 0) {
      onClose()
      return
    }
    setBusy(true)
    try {
      await updateUser(user.id, patch)
      await queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
      if (isSelf && patch.isAdmin !== undefined) {
        await queryClient.invalidateQueries({ queryKey: meQuery.queryKey })
      }
      onClose()
    } catch (error) {
      setFailure(errorText(error))
      setBusy(false)
    }
  }

  const deleteReason = isSelf
    ? onlyAdmin
      ? t('users.lockedDeleteLastAdmin')
      : t('users.lockedDeleteSelf')
    : undefined
  const roleLocked = isSelf && onlyAdmin

  return (
    <Dialog role="dialog" title={t('users.editTitle', { name: user.name })} wide onClose={onClose}>
      <form noValidate onSubmit={(event) => void save(event)}>
        <div style={{ marginTop: 16 }}>
          <UserOverview userId={user.id} me={me} />
          <TextField
            id="edit-name"
            label={t('users.columns.name')}
            autoComplete="off"
            data-autofocus
            value={name}
            error={errors.name}
            onChange={(event) => {
              setName(event.target.value)
            }}
          />
          <div className="field">
            <div className="fl">{t('field.username')}</div>
            <div className="ro">{user.username}</div>
          </div>
          <div className="field">
            <div className="fl" id="edit-role-label">
              {t('users.columns.role')}
            </div>
            <Segmented
              name="editUserRole"
              labelledBy="edit-role-label"
              options={roles}
              value={role}
              onChange={setRole}
              locked={roleLocked}
              {...(roleLocked ? { describedBy: 'lock-role' } : {})}
            />
            {roleLocked ? (
              <p className="lock" id="lock-role">
                <Icon name="info" />
                <span>{t('users.lockedRole')}</span>
              </p>
            ) : (
              <p className="hint">{t('users.roleHint')}</p>
            )}
          </div>
          {isSelf ? (
            <div className="field">
              <p className="hint" style={{ marginTop: 0 }}>
                <Link
                  to="/settings/account"
                  style={{ color: 'var(--accent-text)', fontWeight: 600 }}
                >
                  {t('users.ownPassword')}
                </Link>
              </p>
            </div>
          ) : settingPassword ? (
            <TextField
              id="edit-password"
              type="password"
              autoComplete="new-password"
              label={t('users.newPassword')}
              hint={t('users.newPasswordHint')}
              value={password}
              error={errors.password}
              onChange={(event) => {
                setPassword(event.target.value)
              }}
            />
          ) : (
            <div className="field">
              <button
                type="button"
                className="btn sm line"
                onClick={() => {
                  setSettingPassword(true)
                }}
              >
                <Icon name="key" />
                {t('users.setPassword')}
              </button>
            </div>
          )}
          <div className="dz">
            <button
              type="button"
              className="btn dangerline"
              aria-disabled={deleteReason ? true : undefined}
              aria-describedby={deleteReason ? 'lock-delete' : undefined}
              onClick={() => {
                if (!deleteReason) onDelete()
              }}
            >
              <Icon name="trash" />
              {t('users.delete')}
            </button>
            {deleteReason ? (
              <p className="hint" id="lock-delete">
                {deleteReason}
              </p>
            ) : null}
          </div>
        </div>
        {failure ? (
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{failure}</span>
          </div>
        ) : null}
        <div className="actions">
          <BusyButton type="submit" className="btn block" busy={busy} busyLabel={t('busy.saving')}>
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

function DeleteUserDialog({
  user,
  onCancel,
  onDone,
}: {
  user: AdminUser
  onCancel: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const [typed, setTyped] = useState('')
  const [failure, setFailure] = useState<string>()
  const matches = confirmsUsername(typed, user.username)

  const remove = useMutation({
    mutationFn: () => deleteUser(user.id, typed),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: usersQuery.queryKey })
      onDone()
    },
    onError: (error) => {
      setFailure(errorText(error))
    },
  })

  const marker = ''
  const [before = '', after = ''] = t('users.deleteConfirmLabel', { username: marker }).split(
    marker,
  )

  return (
    <Dialog
      role="alertdialog"
      title={t('users.deleteTitle', { name: user.name })}
      wide
      onClose={onCancel}
    >
      <p className="warn" id="delete-user-warning">
        {t('users.deleteText', { name: user.name })}
      </p>
      <div className="field" style={{ marginTop: 18 }}>
        <label htmlFor="delete-confirm">
          {before}
          <code>{user.username}</code>
          {after}
        </label>
        <div className="inp">
          <input
            id="delete-confirm"
            autoComplete="off"
            autoCapitalize="none"
            data-autofocus
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value)
            }}
          />
        </div>
      </div>
      {failure ? (
        <div className="alert" role="alert">
          <Icon name="alert" />
          <span>{failure}</span>
        </div>
      ) : null}
      <div className="actions" style={{ marginTop: 4 }}>
        <BusyButton
          className="btn danger block"
          aria-disabled={matches ? undefined : true}
          busy={remove.isPending}
          busyLabel={t('busy.deleting')}
          onClick={() => {
            if (!matches) return
            setFailure(undefined)
            remove.mutate()
          }}
        >
          {t('users.deleteSubmit')}
        </BusyButton>
        <button type="button" className="btn line block" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </Dialog>
  )
}

export function UsersSettings({ me }: { me: Me }) {
  const { t } = useTranslation()
  const wide = useMediaQuery('(min-width: 900px)')
  const usersResult = useQuery(usersQuery)
  const users = usersResult.data
  const late = useDelayed(usersResult.isPending, undefined, true)
  const showBox = users !== undefined || late
  const [dialog, setDialog] = useState<DialogState>(null)
  const close = () => {
    setDialog(null)
  }
  const target =
    dialog && dialog.kind !== 'create'
      ? users?.find((candidate) => candidate.id === dialog.id)
      : undefined

  return (
    <>
      <div className="uhead">
        <p>{t('users.intro')}</p>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            setDialog({ kind: 'create' })
          }}
        >
          <Icon name="plus" />
          {t('users.new')}
        </button>
      </div>
      {usersResult.isError ? <ErrorNotice /> : null}
      <div className="ulist" hidden={!showBox}>
        {wide ? (
          <div className="uth" aria-hidden="true">
            <span />
            <span>{t('users.columns.name')}</span>
            <span>{t('users.columns.username')}</span>
            <span>{t('users.columns.role')}</span>
            <span>{t('users.columns.lastSignIn')}</span>
            <span />
          </div>
        ) : null}
        <Skeleton when={usersResult.isPending}>
          <RowsSkeleton />
        </Skeleton>
        {users?.map((user) => (
          <UserRow
            key={user.id}
            user={user}
            me={me}
            wide={wide}
            onOpen={() => {
              setDialog({ kind: 'edit', id: user.id })
            }}
          />
        ))}
      </div>
      <div className="rules">
        <div>
          <Icon name="lock" />
          <span>{t('users.rules.private')}</span>
        </div>
        <div>
          <Icon name="shield" />
          <span>{t('users.rules.oneAdmin')}</span>
        </div>
      </div>
      {dialog?.kind === 'create' ? <CreateDialog me={me} onClose={close} /> : null}
      {dialog?.kind === 'edit' && target && users ? (
        <EditDialog
          key={target.id}
          user={target}
          users={users}
          me={me}
          onClose={close}
          onDelete={() => {
            setDialog({ kind: 'delete', id: target.id })
          }}
        />
      ) : null}
      {dialog?.kind === 'delete' && target ? (
        <DeleteUserDialog
          user={target}
          onCancel={() => {
            setDialog({ kind: 'edit', id: target.id })
          }}
          onDone={close}
        />
      ) : null}
    </>
  )
}
