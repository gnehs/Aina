import { useSyncExternalStore } from 'react'

/** A place in the title bar that a page, loaded later, puts something into with a portal. */
export function slot() {
  let at: HTMLElement | null = null
  const listeners = new Set<() => void>()
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }
  return {
    /** The `ref` of the element that is the place. */
    ref: (el: HTMLElement | null) => {
      at = el
      for (const l of listeners) l()
    },
    useAt: () => useSyncExternalStore(subscribe, () => at),
  }
}
