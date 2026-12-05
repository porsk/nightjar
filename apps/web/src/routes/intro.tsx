import type { Journal } from '@nightjar/shared/journals'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import {
  ApiError,
  createJournal,
  journalsQuery,
  markIntroSeen,
  meQuery,
  transcriptionAvailabilityQuery,
} from '../api.ts'
import { BareLayout } from '../components/bare-layout.tsx'
import { BusyButton } from '../components/busy-button.tsx'
import { Icon, type IconName } from '../components/icon.tsx'
import { JournalMark } from '../components/journal-mark.tsx'
import { TextField } from '../components/text-field.tsx'
import { refreshJournals } from '../journals.ts'

const ownNameMax = 40

const suggestions = [
  { key: 'work', emoji: '💼' },
  { key: 'dreams', emoji: '🌙' },
  { key: 'gratitude', emoji: '🙏' },
  { key: 'travel', emoji: '✈️' },
  { key: 'family', emoji: '🏡' },
] as const

interface Chip {
  id: string
  name: string
  emoji: string | null
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The suggestions the user does not have a journal for yet. */
export function freeSuggestions(
  existing: readonly { name: string }[],
  nameOf: (key: (typeof suggestions)[number]['key']) => string,
): Chip[] {
  return suggestions
    .map(({ key, emoji }) => ({ id: key, name: nameOf(key), emoji }))
    .filter((chip) => !existing.some((journal) => same(journal.name, chip.name)))
}

interface Tip {
  icon: IconName
  title: string
  text: string
  admin?: boolean
}

/** Which tips a user sees, by role and by whether transcription is off. */
export function tipsFor(
  admin: boolean,
  off: boolean,
): { icon: IconName; key: string; admin?: true }[] {
  if (admin) {
    return [
      off ? { icon: 'cloud', key: 'adminOff', admin: true } : { icon: 'mic', key: 'recordings' },
      { icon: 'shield', key: 'family', admin: true },
      { icon: 'photo', key: 'moodPhotos' },
      { icon: 'search', key: 'search' },
    ]
  }
  return [
    off ? { icon: 'mic', key: 'recordingsOff' } : { icon: 'mic', key: 'recordings' },
    { icon: 'star', key: 'mood' },
    { icon: 'photo', key: 'photos' },
    { icon: 'search', key: 'search' },
    { icon: 'gear', key: 'settings' },
  ]
}

export function IntroPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useQuery(meQuery).data
  const journals = useQuery(journalsQuery).data?.journals ?? []
  const availability = useQuery(transcriptionAvailabilityQuery)
  const [firstRun] = useState(() => me?.introSeen !== true)
  const [step, setStep] = useState(1)
  const heading = useRef<HTMLHeadingElement>(null)
  const [ticked, setTicked] = useState<string[]>([])
  const [own, setOwn] = useState<Chip[]>([])
  const [ownOpen, setOwnOpen] = useState(false)
  const [ownName, setOwnName] = useState('')
  const [ownError, setOwnError] = useState(false)
  const [creating, setCreating] = useState(false)
  const [failedNames, setFailedNames] = useState<string[]>([])
  const [made, setMade] = useState<Chip[]>([])

  const chips = [...freeSuggestions(journals, (key) => t(`intro.journals.names.${key}`)), ...own]
  const chosen = chips.filter((chip) => ticked.includes(chip.id))

  useEffect(() => {
    if (step > 1) heading.current?.focus()
  }, [step])

  const endIntro = () => {
    if (!firstRun || !me) return
    queryClient.setQueryData(meQuery.queryKey, { ...me, introSeen: true })
    markIntroSeen().catch(() => undefined)
  }

