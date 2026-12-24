/** What the bar above an app asks of the person looking at it, about its connections. */
import { text } from '../../../text'
import type { Connection, Connections } from './store'

const t = text.app.connect

export const hostOf = (url: string) => new URL(url).host

/** The address the key was pasted for, when the connection has another one now. */
export const movedFrom = (c: Pick<Connection, 'url' | 'keyWasFor'>): string | null =>
  c.keyWasFor !== null && c.keyWasFor !== c.url ? c.keyWasFor : null

/**
 * The key this person is the one to paste, when the app is without it: there is none, or what was pasted no
 * longer counts. Null also while the address is one they cannot paste for: the owner said no, or has not yet.
 */
function missingKey(c: Connection, owner: boolean) {
  if (c.reach === 'closed' || (!owner && c.reach !== 'open')) return null
  const state = c.key?.of === 'each' ? c.yourKey : owner ? c.sharedKey : null
  return state === 'none' || state === 'stale' ? state : null
}

export function needOf(connections: Connections | null, owner: boolean) {
  const missing = connections?.connections.find((c) => missingKey(c, owner))
  if (!missing) return null
  if (missingKey(missing, owner) === 'stale') return { words: t.changedPaste, press: t.look }
  const words = missing.key?.of === 'project' ? t.connectShared : t.connectYours
  return { words: words(hostOf(missing.url)), press: t.connect }
}
