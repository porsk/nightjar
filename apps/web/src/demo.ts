import { useQuery } from '@tanstack/react-query'
import { demoStatusQuery, meQuery } from './api.ts'

const guestFlag = 'demoGuest'

/** Runs a storage call; blocked storage only loses the "demo ended" hint. */
function withStorage<T>(call: (storage: Storage) => T, fallback: T): T {
  try {
    return call(localStorage)
  } catch {
    return fallback
  }
}

/** Remembers in this browser that a guest was started, so a gone guest shows "the demo ended". */
export const rememberGuest = () => {
  withStorage((storage) => {
    storage.setItem(guestFlag, '1')
  }, undefined)
}

export const forgetGuest = () => {
  withStorage((storage) => {
    storage.removeItem(guestFlag)
  }, undefined)
}

export const hadGuest = () => withStorage((storage) => storage.getItem(guestFlag) === '1', false)

const hourMs = 3_600_000

/** Whole hours left, rounded down. 0 means under an hour. */
export const hoursLeft = (expiresAt: string, now = Date.now()) =>
  Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / hourMs))

/** When the signed-in guest is deleted, or null for a real account. */
export const useGuestExpiry = () => useQuery(meQuery).data?.guestExpiresAt ?? null

/** The guest's limits and what is used. Asked only for a guest. */
export function useDemoStatus() {
  const guest = useGuestExpiry() !== null
  return useQuery({ ...demoStatusQuery, enabled: guest }).data
}
