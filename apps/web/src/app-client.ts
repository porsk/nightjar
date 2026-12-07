import { todayIn } from '@nightjar/shared'
import { dayEntriesQuery, journalsQuery, meQuery, promptQuery, timelineQuery } from './api.ts'
import { createQueryClient } from './query-client.ts'

/**
 * The one query client of the running app. `/me` is asked for the moment this module runs, which is before the
 * language catalogue has loaded, so the two downloads overlap instead of queueing. As soon as `/me` answers, the
 * lists of the first screen start too, without waiting for the app to draw. Whatever the screens ask for later is
 * the same query, so nothing is requested twice.
 */
export const queryClient = createQueryClient()

const ignore = () => undefined

queryClient
  .query(meQuery)
  .then((me) => {
    const journal = me.currentJournalId ?? undefined
    if (location.pathname === '/timeline' && location.search === '') {
      queryClient.infiniteQuery(timelineQuery({ journal })).catch(ignore)
    } else if (location.pathname === '/') {
      const today = todayIn(me.timeZone, new Date())
      queryClient.query(dayEntriesQuery(today, journal)).catch(ignore)
      if (me.dailyPrompt) queryClient.query(promptQuery(today)).catch(ignore)
    } else {
      return
    }
    queryClient.query(journalsQuery).catch(ignore)
  })
  .catch(ignore)
