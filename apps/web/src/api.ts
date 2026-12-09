import {
  adminUserSchema,
  adminUsersResponseSchema,
  demoAdminSchema,
  demoGuestListSchema,
  demoStatusSchema,
  entryResponseSchema,
  errorResponseSchema,
  meResponseSchema,
  setupStatusSchema,
  timelinePageSchema,
  timelinePageSize,
  type AdminUser,
  type ChangePassword,
  type CreateEntry,
  type CreateUser,
  type DemoGuestRequest,
  type Entry,
  type EntryFilters,
  type Me,
  type SettingsPatch,
  type SetupRequest,
  type UpdateEntry,
  type UpdateUser,
} from '@nightjar/shared'
import {
  recordingSchema,
  recordingsResponseSchema,
  transcriptSchema,
  keyTestResultSchema,
  transcriptionAvailabilitySchema,
  transcriptionStatusSchema,
  type Recording,
  type Transcript,
  type KeyTestResult,
  type TranscriptionAvailability,
  type TranscriptionStatus,
} from '@nightjar/shared/recordings'
import {
  journalSchema,
  journalsResponseSchema,
  type CreateJournal,
  type DeleteJournal,
  type Journal,
  type JournalsResponse,
  type UpdateJournal,
} from '@nightjar/shared/journals'
import {
  photoPartName,
  photoSchema,
  photosResponseSchema,
  type Photo,
} from '@nightjar/shared/photos'
import {
  calendarMonthSchema,
  calendarYearSchema,
  type CalendarMonth,
  type CalendarYear,
} from '@nightjar/shared/calendar'
import { lookbacksResponseSchema } from '@nightjar/shared/lookbacks'
import {
  dailyPromptSchema,
  ownPromptSchema,
  ownPromptsResponseSchema,
  type OwnPrompt,
  type SavePrompt,
} from '@nightjar/shared/prompts'
import { searchResponseSchema, type SearchResponse } from '@nightjar/shared/search'
import {
  ownStatsSchema,
  userStatsSchema,
  type OwnStats,
  type UserStats,
} from '@nightjar/shared/stats'
import { clearPendingUploads } from './pending-upload.ts'
import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query'

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

export async function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    ...(body
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  return readAnswer(response)
}

async function readAnswer(response: Response) {
  const text = await response.text()
  const json: unknown = text ? JSON.parse(text) : undefined
  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(json)
    throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'unknown')
  }
  return json
}

/** The answer of the `/me` request the page started before the app loaded, once. */
async function takeEarlyMe() {
  const holder = window as unknown as { __nightjarMe?: Promise<Response | undefined> }
  const early = holder.__nightjarMe
  delete holder.__nightjarMe
  return early ? await early : undefined
}

export const parse = <T>(schema: { parse: (value: unknown) => T }, value: unknown): T =>
  schema.parse(value)

export const setupStatusQuery = queryOptions({
  queryKey: ['setup'],
  queryFn: async () => parse(setupStatusSchema, await request('GET', '/api/v1/setup')),
  staleTime: Infinity,
})

export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async (): Promise<Me> => {
    const early = await takeEarlyMe()
    return parse(
      meResponseSchema,
      early ? await readAnswer(early) : await request('GET', '/api/v1/me'),
    )
  },
  retry: false,
  staleTime: 60_000,
})

export const createAccount = async (input: SetupRequest): Promise<Me> =>
  parse(meResponseSchema, await request('POST', '/api/v1/setup', input))

export const updateSettings = async (patch: SettingsPatch): Promise<Me> =>
  parse(meResponseSchema, await request('PATCH', '/api/v1/me/settings', patch))

/** Marks the first-login intro as seen. Asking again keeps the first time. */
export const markIntroSeen = async () => {
  await request('POST', '/api/v1/me/intro/seen')
}

/** Tells the server this user has seen the notes up to a version. */
export const markWhatsNewSeen = async (version: string) => {
  await request('POST', '/api/v1/me/whats-new/seen', { version })
}

export const changePassword = async (input: ChangePassword) => {
  await request('POST', '/api/v1/me/password', input)
}

export const signIn = async (credentials: { username: string; password: string }) => {
  await request('POST', '/api/v1/auth/sign-in/username', credentials)
}

export const createGuest = async (input: DemoGuestRequest): Promise<Me> =>
  parse(meResponseSchema, await request('POST', '/api/v1/demo/guests', input))

export const restartDemo = async (): Promise<Me> =>
  parse(meResponseSchema, await request('POST', '/api/v1/demo/restart'))

export const demoStatusQuery = queryOptions({
  queryKey: ['demo', 'status'],
  queryFn: async () => parse(demoStatusSchema, await request('GET', '/api/v1/demo/status')),
  staleTime: 0,
})

export const signOut = async () => {
  clearPendingUploads()
  await request('POST', '/api/v1/auth/sign-out')
}

