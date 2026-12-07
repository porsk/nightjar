import type { Language, Me } from '@nightjar/shared'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { userStatsQuery } from '../api.ts'
import {
  formatCount,
  formatLongDate,
  formatMinutes,
  formatWhen,
  wholeMinutes,
} from '../stats/format.ts'
import { ErrorNotice } from './error-notice.tsx'
import { Icon } from './icon.tsx'
import { Bar, Skeleton } from './loading.tsx'

/** The totals an admin sees about one user, at the top of their edit dialog. */
export function UserOverview({ userId, me }: { userId: string; me: Me }) {
  const { t, i18n } = useTranslation()
  const language = i18n.language as Language
  const result = useQuery({ ...userStatsQuery(userId), refetchOnMount: 'always' })
  const stats = result.data
  const count = (value: number) => formatCount(value, language)

  return (
    <div className="ov">
      <h3>
        <Icon name="chart" />
        {t('users.overview.title')}
      </h3>
      <Skeleton when={result.isPending}>
        <Bar width="80%" className="skline" />
        <Bar width="60%" className="skline" />
      </Skeleton>
      {result.isError ? <ErrorNotice /> : null}
      {stats ? (
        <>
          <dl>
            <div>
              <dt>{t('users.overview.memberSince')}</dt>
              <dd>
                {t('stats.since', {
                  date: formatLongDate(stats.memberSince, language, me.timeZone),
                })}
              </dd>
            </div>
            <div>
              <dt>{t('stats.lastSignIn')}</dt>
              <dd>{formatWhen(stats.lastSignInAt, new Date(), language, me.timeZone, t)}</dd>
            </div>
            <div>
              <dt>{t('users.overview.journals')}</dt>
              <dd>{count(stats.journals)}</dd>
            </div>
            <div>
              <dt>{t('users.overview.entries')}</dt>
              <dd>
                {count(stats.entries)}
                <small>
                  {t('stats.voiceWrittenLabel', {
                    voice: count(stats.voiceEntries),
                    written: count(stats.writtenEntries),
                  })}
                </small>
              </dd>
            </div>
            <div>
              <dt>{t('users.overview.recorded')}</dt>
              <dd>
                {formatMinutes(wholeMinutes(stats.recordingMs), 'long', t)}
                <small>
                  {t('stats.recordings', {
                    count: stats.recordings,
                    n: count(stats.recordings),
                  })}
                </small>
              </dd>
            </div>
            <div>
              <dt>{t('users.overview.words')}</dt>
              <dd>
                {count(stats.wordsWritten + stats.wordsSpoken)}
                <small>
                  {t('users.overview.wordsSplit', {
                    written: count(stats.wordsWritten),
                    spoken: count(stats.wordsSpoken),
                  })}
                </small>
              </dd>
            </div>
          </dl>
          <p className="hint">{t('users.overview.hint')}</p>
        </>
      ) : null}
    </div>
  )
}
