import { todayIn } from '@nightjar/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { meQuery } from './api.ts'

const checkEveryMs = 60_000

/**
 * The day in the user's saved time zone. It is checked again when the tab is shown, when the window gets focus
 * and every minute, and the component only re-renders when the day changes.
 */
export function useToday() {
  const timeZone = useQuery(meQuery).data?.timeZone ?? 'UTC'
  const [today, setToday] = useState(() => todayIn(timeZone, new Date()))
  useEffect(() => {
    const check = () => {
      setToday(todayIn(timeZone, new Date()))
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check()
    }
    check()
    const timer = setInterval(check, checkEveryMs)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', check)
    }
  }, [timeZone])
  return today
}
