import { useQuery } from '@tanstack/react-query'
import { demoStatusQuery, meQuery } from './api.ts'

const guestFlag = 'demoGuest'

/** Remembers in this browser that a guest was started, so a gone guest shows "the demo ended". */
export const rememberGuest = () => {
  localStorage.setItem(guestFlag, '1')
}

export const forgetGuest = () => {
  localStorage.removeItem(guestFlag)
}

export const hadGuest = () => localStorage.getItem(guestFlag) === '1'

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