  // showing the last step is what marks the intro seen
  useEffect(() => {
    if (step === 4) endIntro()
    // runs once when the step changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  const leave = () => {
    endIntro()
    void navigate(firstRun ? '/' : '/settings/general', { replace: true })
  }

  const toggle = (id: string) => {
    setTicked((current) =>
      current.includes(id) ? current.filter((candidate) => candidate !== id) : [...current, id],
    )
  }

  const addOwn = () => {
    const name = ownName.trim()
    if (name === '') return
    if (journals.some((journal) => same(journal.name, name))) {
      setOwnError(true)
      return
    }
    const existing = chips.find((chip) => same(chip.name, name))
    if (existing) {
      setTicked((current) => (current.includes(existing.id) ? current : [...current, existing.id]))
    } else {
      const chip = { id: `own-${String(own.length)}-${name}`, name, emoji: null }
      setOwn([...own, chip])
      setTicked([...ticked, chip.id])
    }
    setOwnName('')
    setOwnError(false)
  }

  const create = async () => {
    setCreating(true)
    setFailedNames([])
    const done: Chip[] = []
    let stopped: number | undefined
    for (const [index, chip] of chosen.entries()) {
      try {
        await createJournal({ name: chip.name, ...(chip.emoji ? { emoji: chip.emoji } : {}) })
        done.push(chip)
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) continue
        stopped = index
        break
      }
    }
    await refreshJournals(queryClient)
    setCreating(false)
    setMade((current) => [...current, ...done])
    if (stopped === undefined) {
      setStep(3)
      return
    }
    setFailedNames(chosen.slice(stopped).map((chip) => chip.name))
    setTicked((current) => current.filter((id) => !done.some((chip) => chip.id === id)))
    setOwn((current) => current.filter((chip) => !done.some((made) => made.id === chip.id)))
  }

  const off = availability.data?.state === 'off'
  const tips: Tip[] = tipsFor(me?.isAdmin === true, off).map(({ icon, key, admin }) => ({
    icon,
    title: t(`intro.tips.${key}`),
    text: t(`intro.tips.${key}Text`),
    ...(admin ? { admin } : {}),
  }))

  const title = (text: string) => (
    <h1 className="title" tabIndex={-1} ref={heading}>
      {text}
    </h1>
  )

  const later = <p className="hint intro-later">{t('intro.later')}</p>

