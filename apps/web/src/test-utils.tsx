import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { vi } from 'vitest'
import { MemoryRouter, useLocation } from 'react-router'
import { App } from './app.tsx'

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

/** Shows where the router is, so tests can read the path and the history state. */
function LocationProbe() {
  const { pathname, search, state } = useLocation() as {
    pathname: string
    search: string
    state: unknown
  }
  return (
    <span hidden data-testid="location" data-state={JSON.stringify(state)} data-search={search}>
      {pathname}
    </span>
  )
}

type Place = string | { pathname: string; state: unknown }

/** Renders the app at a path. Several paths make a history, and the last one is shown. */
export function renderApp(path: Place | Place[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const history = Array.isArray(path) ? path : [path]
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={history} initialIndex={history.length - 1}>
        <LocationProbe />
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
