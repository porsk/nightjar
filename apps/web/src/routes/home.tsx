import type { Language } from '@nightjar/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import {
  dayEntriesQuery,
  dismissPrompt,
  isJournalGone,
  meQuery,
  nextPrompt,
  prefetchEntry,
  promptQuery,
} from '../api.ts'
import { BusyButton } from '../components/busy-button.tsx'
import { useLimitGate } from '../components/demo-limits.tsx'
import { EntryCard } from '../components/entry-card.tsx'
import { Icon } from '../components/icon.tsx'
import { JournalPill } from '../components/journal-pill.tsx'
import { Bar, Skeleton } from '../components/loading.tsx'
import { CardsSkeleton } from '../components/skeletons.tsx'
import { TodayDate } from '../components/today-date.tsx'
import { Lookbacks } from '../components/lookbacks.tsx'
import { weekdayName } from '../dates.ts'
import { greetingPeriod, hourIn } from '../format.ts'
import { useJournals, useRefreshMeWhenJournalGone } from '../journals.ts'
import { useToday } from '../today.ts'
import { useMediaQuery } from '../use-media-query.ts'

/** "Másik kérdés" and "Kérdés nélkül" under the daily question. */
function PromptActions({ today, onSkipped }: { today: string; onSkipped: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const key = promptQuery(today).queryKey
  const another = useMutation({
    mutationFn: () => nextPrompt(today),
    onSuccess: (text) => {
      queryClient.setQueryData(key, text)
    },
  })
  const skip = useMutation({
    mutationFn: () => dismissPrompt(today),
    onSuccess: () => {
      onSkipped()
      queryClient.setQueryData(key, null)
    },
  })
  const failed = another.isError || skip.isError
  return (
    <>
      <div className="pb-acts">
        <BusyButton
          className="btn text"
          busy={another.isPending}
          busyLabel={t('home.prompt.another')}
          icon={<Icon name="shuffle" />}
          disabled={skip.isPending}
          onClick={() => {
            skip.reset()
            another.mutate()
          }}
        >
          {t('home.prompt.another')}
        </BusyButton>
        <BusyButton
          className="btn text"
          busy={skip.isPending}
          busyLabel={t('home.prompt.skip')}
          icon={<Icon name="x" />}
          disabled={another.isPending}
          onClick={() => {
            another.reset()
            skip.mutate()
          }}
        >
          {t('home.prompt.skip')}
        </BusyButton>
      </div>
      {failed ? (
        <div className="alert pb-err" role="alert">
          <Icon name="alert" />
          <span>{t('error.generic')}</span>
        </div>
      ) : null}
    </>
  )
}

export function HomePage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const gate = useLimitGate()
  const me = useQuery(meQuery).data
  const timeZone = me?.timeZone ?? 'UTC'
  const now = new Date()
  const today = useToday()
  const journals = useJournals()
  const wide = useMediaQuery('(min-width: 900px)')
  const entriesToday = useQuery(dayEntriesQuery(today, journals.scope))
  useRefreshMeWhenJournalGone(entriesToday.error)
  const queryClient = useQueryClient()
  const open = useCallback(
    (id: string) => {
      prefetchEntry(queryClient, id)
    },
    [queryClient],
  )
  const items = entriesToday.data?.items ?? []
  const promptOn = me?.dailyPrompt ?? false
  const prompt = useQuery(promptQuery(today, promptOn))
  const question = promptOn ? (prompt.data ?? null) : null
  const waitingForQuestion = promptOn && prompt.isPending
  const heading = useRef<HTMLHeadingElement>(null)
  const period = greetingPeriod(hourIn(now, timeZone))
  const name = me?.name ?? ''
  const promptState = question === null ? undefined : { prompt: question }

  return (
    <div className="home">
      <section className="hero">
        <TodayDate full />
        {journals.multiple && wide ? (
          <div className="hero-pill">
            <JournalPill />
          </div>
        ) : null}
        {journals.multiple && !wide ? (
          <p className="eyebrow">{weekdayName(today, i18n.language)}</p>
        ) : null}
        <div className="greet-block" aria-live="polite">
          {waitingForQuestion ? (
            <>
              <h1 className="visually-hidden">{t('common.loading')}</h1>
              <Skeleton when className="greet-sk">
                <Bar width="86%" />
                <Bar width="58%" />
              </Skeleton>
            </>
          ) : (
            <>
              {question === null ? null : (
                <p className="pgreet-l">
                  <Icon name="bulb" />
                  {t(`home.prompt.hello.${period}`, { name })}
                </p>
              )}
              <h1 ref={heading} tabIndex={-1} className={question === null ? 'greet' : 'greet pg'}>
                {question ?? t(`home.greeting.${period}`, { name })}
              </h1>
            </>
          )}
        </div>
        {question === null ? null : (
          <PromptActions
            today={today}
            onSkipped={() => {
              heading.current?.focus()
            }}
          />
        )}
        <div className="rec-wrap">
          <Link
            to="/record"
            {...(promptState ? { state: promptState } : {})}
            onClick={gate.guard(['entries', 'recordings'])}
            className="rec"
            aria-label={t(question === null ? 'home.record' : 'home.prompt.record')}
          >
            <Icon name="mic" />
          </Link>
          <div className="rec-label">
            {t(question === null ? 'home.record' : 'home.prompt.record')}
          </div>
        </div>
        <div className="two">
          <button
            type="button"
            className="write"
            onClick={gate.guard('entries', () => {
              void navigate('/write', promptState ? { state: promptState } : undefined)
            })}
          >
            <Icon name="pen" />
            {t(question === null ? 'home.write' : 'home.prompt.write')}
          </button>
          <Link
            to="/upload"
            className="btn text upl"
            onClick={gate.guard(['entries', 'recordings'])}
          >
            <Icon name="upload" />
            {t('home.upload')}
          </Link>
        </div>
        {gate.notice}
      </section>
      <section className="today" aria-label={t('home.todayEntries')}>
        <Lookbacks today={today} />
        <h2 className="sec">{t('home.todayEntries')}</h2>
        <Skeleton when={entriesToday.isPending || isJournalGone(entriesToday.error)}>
          <CardsSkeleton count={wide ? 3 : 2} />
        </Skeleton>
        {items.map((item) => (
          <EntryCard
            key={item.id}
            item={item}
            variant="card"
            timeZone={timeZone}
            language={i18n.language as Language}
            journal={
              journals.multiple && journals.scope === undefined
                ? journals.byId(item.journalId)
                : undefined
            }
            onOpen={open}
          />
        ))}
        {entriesToday.isSuccess && items.length === 0 ? (
          <p className="hint">{t('home.todayEmpty')}</p>
        ) : null}
      </section>
    </div>
  )
}
