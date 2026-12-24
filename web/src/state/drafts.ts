/**
 * Which drafts this person has opened, so that a new one can be pointed out. Kept in this browser, one list
 * for each account; what is no longer a draft is dropped from it.
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { Me, Project, ProjectId } from '../domain'

const keyOf = (me: Me['id']) => `aina-drafts-seen:${me}`

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const parse = (raw: string | null): ReadonlySet<string> => {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  // Another tab of this browser opened one.
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

/** Call with every project the person has, once they are read: the ones that are gone are forgotten. */
export function noteDrafts(me: Me['id'], projects: readonly Project[], open: ProjectId | null) {
  const key = keyOf(me)
  const before = read(key)
  const seen = parse(before)
  const next = JSON.stringify(
    projects.filter((p) => p.lifecycle === 'draft' && (seen.has(p.id) || p.id === open)).map((p) => p.id),
  )
  if (next === (before ?? '[]')) return
  try {
    localStorage.setItem(key, next)
  } catch {
    // Storage can be blocked; the dot then stays.
    return
  }
  for (const listener of listeners) listener()
}

/** The drafts the person has not opened yet. */
export function useNewDrafts(me: Me['id'] | undefined, projects: readonly Project[]): ReadonlySet<string> {
  const raw = useSyncExternalStore(subscribe, () => (me ? read(keyOf(me)) : null))
  return useMemo(() => {
    const seen = parse(raw)
    return new Set(projects.filter((p) => me && p.lifecycle === 'draft' && !seen.has(p.id)).map((p) => p.id))
  }, [me, projects, raw])
}
