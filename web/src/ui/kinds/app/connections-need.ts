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

/** Everything this person is the one to give, as data. */
export function needsOf(connections: Connections | null, owner: boolean) {
  return (connections?.connections ?? []).flatMap((connection) => {
    const m = missing(connection, owner)
    return m ? [{ connection, ...m }] : []
  })
}
export type Need = ReturnType<typeof needsOf>[number]

/** What the bar says of the first of them. */
export function needOf(connections: Connections | null, owner: boolean) {
  const [first] = needsOf(connections, owner)
  if (!first) return null
  if (first.stale) return { words: first.what === 'key' ? t.changedPaste : t.login.changedChoose, press: t.look }
  const words =
    first.what === 'key'
      ? first.shared
        ? t.connectShared
        : t.connectYours
      : first.shared
        ? t.login.connectShared
        : t.login.connectYours
  return { words: words(hostOf(first.connection.url)), press: t.connect }
}

/**
 * The item worth offering with one press: what an agent suggested, or the only one that lists this site and lacks
 * nothing. `by` is null for the latter, which is Aina's own.
 */
export function recommended({ login }: Connection) {
  if (!login || login.state === 'set') return null
  if (login.suggested) return login.suggested
  const [only, ...others] = login.choices.filter((c) => c.sites !== null && c.missing?.length === 0)
  return only && !others.length ? { item: only, by: null, note: null, lacks: null } : null
}
