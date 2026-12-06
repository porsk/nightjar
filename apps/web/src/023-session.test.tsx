import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './i18n/index.ts'
import { timelineQuery } from './api.ts'
import { chunkIsGone, reloadOnceOnPreloadError } from './preload-error.ts'
import { createQueryClient } from './query-client.ts'
import { apiError, json, me, renderApp, stubApi } from './test-utils.tsx'
import { pageOf, timelineItem } from './test-journals.ts'
import { flattenPages, takeHeadStale, markHeadStale, type TimelineData } from './timeline-cache.ts'
import { forgetUserData } from './session.ts'

describe('023-performance: what a signed-out user leaves behind', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('AC-14: after sign-out the next user in the same tab never sees the first user’s list', async () => {
    const client = createQueryClient()
    const a: TimelineData = {
      pages: [
        {
          items: [timelineItem({ id: 'a1', excerpt: 'only for Anna' })],
          nextCursor: null,
          total: null,
        },
      ],
      pageParams: [''],
    }
    client.setQueryData(timelineQuery().queryKey, a)
    let who: 'anna' | 'bela' | null = 'anna'
    stubApi({
      'GET /api/v1/setup': () => json({ needed: false }),
      'GET /api/v1/me': () =>
        who ? json({ ...me, id: who, name: who }) : apiError(401, 'unauthorized'),
      'POST /api/v1/auth/sign-out': () => {
        who = null
        return json({ success: true })
      },
      'POST /api/v1/auth/sign-in/username': () => {
        who = 'bela'
        return json({})
      },
      'GET /api/v1/entries?limit=30': () =>
        pageOf([timelineItem({ id: 'b1', excerpt: 'only for Béla' })]),
      'GET /api/v1/journals': () => json({ journals: [], total: 0 }),
    })
    const user = userEvent.setup()
    const view = renderApp('/settings/account', client)
    await user.click(await screen.findByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Welcome back.' })
    expect(client.getQueryData(timelineQuery().queryKey)).toBeUndefined()

    await user.type(screen.getByLabelText('Username'), 'bela')
    await user.type(screen.getByLabelText('Password'), 'correct horse')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => {
      expect(view.getByTestId('location')).toHaveTextContent('/')
    })
    await user.click((await screen.findAllByRole('link', { name: 'Timeline' }))[0] as HTMLElement)
    expect(await screen.findByText('only for Béla')).toBeInTheDocument()
    expect(screen.queryByText('only for Anna')).not.toBeInTheDocument()
  })

  it('AC-14: forgetting a user drops their lists and the lists waiting for a head refresh, and keeps /me', () => {
    const client = createQueryClient()
    client.setQueryData(['timeline', 'day', '2026-11-26', null], { items: [] })
    client.setQueryData(['entries', 'e1'], { id: 'e1' })
    client.setQueryData(['me'], me)
    markHeadStale(['timeline', 'pages', null, {}])
    forgetUserData(client)
    expect(client.getQueryData(['timeline', 'day', '2026-11-26', null])).toBeUndefined()
    expect(client.getQueryData(['entries', 'e1'])).toBeUndefined()
    expect(client.getQueryData(['me'])).toEqual(me)
    expect(takeHeadStale(['timeline', 'pages', null, {}])).toBe(false)
  })

  it('AC-13: an entry that a refetched page repeats shows once', () => {
    const data = {
      pages: [
        {
          items: [timelineItem({ id: 'x' }), timelineItem({ id: 'y' })],
          nextCursor: 'c',
          total: null,
        },
        {
          items: [timelineItem({ id: 'y' }), timelineItem({ id: 'z' })],
          nextCursor: null,
          total: null,
        },
      ],
    }
    expect(flattenPages(data).map((item) => item.id)).toEqual(['x', 'y', 'z'])
    expect(flattenPages(undefined)).toEqual([])
  })
})

describe('023-performance: a chunk that fails to load', () => {
  const memory = () => {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value)
      },
    }
  }

  it('AC-25: the page reloads once, then leaves a missing chunk alone for a while', () => {
    const storage = memory()
    const reload = vi.fn()
    expect(reloadOnceOnPreloadError(storage, reload, 1_000_000)).toBe(true)
    expect(reloadOnceOnPreloadError(storage, reload, 1_005_000)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reloadOnceOnPreloadError(storage, reload, 1_040_000)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('AC-25: only a file the server no longer has counts as a lost chunk', async () => {
    const error = new Error(
      'Failed to fetch dynamically imported module: https://x.test/assets/settings-abc.js',
    )
    const answer = (status: number) => () => Promise.resolve(new Response(null, { status }))
    expect(await chunkIsGone(error, answer(404) as typeof fetch)).toBe(true)
    expect(await chunkIsGone(error, answer(200) as typeof fetch)).toBe(false)
    expect(await chunkIsGone(error, () => Promise.reject(new Error('offline')))).toBe(false)
    expect(await chunkIsGone(new Error('something else'))).toBe(false)
  })

  it('AC-25: without usable storage it does not reload', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => undefined,
    }
    const reload = vi.fn()
    expect(reloadOnceOnPreloadError(broken, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})
