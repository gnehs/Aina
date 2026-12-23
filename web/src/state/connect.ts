import { useSyncExternalStore } from 'react'
import { plainCode, shownCode } from '../../../server/src/core/connect'

/**
 * A request to be connected has an address of its own, /connect/WDJB-MJHT, and the code is kept nowhere
 * else: a reload, logging in, a trip to an identity service and another browser all lead to the same
 * request. /connect itself is only where a code is typed.
 */
export const connectPath = '/connect'

export const isConnectPage = (path: string): boolean => path === connectPath || path.startsWith(`${connectPath}/`)

export function codeInAddress(): string | null {
  if (!location.pathname.startsWith(`${connectPath}/`)) return null
  const given = location.pathname.slice(connectPath.length + 1)
  try {
    return decodeURIComponent(given).slice(0, 40) || null
  } catch {
    return given.slice(0, 40)
  }
}

const listeners = new Set<() => void>()

/** To the address of the request a person typed the code of, however they typed it. */
export function goToConnect(typed: string) {
  history.pushState(null, '', `${connectPath}/${shownCode(plainCode(typed))}`)
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  window.addEventListener('popstate', l)
  return () => {
    listeners.delete(l)
    window.removeEventListener('popstate', l)
  }
}
export const useConnectCode = (): string | null => useSyncExternalStore(subscribe, codeInAddress)
