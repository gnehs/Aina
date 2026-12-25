/** What the first page of an APP's details says beside a row when something there waits to be done. */

import { needsOf } from './connections-need'
import type { ReachRow } from './reach'
import { requestIn, waitingIn } from './standing'
import type { App, Connections } from './store'

export type ReachNeed = 'pasteKey' | 'chooseItem' | 'pasteAgain' | 'chooseAgain' | 'newAddress'

/** The same one the bar above the app asks for comes first; an address going live would open is the owner's. */
export function reachNeed(
  rows: readonly ReachRow[],
  connections: Connections | null,
  owner: boolean,
): ReachNeed | null {
  const [first] = needsOf(connections, owner)
  if (first) {
    const key = first.what === 'key'
    if (first.stale) return key ? 'pasteAgain' : 'chooseAgain'
    return key ? 'pasteKey' : 'chooseItem'
  }
  return owner && rows.some((r) => r.reach === 'new') ? 'newAddress' : null
}

export type VersionsNeed =
  { readonly state: 'building' | 'failed' } | { readonly state: 'waiting'; readonly number: number }

type Built = Parameters<typeof waitingIn<App['versions'][number]>>[0] & {
  readonly building: boolean
  readonly latest: { readonly ok: boolean } | null
}

/** A build under way, then one that failed, then a version that waits: the one asked for before the newest. */
export function versionsNeed(app: Built): VersionsNeed | null {
  if (app.building) return { state: 'building' }
  if (app.latest && !app.latest.ok) return { state: 'failed' }
  const waiting = requestIn(app) ?? waitingIn(app)[0]
  return waiting ? { state: 'waiting', number: waiting.number ?? 0 } : null
}
