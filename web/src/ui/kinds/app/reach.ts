/** Where an app may go, as the screen says it (docs/decisions/54). */
import { needsOf } from './connections-need'
import type { App, Connections, Version } from './store'

const ofSite = (site: string) => `https://${site}`

/** Where a version's pages may go now. */
export const reachedBy = (app: Pick<App, 'reach'>, version: Pick<Version, 'sites'> | null) =>
  version?.sites.filter((site) => app.reach.open.includes(ofSite(site))) ?? []

/** `new`: going live opens it. `off`: nobody opened it, and going live does not. */
export type Reach = 'open' | 'closed' | 'new' | 'off'
export type ReachRow = { readonly address: string; readonly reach: Reach }

type Named = Pick<Version, 'sites' | 'connects' | 'opens'>

/** Every address the versions looked at name, then those the owner closed that none of them names. */
export function reachRows(app: Pick<App, 'reach'>, versions: readonly (Named | null | undefined)[]): ReachRow[] {
  const looked = versions.filter((v): v is Named => Boolean(v))
  const named = looked.flatMap((v) => [...v.sites.map(ofSite), ...v.connects.map((c) => c.url)])
  const opening = new Set(looked.flatMap((v) => v.opens))
  const { open, closed } = app.reach
  return [...new Set([...named, ...closed])].map((address) => ({
    address,
    reach: open.includes(address) ? 'open' : closed.includes(address) ? 'closed' : opening.has(address) ? 'new' : 'off',
  }))
}

/**
 * What in the connections waits for this person. Each has a name of its own, so that one they have seen does not
 * open the section again after they closed it.
 */
export const reachMatters = (rows: readonly ReachRow[], connections: Connections | null, owner: boolean): string[] => [
  ...(owner ? rows.filter((r) => r.reach === 'new').map((r) => `new ${r.address}`) : []),
  ...needsOf(connections, owner).map((m) => `${m.stale ? 'stale' : 'none'} ${m.connection.name} ${m.connection.url}`),
]
