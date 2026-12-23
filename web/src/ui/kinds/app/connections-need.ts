/** What the bar above an app asks of the person looking at it, about its connections. */
import { text } from '../../../text'
import type { Connection, Connections } from './store'

const t = text.app.connect

type Asked = Pick<Connection, 'url' | 'key' | 'write' | 'agreedBefore'>
/** What differs from what was agreed to last, when that was for the same address. */
export const changedAt = ({ url, key, write, agreedBefore: before }: Asked) =>
  before?.url === url && JSON.stringify([before.key, before.write]) !== JSON.stringify([key, write]) ? before : null

export const hostOf = (url: string) => new URL(url).host

/** The address this person agreed to or pasted a key for, when the connection has another one now. */
export function movedFrom(c: Connection): string | null {
  const was = c.agreed ? c.keyWasFor : (c.agreedBefore?.url ?? c.keyWasFor)
  return was !== null && was !== c.url ? was : null
}

/**
 * What someone is told to be sure of before a new address counts: the owner before agreeing, others before
 * pasting. Null when there is nothing for them to do but wait: the key is the owner's, there is none, or the
 * address is again the one their key was pasted for.
 */
export function moveAsks(c: Connection, owner: boolean): 'agree' | 'paste' | null {
  if (owner) return 'agree'
  return c.key?.of === 'each' && c.keyWasFor !== null && c.keyWasFor !== c.url ? 'paste' : null
}

/** `atPublish`: the owner is asked to put a version live, which asks them to agree in the same dialog. */
export function needOf(connections: Connections | null, owner: boolean, atPublish: boolean) {
  const list = connections?.connections ?? []
  const waiting = owner && !atPublish ? list.filter((c) => !c.agreed) : []
  if (waiting.length) return { words: waiting.some(movedFrom) ? t.waitingMoved : t.waiting, press: t.look }
  const missing = list.find((c) => c.agreed && c.yourKey !== null && c.yourKey !== 'set')
  if (!missing) return null
  return movedFrom(missing)
    ? { words: t.yoursMoved, press: t.look }
    : { words: t.connectYours(hostOf(missing.url)), press: t.connect }
}
