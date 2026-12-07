import { liveEventSchema } from '@nightjar/shared/recordings'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import { checkForUpdate } from './app-update.ts'
import { meQuery, transcriptionAvailabilityQuery, transcriptionQuery } from './api.ts'
import {
  headRefresh,
  isTimelinePages,
  markHeadStale,
  refreshAfterEntryChange,
} from './timeline-cache.ts'

const firstRetryMs = 2_000
const longestRetryMs = 60_000

/** Keeps the screens current while the server works: finished transcripts and the model download. Reconnects with a growing pause. */
export function useLiveUpdates() {
  const queryClient = useQueryClient()
  useEffect(() => {
    let source: EventSource | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let retryMs = firstRetryMs
    let connectedBefore = false

    /** Mounted timeline lists refresh now, the others the next time they are shown. */
    const eachList = (refresh: (queryKey: QueryKey) => Promise<void>) => {
      const lists = queryClient
        .getQueryCache()
        .findAll({ predicate: (query) => isTimelinePages(query.queryKey) })
      for (const query of lists) {
        if (query.getObserversCount() > 0) void refresh(query.queryKey).catch(() => undefined)
        else markHeadStale(query.queryKey)
      }
    }

    const entryChanged = (message: Event) => {
      const parsed = liveEventSchema.safeParse({
        ...JSON.parse((message as MessageEvent<string>).data),
        type: 'recording.updated',
      })
      if (!parsed.success || parsed.data.type !== 'recording.updated') return
      const { entryId } = parsed.data
      void queryClient.invalidateQueries({ queryKey: ['entries', entryId] })
      void queryClient.invalidateQueries({ queryKey: ['timeline', 'day'] })
      void queryClient.invalidateQueries({ queryKey: ['timeline', 'calendar'] })
      void queryClient.invalidateQueries({ queryKey: ['timeline', 'lookbacks'] })
      eachList((queryKey) => refreshAfterEntryChange(queryClient, queryKey, entryId))
    }

    const connect = () => {
      const current = new EventSource('/api/v1/events')
      source = current
      current.addEventListener('recording.updated', entryChanged)
      current.addEventListener('transcription.changed', () => {
        void queryClient.invalidateQueries({ queryKey: transcriptionAvailabilityQuery.queryKey })
      })
      current.addEventListener('model.updated', (message) => {
        const parsed = liveEventSchema.safeParse(JSON.parse((message as MessageEvent<string>).data))
        if (!parsed.success || parsed.data.type !== 'model.updated') return
        const { state, downloadedBytes, totalBytes, activeEngine, models, providers } = parsed.data
        queryClient.setQueryData(transcriptionQuery.queryKey, (previous) =>
          previous
            ? { ...previous, state, downloadedBytes, totalBytes, activeEngine, models, providers }
            : previous,
        )
        if (state !== 'downloading') {
          void queryClient.invalidateQueries({ queryKey: transcriptionQuery.queryKey })
        }
      })
      current.addEventListener('open', () => {
        retryMs = firstRetryMs
        if (connectedBefore) {
          checkForUpdate()
          eachList((queryKey) => headRefresh(queryClient, queryKey))
          void queryClient.invalidateQueries({
            predicate: ({ queryKey }) => !isTimelinePages(queryKey),
          })
        } else {
          // an entry page may have loaded before the stream opened, and a change in between is not replayed
          void queryClient.invalidateQueries({ queryKey: ['entries'] })
        }
        connectedBefore = true
      })
      current.addEventListener('error', () => {
        current.close()
        void queryClient.invalidateQueries({ queryKey: meQuery.queryKey })
        timer = setTimeout(connect, retryMs)
        retryMs = Math.min(retryMs * 2, longestRetryMs)
      })
    }
    connect()
    return () => {
      clearTimeout(timer)
      source?.close()
    }
  }, [queryClient])
}
