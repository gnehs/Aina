import { useSyncExternalStore } from 'react'
import type { ProjectId } from '../domain'

/**
 * An agent's link is /connect#WDJB-MJHT. The code sits after '#', so it is sent nowhere; it is taken out
 * of the address as soon as it is read, and kept in this tab for as long as logging in takes, a trip to
 * an identity service included.
 */
export const connectPath = '/connect'
const codeKey = 'aina-connect-code'
const projectKey = 'aina-connect-project'
/** Long enough to copy the prompt and come back with the agent's link. */
const projectForMs = 60 * 60_000

const listeners = new Set<() => void>()
/** Where the browser keeps nothing, the code still lasts until the page goes. */
let code: string | null = null

const stored = (storage: () => Storage, key: string): string | null => {
  try {
    return storage().getItem(key)
  } catch {
    return null
  }
}
const store = (storage: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) storage().removeItem(key)
    else storage().setItem(key, value)
  } catch {
    // Storage can be blocked; the person then types the code, or ticks the project.
  }
}
const tab = () => sessionStorage
const browser = () => localStorage

export function setConnectCode(next: string | null) {
  code = next
  store(tab, codeKey, next)
  for (const l of listeners) l()
}

const readAddress = () => {
  if (location.pathname !== connectPath) return
  const given = location.hash.slice(1)
  if (!given) return
  history.replaceState(history.state, '', location.pathname + location.search)
  setConnectCode(given.slice(0, 40))
}
code = stored(tab, codeKey)
readAddress()
// Another link opened in this tab changes nothing but what is after '#'.
window.addEventListener('hashchange', readAddress)

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const useConnectCode = (): string | null => useSyncExternalStore(subscribe, () => code)

/**
 * The project whose settings the person came from, ticked for them on the page that decides. It is kept
 * by this browser and never read from a link: whoever sends a link must not tick anything.
 */
export function rememberConnectProject(userId: string, projectId: ProjectId) {
  store(browser, projectKey, JSON.stringify({ userId, projectId, at: Date.now() }))
}

export function connectProject(userId: string): ProjectId | null {
  try {
    const kept = JSON.parse(stored(browser, projectKey) ?? 'null') as Record<string, unknown> | null
    const age = Date.now() - Number(kept?.at)
    return kept?.userId === userId && age >= 0 && age < projectForMs ? (String(kept.projectId) as ProjectId) : null
  } catch {
    return null
  }
}

export const forgetConnectProject = () => store(browser, projectKey, null)
