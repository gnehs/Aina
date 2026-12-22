/** Who may open an APP, as the screen shows it and its owner changes it. */
import { api } from '../../../api/client'
import type { Input } from '../../../api/contract'
import { type App, type AppStore, useAppState } from './store'

/** `private`: the owner and the project's developers, which is where every APP starts. */
export type AccessLevel = Input<'apps.set_access'>['level']
export const accessLevels: readonly AccessLevel[] = ['private', 'members', 'link']

export type Access = App['access']
/** Something of the project a visitor with the link can read. */
export type Exposed = Access['exposes'][number]

export type AccessControl = {
  readonly access: Access
  readonly live: boolean
  /** Leaving 'link' closes the link. Choosing it agrees to show what `exposes` lists, also when it is open already. */
  set(level: AccessLevel): Promise<void>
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
    async set(level) {
      const seen = { buildId: app.live?.buildId ?? null, shown: app.access.exposes.map((item) => item.id) }
      await api.call('apps.set_access', { ...target, level, ...seen }).finally(store.load)
    },
    async replaceLink() {
      await api.call('apps.renew_link', target).finally(store.load)
    },
  }
}
