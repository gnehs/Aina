/** Where an app may go, as the screen says it (docs/decisions/54). */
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

/** What the connections of an APP list: the addresses, and the keys and items left from what it declared before. */
export function reachOfApp(app: App, preview: Version | null, connections: Connections | null) {
  const rows = reachRows(app, [preview, app.versions.find((v) => v.live), app.versions[0]])
  // Someone who may not see the versions still has their own key to paste.
  for (const { url, reach } of connections?.connections ?? []) {
    if (!rows.some((r) => r.address === url)) rows.push({ address: url, reach: reach === 'new' ? 'off' : reach })
  }
  return { rows, services: connections?.connections ?? [], kept: connections?.kept ?? [] }
}
