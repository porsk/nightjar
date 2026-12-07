import type { QueryClient } from '@tanstack/react-query'
import { clearHeadStale } from './timeline-cache.ts'
import { forgetShownVersions } from './whats-new-session.ts'

/**
 * Drops everything the signed-in user had loaded, so the next person in this tab never sees it. The answer of
 * `/me` and whether an account exists stay: they decide where the app goes next.
 */
export function forgetUserData(client: QueryClient) {
  client.removeQueries({
    predicate: ({ queryKey }) => queryKey[0] !== 'me' && queryKey[0] !== 'setup',
  })
  clearHeadStale()
  forgetShownVersions()
}