const entryPath = (id: string) => `/api/v1/entries/${id}`

export const entryQuery = (id: string) =>
  queryOptions({
    queryKey: ['entries', id],
    queryFn: async (): Promise<Entry> =>
      parse(entryResponseSchema, await request('GET', entryPath(id))),
    staleTime: 5000,
  })

/** What narrows a list: the journal and the filters. */
export interface ListScope {
  journal?: string | undefined
  filters?: EntryFilters | undefined
}

/** The query string parts for a scope, in a fixed order. */
const scopeParams = ({ journal, filters = {} }: ListScope) => [
  ...(journal ? [`journal=${journal}`] : []),
  ...(filters.from ? [`from=${filters.from}`] : []),
  ...(filters.to ? [`to=${filters.to}`] : []),
  ...(filters.mood ? [`mood=${filters.mood.join(',')}`] : []),
  ...(filters.favourite ? ['favourite=1'] : []),
  ...(filters.audio ? ['audio=1'] : []),
  ...(filters.photo ? ['photo=1'] : []),
]

/** One page of a list. The first page has no cursor. */
export const fetchTimelinePage = async (scope: ListScope, pageParam: string) =>
  parse(
    timelinePageSchema,
    await request(
      'GET',
      `/api/v1/entries?${[
        `limit=${String(timelinePageSize)}`,
        ...scopeParams(scope),
        ...(pageParam ? [`before=${encodeURIComponent(pageParam)}`] : []),
      ].join('&')}`,
    ),
  )

/**
 * Lists refetch in full only after a change made on this device (the query is then invalidated). Otherwise they
 * keep their data, and the list screen refreshes just the top (see timeline-cache.ts).
 */
export const timelineQuery = (scope: ListScope = {}) =>
  infiniteQueryOptions({
    queryKey: ['timeline', 'pages', scope.journal ?? null, scope.filters ?? {}],
    queryFn: ({ pageParam }) => fetchTimelinePage(scope, pageParam),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnMount: (query) => query.state.isInvalidated,
  })

/** Only the number of entries that match, for the count on the filter sheet. */
export const matchCountQuery = (scope: ListScope) =>
  queryOptions({
    queryKey: ['timeline', 'count', scope.journal ?? null, scope.filters ?? {}],
    queryFn: async () =>
      parse(
        timelinePageSchema,
        await request('GET', `/api/v1/entries?${['limit=1', ...scopeParams(scope)].join('&')}`),
      ).total,
    staleTime: 0,
  })

export const searchQuery = (terms: string, scope: ListScope = {}) =>
  queryOptions({
    queryKey: ['search', terms, scope.journal ?? null, scope.filters ?? {}],
    queryFn: async (): Promise<SearchResponse> =>
      parse(
        searchResponseSchema,
        await request('POST', '/api/v1/search', {
          q: terms,
          ...(scope.journal ? { journalId: scope.journal } : {}),
          ...scope.filters,
        }),
      ),
    staleTime: 0,
  })

export const dayEntriesQuery = (day: string, journal?: string) =>
  queryOptions({
    queryKey: ['timeline', 'day', day, journal ?? null],
    queryFn: async () =>
      parse(
        timelinePageSchema,
        await request(
          'GET',
          `/api/v1/entries?${[`date=${day}`, ...scopeParams({ journal })].join('&')}`,
        ),
      ),
  })

/** The marks and numbers of one `YYYY-MM` month. Always fetched again when the calendar opens. */
export const calendarMonthQuery = (month: string, journal?: string) =>
  queryOptions({
    queryKey: ['timeline', 'calendar', month, journal ?? null],
    queryFn: async (): Promise<CalendarMonth> =>
      parse(
        calendarMonthSchema,
        await request(
          'GET',
          `/api/v1/calendar?${[`month=${month}`, ...scopeParams({ journal })].join('&')}`,
        ),
      ),
    staleTime: 0,
  })

/** Entries per month of one year, for the month picker. */
export const calendarYearQuery = (year: number, journal?: string) =>
  queryOptions({
    queryKey: ['timeline', 'year', year, journal ?? null],
    queryFn: async (): Promise<CalendarYear> =>
      parse(
        calendarYearSchema,
        await request(
          'GET',
          `/api/v1/calendar/year?${[`year=${String(year)}`, ...scopeParams({ journal })].join('&')}`,
        ),
      ),
    staleTime: 0,
  })

export const lookbacksQuery = (date: string, journal?: string, enabled = true) =>
  queryOptions({
    queryKey: ['timeline', 'lookbacks', date, journal ?? null],
    queryFn: async () =>
      parse(
        lookbacksResponseSchema,
        await request(
          'GET',
          `/api/v1/lookbacks?${[`date=${date}`, ...scopeParams({ journal })].join('&')}`,
        ),
      ),
    enabled,
  })

