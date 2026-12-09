const scriptUrl = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      appearance: 'interaction-only'
      'response-field': boolean
      callback: (token: string) => void
      'error-callback': () => void
      'expired-callback': () => void
      'timeout-callback': () => void
      'unsupported-callback': () => void
    },
  ) => string
  reset: (widgetId: string) => void
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let loading: Promise<TurnstileApi> | undefined

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = scriptUrl
    script.async = true
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile)
      else reject(new Error('turnstile did not start'))
    }
    script.onerror = () => {
      loading = undefined
      reject(new Error('turnstile did not load'))
    }
    document.head.append(script)
  })
  return loading
}

/** How long a pick waits for the check before it counts as failed. */
export const tokenWaitMs = 30_000

export interface Challenge {
  /** Resolves with a token once the check has passed. Rejects when the check fails. */
  token: () => Promise<string>
  destroy: () => void
}

/** Puts the bot check into `container`. It stays invisible unless Cloudflare needs a click. */
export function mountChallenge(container: HTMLElement, siteKey: string): Challenge {
  let widgetId: string | undefined
  let api: TurnstileApi | undefined
  let current: string | undefined
  let failed = false
  let waiting: { resolve: (token: string) => void; reject: (error: Error) => void }[] = []

  const settle = (token: string | undefined) => {
    current = token
    failed = token === undefined
    const pending = waiting
    waiting = []
    for (const waiter of pending) {
      if (token) waiter.resolve(token)
      else waiter.reject(new Error('the bot check failed'))
    }
  }

  let destroyed = false
  loadScript().then(
    (loaded) => {
      if (destroyed) return
      api = loaded
      try {
        widgetId = loaded.render(container, {
          sitekey: siteKey,
          appearance: 'interaction-only',
          'response-field': false,
          callback: (token) => {
            settle(token)
          },
          'error-callback': () => {
            settle(undefined)
          },
          'expired-callback': () => {
            current = undefined
          },
          'timeout-callback': () => {
            settle(undefined)
          },
          'unsupported-callback': () => {
            settle(undefined)
          },
        })
      } catch {
        settle(undefined)
      }
    },
    () => {
      settle(undefined)
    },
  )

  return {
    token: () => {
      if (current) return Promise.resolve(current)
      if (failed) return Promise.reject(new Error('the bot check failed'))
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting = waiting.filter((waiter) => waiter !== entry)
          reject(new Error('the bot check timed out'))
        }, tokenWaitMs)
        const entry = {
          resolve: (token: string) => {
            clearTimeout(timer)
            resolve(token)
          },
          reject: (error: Error) => {
            clearTimeout(timer)
            reject(error)
          },
        }
        waiting.push(entry)
      })
    },
    destroy: () => {
      destroyed = true
      if (api && widgetId !== undefined) api.remove(widgetId)
      settle(undefined)
    },
  }
}
