import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { isJournalGone, journalsQuery, meQuery, updateSettings } from './api.ts'

/** The user's journals, which one is current, and where a new entry goes. */
export function useJournals() {
  const queryClient = useQueryClient()
  const me = useQuery(meQuery).data
  const journalsResult = useQuery(journalsQuery)
  const data = journalsResult.data
  const journals = data?.journals ?? []
  const defaultJournal = journals.find((journal) => journal.isDefault)
  const savedId = me?.currentJournalId ?? undefined
  // a journal deleted on another device may still be saved as current
  const currentId =
    data && !journals.some((journal) => journal.id === savedId) ? undefined : savedId
  const current = journals.find((journal) => journal.id === currentId)

  const choose = async (id: string | null) => {
    queryClient.setQueryData(meQuery.queryKey, await updateSettings({ currentJournalId: id }))
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['timeline'] }),
      queryClient.invalidateQueries({ queryKey: ['search'] }),
    ])
  }

  return {
    journals,
    total: data?.total ?? 0,
    defaultJournal,
    current,
    /** From `me`, so lists start without waiting for the journals. Without it a list shows every journal. */
    scope: currentId,
    /** The pill, the journal lines and the chips only exist from the second journal on. */
    multiple: journals.length > 1,
    /** The current journal, or the default one while "all journals" is picked. */
    newEntryJournalId: currentId ?? defaultJournal?.id,
    choose,
    byId: (id: string) => journals.find((journal) => journal.id === id),
  }
}

/** Makes the journal lists, the entry pages and the counts reload after any journal change. */
export async function refreshJournals(queryClient: ReturnType<typeof useQueryClient>) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['journals'] }),
    queryClient.invalidateQueries({ queryKey: ['timeline'] }),
    queryClient.invalidateQueries({ queryKey: ['search'] }),
    queryClient.invalidateQueries({ queryKey: ['entries'] }),
  ])
}

/** A list that answers `journal_not_found` has an out-of-date `me`: ask for it again so the list follows the new scope. */
export function useRefreshMeWhenJournalGone(error: unknown) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (isJournalGone(error)) void queryClient.invalidateQueries({ queryKey: meQuery.queryKey })
  }, [error, queryClient])
}