/** The question for a day, or `null` when Ma shows the plain greeting. */
export const promptQuery = (date: string, enabled = true) =>
  queryOptions({
    queryKey: ['prompt', date],
    queryFn: async (): Promise<string | null> =>
      parse(dailyPromptSchema, await request('GET', `/api/v1/me/prompt?date=${date}`)).text,
    enabled,
  })

export const nextPrompt = async (date: string): Promise<string | null> =>
  parse(dailyPromptSchema, await request('POST', '/api/v1/me/prompt/next', { date })).text

export const dismissPrompt = async (date: string) => {
  await request('POST', '/api/v1/me/prompt/dismiss', { date })
}

export const ownPromptsQuery = queryOptions({
  queryKey: ['prompts'],
  queryFn: async (): Promise<OwnPrompt[]> =>
    parse(ownPromptsResponseSchema, await request('GET', '/api/v1/prompts')).prompts,
})

export const createOwnPrompt = async (input: SavePrompt): Promise<OwnPrompt> =>
  parse(ownPromptSchema, await request('POST', '/api/v1/prompts', input))

export const updateOwnPrompt = async (id: string, input: SavePrompt): Promise<OwnPrompt> =>
  parse(ownPromptSchema, await request('PATCH', `/api/v1/prompts/${id}`, input))

export const deleteOwnPrompt = async (id: string) => {
  await request('DELETE', `/api/v1/prompts/${id}`)
}

export const journalsQuery = queryOptions({
  queryKey: ['journals'],
  queryFn: async (): Promise<JournalsResponse> =>
    parse(journalsResponseSchema, await request('GET', '/api/v1/journals')),
  staleTime: 5000,
})

export const createJournal = async (input: CreateJournal): Promise<Journal> =>
  parse(journalSchema, await request('POST', '/api/v1/journals', input))

export const updateJournal = async (id: string, input: UpdateJournal): Promise<Journal> =>
  parse(journalSchema, await request('PATCH', `/api/v1/journals/${id}`, input))

export const deleteJournal = async (id: string, input: DeleteJournal) => {
  await request('DELETE', `/api/v1/journals/${id}`, input)
}

export const createEntry = async (input: CreateEntry): Promise<Entry> =>
  parse(entryResponseSchema, await request('POST', '/api/v1/entries', input))

export const updateEntry = async (id: string, input: UpdateEntry): Promise<Entry> =>
  parse(entryResponseSchema, await request('PATCH', entryPath(id), input))

export const deleteEntry = async (id: string) => {
  await request('DELETE', entryPath(id))
}

export const entryRecordingsQuery = (entryId: string) =>
  queryOptions({
    queryKey: ['entries', entryId, 'recordings'],
    queryFn: async (): Promise<Recording[]> =>
      parse(recordingsResponseSchema, await request('GET', `${entryPath(entryId)}/recordings`)),
  })

export const audioUrl = (recordingId: string) => `/api/v1/recordings/${recordingId}/audio`

export const downloadUrl = (recordingId: string) => `${audioUrl(recordingId)}?download=1`

export const saveTranscript = async (recordingId: string, text: string): Promise<Transcript> =>
  parse(
    transcriptSchema,
    await request('PATCH', `/api/v1/recordings/${recordingId}/transcript`, { text }),
  )

export const retryRecording = async (recordingId: string): Promise<Recording> =>
  parse(recordingSchema, await request('POST', `/api/v1/recordings/${recordingId}/retry`))

export const transcriptionQuery = queryOptions({
  queryKey: ['admin', 'transcription'],
  queryFn: async (): Promise<TranscriptionStatus> =>
    parse(transcriptionStatusSchema, await request('GET', '/api/v1/admin/transcription')),
})

export const setTranscription = async (enabled: boolean): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('PUT', '/api/v1/admin/transcription', { enabled }))

const modelPath = (id: string) => `/api/v1/admin/transcription/models/${id}`

export const downloadModel = async (id: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('POST', `${modelPath(id)}/download`))

export const useModel = async (id: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('POST', `${modelPath(id)}/use`))

export const deleteModel = async (id: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('DELETE', modelPath(id)))

const providerPath = (id: string) => `/api/v1/admin/transcription/providers/${id}`

export const saveProviderKey = async (id: string, apiKey: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('PUT', `${providerPath(id)}/secrets`, { apiKey }))

export const removeProviderKey = async (id: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('DELETE', `${providerPath(id)}/secrets`))

/** Checks the typed key, or the saved one when none is given. */
export const testProviderKey = async (id: string, apiKey?: string): Promise<KeyTestResult> =>
  parse(
    keyTestResultSchema,
    await request('POST', `${providerPath(id)}/test`, apiKey === undefined ? {} : { apiKey }),
  )

