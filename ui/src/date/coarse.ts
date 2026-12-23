import { useSyncExternalStore } from 'react'

const query = () => window.matchMedia('(pointer: coarse)')

function subscribe(changed: () => void) {
  const media = query()
  media.addEventListener('change', changed)
  return () => media.removeEventListener('change', changed)
}

/** A finger is the main pointer: the system's own date and time wheels are the better pickers there. */
export const useCoarse = () =>
  useSyncExternalStore(
    subscribe,
    () => query().matches,
    () => false,
  )
