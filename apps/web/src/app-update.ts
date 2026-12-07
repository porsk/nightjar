import { useSyncExternalStore } from 'react'

let updateReady = false
let registration: ServiceWorkerRegistration | undefined
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Called when a newer app is installed and waiting for a reload. */
export function markUpdateReady() {
  updateReady = true
  for (const listener of listeners) listener()
}

export function rememberRegistration(next: ServiceWorkerRegistration | undefined) {
  registration = next
}

/** Asks the browser to fetch a new `sw.js` now, for example right after the server came back. */
export function checkForUpdate() {
  void registration?.update().catch(() => undefined)
}

export function useUpdateReady() {
  return useSyncExternalStore(subscribe, () => updateReady)
}

/** Forgets the state between tests. */
export function resetAppUpdate() {
  updateReady = false
  registration = undefined
}
