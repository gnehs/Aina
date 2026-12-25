import type { Apps } from '../apps/service'
import type { WriteMeta } from '../changes/committer'
import { siteAddress } from '../core/apps'
import type { AppReachChange } from '../core/change'
import { fail } from '../core/errors'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import type { Gone, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import { eventRecord } from './services'

type Deps = { readonly aina: AinaDb; readonly stores: ProjectStores }

/** Writes down that addresses were opened or closed to an app, with the change itself. */
export function recordReach(
  { aina, stores }: Deps,
  project: ProjectId,
  meta: WriteMeta,
  detail: Omit<AppReachChange, 'change'>,
  fn: () => void,
): void {
  aina.withEvent(project, eventRecord(meta, 0, { change: 'app_reach', ...detail }), fn)
  stores.drainEvents(project)
}

/**
 * Which addresses each app may reach (docs/decisions/54). Going live opens the new ones (apps/going-live.ts);
 * from then on only the owner says.
 */
export function createAppReach(deps: Deps & { readonly apps: Apps['project'] }) {
  const { aina, apps } = deps

  return {
    /**
     * Pages opened from now on cannot reach what was closed, and pages open now load again at their next
     * request. What its server has on the way there ends.
     */
    set(h: Handle<'manage', 'owner'>, meta: WriteMeta, nodeId: NodeId, address: string, open: boolean) {
      if (!apps.knows(h, nodeId, address)) return fail.notAllowed(text.apps.access.otherSites)
      const had = aina.appReach.list(nodeId).find((r) => r.address === address)
      if (had?.open !== open) {
        const title = h.view().node(nodeId).title
        const what = { opened: open ? [address] : [], closed: open ? [] : [address], how: 'chosen' } as const
        recordReach(deps, h.project.id, meta, { node: nodeId, title, ...what }, () => {
          aina.appReach.set({ nodeId, projectId: h.project.id, address, open, at: new Date().toISOString() })
          // Opened again later, it is for members: visitors are ticked again, or not at all.
          const access = aina.apps.access(nodeId)
          if (open || access.level !== 'link') return
          const without = (sites: readonly string[] = []) => sites.filter((s) => siteAddress(s) !== address)
          const { sites, sitesShown } = access.agreed
          const agreed = { ...access.agreed, sites: without(sites), sitesShown: without(sitesShown) }
          aina.apps.setAccess(h.project.id, nodeId, { ...access, agreed })
        })
      }
      return apps.reachOf(nodeId)
    },

    /** The project's apps that anything here is kept for. */
    kept: (project: ProjectId): readonly NodeId[] => [
      ...aina.appReach.apps(project),
      ...aina.appKeys.apps(project),
      ...aina.appLogins.apps(project),
      ...aina.appNotices.in(project).map((n) => n.nodeId),
    ],
    /** Called after every write: an app that was deleted keeps nothing, so brought back it reaches nothing. */
    closeGone(project: ProjectId, gone: Gone, meta: WriteMeta): void {
      for (const id of aina.appReach.apps(project)) {
        const left = gone.get(id)
        if (left === undefined) continue
        const closed = aina.appReach.list(id).flatMap((r) => (r.open ? [r.address] : []))
        const title = left ?? aina.apps.hostOf(id)?.label ?? text.apps.access.unnamed
        recordReach(deps, project, meta, { node: id, title, opened: [], closed, how: 'deleted' }, () =>
          aina.appReach.forgetOpen(id),
        )
      }
      for (const kept of [aina.appKeys, aina.appLogins]) {
        for (const id of kept.apps(project)) if (gone.has(id)) kept.forget(id)
      }
      // Not for one in the trash: an agent could take the notice of its own version away, and bring the app back.
      for (const { nodeId } of aina.appNotices.in(project))
        if (gone.get(nodeId) === null) aina.appNotices.remove(nodeId)
    },
  }
}
export type AppReachService = ReturnType<typeof createAppReach>
