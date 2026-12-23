/** Who may open an APP, as the screen shows it and its owner changes it. */
import { api } from '../../../api/client'
import type { Input } from '../../../api/contract'
import { reachedBy } from './reach'
import { type App, type AppStore, useAppState } from './store'

/** `private`: the owner and the project's developers, which is where every APP starts. */
export type AccessLevel = Input<'apps.set_access'>['level']
export const accessLevels: readonly AccessLevel[] = ['private', 'members', 'link']

export type Access = App['access']
/** Something of the project a visitor with the link can read. */
export type Exposed = Access['exposes'][number]

/** The outside sites the owner could tick for visitors, and those they ticked. */
export type VisitorSites = { readonly shown: readonly string[]; readonly ticked: readonly string[] }

export type AccessControl = {
  readonly access: Access
  readonly live: boolean
  /** The outside sites the live version may reach, which visitors may be let reach too. */
  readonly reaches: readonly string[]
  /** Leaving 'link' closes the link. Choosing it agrees to show what `exposes` lists, also when it is open already. */
  set(level: AccessLevel, sites?: VisitorSites): Promise<void>
  /** A new link; the old one stops working. */
  replaceLink(): Promise<void>
}

export function useAccess(store: AppStore): AccessControl | null {
  const { app } = useAppState(store)
  if (!app) return null
  const target = { projectId: store.projectId, nodeId: store.nodeId }
  return {
    access: app.access,
    live: app.live !== null,
    reaches: reachedBy(app, app.versions.find((v) => v.live) ?? null),
    async set(level, sites = { shown: [], ticked: [] }) {
      const seen = { buildId: app.live?.buildId ?? null, shown: app.access.exposes.map((item) => item.id) }
      const input = { ...target, level, ...seen, visitorSites: [...sites.ticked], shownSites: [...sites.shown] }
      await api.call('apps.set_access', input).finally(store.load)
    },
    async replaceLink() {
      await api.call('apps.renew_link', target).finally(store.load)
    },
  }
}
