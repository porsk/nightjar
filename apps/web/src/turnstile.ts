const scriptUrl = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      appearance: 'interaction-only'
      callback: (token: string) => void
      'error-callback': () => void
      'expired-callback': () => void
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
      widgetId = loaded.render(container, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        callback: (token) => {
          settle(token)
        },
        'error-callback': () => {
          settle(undefined)
        },
        'expired-callback': () => {
          current = undefined
        },
      })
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
        waiting.push({ resolve, reject })
      })
    },
    destroy: () => {
      destroyed = true
      if (api && widgetId !== undefined) api.remove(widgetId)
      settle(undefined)
    },
  }
}
