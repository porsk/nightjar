import { appVersion } from '@nightjar/shared/version'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { App } from './app.tsx'
import { createQueryClient } from './query-client.ts'
import { FakeXhr, recording, uploadState } from './test-browser.ts'

type Handler = () => Response | Promise<Response>

export const json = (body: unknown, status = 200) => Response.json(body, { status })

export const apiError = (status: number, code: string) =>
  json({ error: { code, message: 'x' } }, status)

export const me = {
  id: 'u1',
  username: 'owner',
  name: 'Örs',
  isAdmin: true,
  uiLanguage: 'en',
  entryLanguage: 'en',
  timeZone: 'Europe/Budapest',
  theme: 'system',
  currentJournalId: null,
  introSeen: true,
  lastSeenVersion: appVersion,
  createdByAdmin: false,
  lookbacks: true,
  dailyPrompt: false,
  promptSource: 'all',
}

/** Answers fetch calls by "METHOD /path". Returns the calls made so tests can check bodies. */
export function stubApi(handlers: Record<string, Handler>) {
  const calls: { key: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${path}`
      calls.push({ key, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
      const handler = handlers[key]
      if (!handler) throw new Error(`unexpected request ${key}`)
      return handler()
    }),
  )
  return calls
}

/** Shows where the router is, so tests can read the path and the history state. Its hidden button steps one back in the history. */
function LocationProbe() {
  const navigate = useNavigate()
  const { pathname, search, state } = useLocation() as {
    pathname: string
    search: string
    state: unknown
  }
  return (
    <span hidden data-testid="location" data-state={JSON.stringify(state)} data-search={search}>
      {pathname}
      <button
        type="button"
        data-testid="history-back"
        onClick={() => {
          void navigate(-1)
        }}
      />
    </span>
  )
}

type Place = string | { pathname: string; state: unknown }

/** Renders the app at a path. Several paths make a history, and the last one is shown. Pass a client to keep the cache between renders. */
export function renderApp(path: Place | Place[], client = createQueryClient()) {
  const history = Array.isArray(path) ? path : [path]
  const rendered = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={history} initialIndex={history.length - 1}>
        <LocationProbe />
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return Object.assign(rendered, { client })
}

/** The greeting heading of Ma in any language and at any hour of the day. */
export const greeting = /^(Good (morning|afternoon|evening)|Jó (reggelt|napot|estét))/

/** The Hungarian greeting heading at any hour. */
export const greetingHu = /^Jó (reggelt|napot|estét)/

/** The upload routes of a one-part upload that works. Tests replace single routes to break them. */
export const uploadRoutes = (state: object = uploadState()): Record<string, Handler> => ({
  'POST /api/v1/uploads': () => json(state, 201),
  'GET /api/v1/uploads/u1': () => json(state),
  'POST /api/v1/uploads/u1/complete': () => json(recording(), 201),
  'DELETE /api/v1/uploads/u1': () => new Response(null, { status: 204 }),
})

/** Waits for the `index`th part request and answers it. */
export async function answerPart(index = 0, status = 204) {
  await waitFor(() => {
    if (FakeXhr.instances.length <= index) throw new Error(`no part request ${String(index)} yet`)
  })
  await act(async () => {
    FakeXhr.instances[index]?.respond(
      status,
      status < 300 ? undefined : { error: { code: 'internal_error', message: 'x' } },
    )
    await Promise.resolve()
  })
}
