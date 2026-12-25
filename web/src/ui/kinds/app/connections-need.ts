/** What the bar above an app asks of the person looking at it, about its connections. */
import { text } from '../../../text'
import type { Connection, Connections } from './store'

const t = text.app.connect

export const hostOf = (url: string) => new URL(url).host

/** The address a key was pasted for or a login chosen for, when the connection has another one now. */
export const movedFrom = (wasFor: string | null, url: string): string | null =>
  wasFor !== null && wasFor !== url ? wasFor : null

/**
 * What this person is the one to give, when the app is without it: there is none, or what was given no longer
 * counts. Null also while the address is one they cannot give it for: the owner said no, or has not yet.
 */
function missing(c: Connection, owner: boolean) {
  if (c.reach === 'closed' || (!owner && c.reach !== 'open')) return null
  const of = c.login?.of ?? c.key?.of
  if (of !== 'each' && !(of === 'project' && owner)) return null
  const state = c.login?.state ?? (of === 'each' ? c.yourKey : c.sharedKey)
  if (state !== 'none' && state !== 'stale') return null
  return { what: c.login ? ('login' as const) : ('key' as const), shared: of === 'project', stale: state === 'stale' }
}

export function needOf(connections: Connections | null, owner: boolean) {
  for (const c of connections?.connections ?? []) {
    const m = missing(c, owner)
    if (!m) continue
    if (m.stale) return { words: m.what === 'key' ? t.changedPaste : t.login.changedChoose, press: t.look }
    const words =
      m.what === 'key'
        ? m.shared
          ? t.connectShared
          : t.connectYours
        : m.shared
          ? t.login.connectShared
          : t.login.connectYours
    return { words: words(hostOf(c.url)), press: t.connect }
  }
  return null
}
