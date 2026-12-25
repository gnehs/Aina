import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onBack } from '../api/connection'
import { today } from './kinds/database/dates'

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = matchMedia(query)
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    },
    () => matchMedia(query).matches,
  )
}

export const useIsWide = () => useMediaQuery('(min-width: 768px)')

/** How much of the page's lower edge an on-screen keyboard covers. iOS lays it over the page. */
export function useCovered(): number {
  const [covered, setCovered] = useState(0)
  useEffect(() => {
    const seen = window.visualViewport
    if (!seen) return
    const measure = () =>
      setCovered(seen.scale === 1 ? Math.max(0, Math.round(innerHeight - seen.height - seen.offsetTop)) : 0)
    measure()
    seen.addEventListener('resize', measure)
    seen.addEventListener('scroll', measure)
    return () => {
      seen.removeEventListener('resize', measure)
      seen.removeEventListener('scroll', measure)
    }
  }, [])
  return covered
}

/** Today, also once midnight has gone by with the page open, or while the machine was asleep. */
export function useToday(): string {
  const [day, setDay] = useState(today)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const look = () => {
      setDay(today())
      clearTimeout(timer)
      const now = new Date()
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer = setTimeout(look, midnight.getTime() - now.getTime())
    }
    look()
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('focus', look)
    }
  }, [])
  return day
}

const AGAIN_MS = 4000

/** While `failed` and the page is in front, tries again every few seconds, and as soon as Aina can be reached. */
export function useTryAgain(failed: boolean, attempt: () => unknown) {
  const latest = useRef(attempt)
  latest.current = attempt
  useEffect(() => {
    if (!failed) return
    let trying = false
    const again = async () => {
      if (trying) return
      trying = true
      try {
        await latest.current()
      } finally {
        trying = false
      }
    }
    const timer = setInterval(() => document.visibilityState === 'visible' && void again(), AGAIN_MS)
    const stop = onBack(() => void again())
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [failed])
}
