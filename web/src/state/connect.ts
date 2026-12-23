import { useSyncExternalStore } from 'react'

/**
 * An agent's link is /connect#WDJB-MJHT. The code sits after '#', so it is sent nowhere; it is taken out
 * of the address as soon as it is read, and kept in this tab for as long as logging in takes, a trip to
 * an identity service included.
 */
export const connectPath = '/connect'
const codeKey = 'aina-connect-code'

const listeners = new Set<() => void>()
/** Where the browser keeps nothing, the code still lasts until the page goes. */
let code: string | null = null

const stored = (): string | null => {
  try {
    return sessionStorage.getItem(codeKey)
  } catch {
    return null
  }
}
const store = (value: string | null) => {
  try {
    if (value === null) sessionStorage.removeItem(codeKey)
    else sessionStorage.setItem(codeKey, value)
  } catch {
    // Storage can be blocked; the person then types the code.
  }
}

export function setConnectCode(next: string | null) {
  code = next
  store(next)
  for (const l of listeners) l()
}

const readAddress = () => {
  if (location.pathname !== connectPath) return
  const given = location.hash.slice(1)
  if (!given) return
  history.replaceState(history.state, '', location.pathname + location.search)
  setConnectCode(given.slice(0, 40))
}
code = stored()
readAddress()
// Another link opened in this tab changes nothing but what is after '#'.
window.addEventListener('hashchange', readAddress)

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useConnectCode = (): string | null => useSyncExternalStore(subscribe, () => code)