  let body: ReactNode
  if (step === 1) {
    body = (
      <>
        <div className="intro-mark" aria-hidden="true">
          <Icon name="bird" />
        </div>
        {title(t('intro.welcome.title', { name: me?.name ?? '' }))}
        <p className="lead">{t('intro.welcome.text')}</p>
        {me?.createdByAdmin ? (
          <p className="intro-note">
            <Icon name="key" />
            <span>{t('intro.welcome.created')}</span>
          </p>
        ) : null}
        <div className="actions">
          <button
            type="button"
            className="btn block"
            onClick={() => {
              setStep(2)
            }}
          >
            {t('intro.welcome.start')}
          </button>
          <button type="button" className="btn line block" onClick={leave}>
            {t('intro.skipNow')}
          </button>
        </div>
        {later}
      </>
    )
  } else if (step === 2) {
    body = (
      <>
        {title(t('intro.journals.title'))}
        <p className="lead">{t('intro.journals.text')}</p>
        <p className="intro-existing">
          <span>{t('intro.journals.existing')}</span>
          {journals.map((journal: Journal) => (
            <span key={journal.id} className="jm intro-has">
              <JournalMark journal={journal} />
              {journal.name}
            </span>
          ))}
        </p>
        <h2 className="intro-sub" id="intro-suggestions">
          {t('intro.journals.suggestions')}
        </h2>
        <div className="intro-chips" role="group" aria-labelledby="intro-suggestions">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="checkbox"
              aria-checked={ticked.includes(chip.id)}
              className="chip pick"
              onClick={() => {
                toggle(chip.id)
              }}
            >
              {ticked.includes(chip.id) ? <Icon name="check" /> : null}
              {chip.emoji ? (
                <span className="em" aria-hidden="true">
                  {chip.emoji}
                </span>
              ) : (
                <Icon name="book" />
              )}
              {chip.name}
            </button>
          ))}
          <button
            type="button"
            className="chip pick dashed"
            aria-expanded={ownOpen}
            onClick={() => {
              setOwnOpen(!ownOpen)
            }}
          >
            <Icon name="plus" />
            {t('intro.journals.own')}
          </button>
        </div>
        {ownOpen ? (
          <div className="intro-own">
            <TextField
              id="intro-own-name"
              label={t('intro.journals.ownName')}
              maxLength={ownNameMax}
              value={ownName}
              error={ownError ? t('error.journal_name_taken') : undefined}
              onChange={(event) => {
                setOwnName(event.target.value)
                setOwnError(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addOwn()
                }
              }}
            />
            <button
              type="button"
              className="btn sm line"
              disabled={ownName.trim() === ''}
              onClick={addOwn}
            >
              {t('intro.journals.add')}
            </button>
          </div>
        ) : null}
        {failedNames.length > 0 ? (
          <div className="alert" role="alert">
            <Icon name="alert" />
            <span>{t('intro.journals.failed', { names: failedNames.join(', ') })}</span>
          </div>
        ) : null}
        <div className="actions">
          <BusyButton
            className="btn block"
            disabled={chosen.length === 0}
            busy={creating}
            busyLabel={t('busy.creating')}
            onClick={() => void create()}
          >
            {chosen.length === 0
              ? t('intro.journals.createNone')
              : t('intro.journals.create', { count: chosen.length })}
          </BusyButton>
          <button
            type="button"
            className="btn line block"
            onClick={() => {
              setStep(3)
            }}
          >
            {t('intro.skipNow')}
          </button>
        </div>
      </>
    )
  } else if (step === 3) {
    body = (
      <>
        {title(t('intro.tips.title'))}
        <ul className="intro-tips" aria-busy={availability.isPending ? true : undefined}>
          {(availability.isPending ? [] : tips).map((tip) => (
            <li key={tip.title}>
              <span className="ti" aria-hidden="true">
                <Icon name={tip.icon} />
              </span>
              <span>
                <b>
                  {tip.title}
                  {tip.admin ? <span className="tag-admin">{t('intro.tips.adminTag')}</span> : null}
                </b>
                <span className="tt">{tip.text}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button
            type="button"
            className="btn block"
            onClick={() => {
              setStep(4)
            }}
          >
            {t('common.next')}
          </button>
          <button
            type="button"
            className="btn line block"
            onClick={() => {
              setStep(4)
            }}
          >
            {t('intro.skipNow')}
          </button>
        </div>
      </>
    )
  } else {
    body = (
      <>
        <div className="intro-mark" aria-hidden="true">
          <Icon name="check" />
        </div>
        {title(t('intro.done.title'))}
        {made.length > 0 ? (
          <>
            <p className="lead">{t('intro.done.made')}</p>
            <p className="intro-existing">
              {made.map((chip) => (
                <span key={chip.id} className="jm intro-has">
                  <JournalMark journal={{ emoji: chip.emoji }} />
                  {chip.name}
                </span>
              ))}
            </p>
            <p className="hint">{t('intro.done.switch')}</p>
          </>
        ) : null}
        <div className="actions">
          <button
            type="button"
            className="btn block"
            onClick={() => {
              void navigate('/record', { replace: true })
            }}
          >
            <Icon name="mic" />
            {t('intro.done.record')}
          </button>
          <button
            type="button"
            className="btn line block"
            onClick={() => {
              void navigate('/', { replace: true })
            }}
          >
            {t('intro.done.lookAround')}
          </button>
        </div>
        {later}
      </>
    )
  }

  return (
    <BareLayout>
      <div className="intro">
        <div className="intro-top">
          <span className="dots" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <i key={n} className={n <= step ? 'on' : ''} />
            ))}
          </span>
          <span className="n">{t('intro.step', { n: step })}</span>
          {step < 4 ? (
            <button type="button" className="icbtn" aria-label={t('intro.close')} onClick={leave}>
              <Icon name="x" />
            </button>
          ) : null}
        </div>
        {body}
      </div>
    </BareLayout>
  )
}
