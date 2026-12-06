import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { loadLanguage } from './i18n/index.ts'
import { FakeEventSource, FakeIntersectionObserver } from './test-fakes.ts'

// Tests switch languages freely, so both catalogues are there from the start.
await Promise.all([loadLanguage('hu'), loadLanguage('en')])

// Plain assignments, so tests that call vi.unstubAllGlobals() keep them.
Object.assign(globalThis, {
  EventSource: FakeEventSource,
  IntersectionObserver: FakeIntersectionObserver,
  matchMedia: (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }) as unknown as MediaQueryList,
})

// The first import of a lazy route is slow while many test files run at once: wait longer before giving up.
configure({ asyncUtilTimeout: 5000 })

beforeEach(() => {
  FakeEventSource.instances = []
  FakeIntersectionObserver.instances = []
  window.scrollTo = vi.fn()
})

afterEach(cleanup)