export const useProvider = async (id: string): Promise<TranscriptionStatus> =>
  parse(transcriptionStatusSchema, await request('POST', `${providerPath(id)}/use`))

export const transcriptionAvailabilityQuery = queryOptions({
  queryKey: ['transcription', 'availability'],
  queryFn: async (): Promise<TranscriptionAvailability> =>
    parse(transcriptionAvailabilitySchema, await request('GET', '/api/v1/transcription')),
  staleTime: 0,
})

export const retranscribeRecording = async (
  recordingId: string,
  replaceEdited: boolean,
): Promise<Recording> =>
  parse(
    recordingSchema,
    await request(
      'POST',
      `/api/v1/recordings/${recordingId}/retranscribe`,
      replaceEdited ? { replaceEdited: true } : {},
    ),
  )

export const transcribeBacklog = async () => {
  await request('POST', '/api/v1/admin/transcription/backlog')
}

export const entryPhotosQuery = (entryId: string) =>
  queryOptions({
    queryKey: ['entries', entryId, 'photos'],
    queryFn: async (): Promise<Photo[]> =>
      parse(photosResponseSchema, await request('GET', `${entryPath(entryId)}/photos`)),
  })

export const photoUrl = (photoId: string) => `/api/v1/photos/${photoId}`

export const thumbUrl = (photoId: string) => `${photoUrl(photoId)}/thumb`

export const photoDownloadUrl = (photoId: string) => `${photoUrl(photoId)}?download=1`

export const deletePhoto = async (photoId: string) => {
  await request('DELETE', photoUrl(photoId))
}

/** Uploads one photo with XMLHttpRequest for progress. The part always has the same name, never the file's own. */
export function uploadPhoto(
  entryId: string,
  file: Blob,
  options: { onProgress?: (fraction: number) => void } = {},
): Promise<Photo> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    form.append(photoPartName, file, photoPartName)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${entryPath(entryId)}/photos`)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(event.loaded / event.total)
    }
    xhr.onerror = () => {
      reject(new ApiError(0, 'network'))
    }
    xhr.onload = () => {
      let json: unknown
      try {
        json = xhr.responseText ? JSON.parse(xhr.responseText) : undefined
      } catch {
        json = undefined
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parse(photoSchema, json))
        return
      }
      const parsed = errorResponseSchema.safeParse(json)
      reject(new ApiError(xhr.status, parsed.success ? parsed.data.error.code : 'unknown'))
    }
    xhr.send(form)
  })
}

export const usersQuery = queryOptions({
  queryKey: ['admin', 'users'],
  queryFn: async (): Promise<AdminUser[]> =>
    parse(adminUsersResponseSchema, await request('GET', '/api/v1/admin/users')).users,
})

export const demoAdminQuery = queryOptions({
  queryKey: ['admin', 'demo'],
  queryFn: async () => parse(demoAdminSchema, await request('GET', '/api/v1/admin/demo')),
  staleTime: 0,
})

export const demoGuestsQuery = queryOptions({
  queryKey: ['admin', 'demo', 'guests'],
  queryFn: async () =>
    parse(demoGuestListSchema, await request('GET', '/api/v1/admin/demo/guests')),
  staleTime: 0,
})

export const ownStatsQuery = queryOptions({
  queryKey: ['me', 'stats'],
  queryFn: async (): Promise<OwnStats> =>
    parse(ownStatsSchema, await request('GET', '/api/v1/me/stats')),
  staleTime: 0,
})

export const userStatsQuery = (id: string) =>
  queryOptions({
    queryKey: ['admin', 'user-stats', id],
    queryFn: async (): Promise<UserStats> =>
      parse(userStatsSchema, await request('GET', `/api/v1/admin/users/${id}/stats`)),
    staleTime: 0,
  })

export const createUser = async (input: CreateUser): Promise<AdminUser> =>
  parse(adminUserSchema, await request('POST', '/api/v1/admin/users', input))

export const updateUser = async (id: string, input: UpdateUser): Promise<AdminUser> =>
  parse(adminUserSchema, await request('PATCH', `/api/v1/admin/users/${id}`, input))

export const deleteUser = async (id: string, confirmUsername: string) => {
  await request('DELETE', `/api/v1/admin/users/${id}`, { confirmUsername })
}

/** Starts the three requests an entry page needs, so they are already on their way when the page renders. */
export const prefetchEntry = (client: QueryClient, id: string) => {
  // an error shows on the entry page when it asks again
  const ignore = () => undefined
  client.query(entryQuery(id)).catch(ignore)
  client.query(entryRecordingsQuery(id)).catch(ignore)
  client.query(entryPhotosQuery(id)).catch(ignore)
}

/** A list answered `journal_not_found`: the journal it asked for was deleted on another device. */
export const isJournalGone = (error: unknown) =>
  error instanceof ApiError && error.status === 404 && error.code === 'journal_not_found'
