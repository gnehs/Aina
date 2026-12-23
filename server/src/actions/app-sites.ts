import type { Apps } from '../apps/service'
import type { WriteMeta } from '../changes/committer'
import type { Session } from '../core/actor'
import type { AppSitesChange } from '../core/change'
import { fail } from '../core/errors'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import type { Gone, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import { eventRecord } from './services'

/**
 * Which outside sites each app may reach (docs/decisions/46). Only the owner says, and it is kept in aina.db,
 * so neither an undo nor a rewind brings back what was taken back.
 */
export function createAppSites(deps: {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly apps: Apps['project']
}) {
  const { aina, stores, apps } = deps
  const personOf = ({ actor }: Session) => (actor.kind === 'human' ? actor.userId : fail.notFound())

  function record(project: ProjectId, meta: WriteMeta, detail: Omit<AppSitesChange, 'change'>, fn: () => void) {
    aina.withEvent(project, eventRecord(meta, 0, { change: 'app_sites', ...detail }), fn)
    stores.drainEvents(project)
  }

  return {
    /** `buildId`: the version whose list the owner was shown. They agree to what it names and nothing else. */
    agree(h: Handle<'manage', 'owner'>, meta: WriteMeta, nodeId: NodeId, buildId: BuildId, sites: readonly string[]) {
      const declared = apps.sitesOf(h, nodeId, buildId)
      if (sites.some((site) => !declared.includes(site))) return fail.notAllowed(text.apps.access.otherSites)
      const now = new Set(apps.agreedSites(nodeId))
      const added = [...new Set(sites)].filter((site) => !now.has(site))
      if (added.length) {
        const agreedBy = personOf(h.session)
        const at = new Date().toISOString()
        const detail = { node: nodeId, title: h.view().node(nodeId).title, agreed: added, withdrawn: [] }
        record(h.project.id, meta, { ...detail, how: 'chosen' }, () => {
          for (const target of added) {
            const row = { nodeId, projectId: h.project.id, kind: 'site', target, detail: '', agreedBy, at } as const
            aina.appConsents.agree(row)
          }
        })
      }
      return { agreed: apps.agreedSites(nodeId) }
    },

    /** Pages opened from now on cannot reach it, and pages open now load again at their next request. */
    withdraw(h: Handle<'manage', 'owner'>, meta: WriteMeta, nodeId: NodeId, site: string) {
      const title = h.view().node(nodeId).title
      if (aina.appConsents.list(nodeId, 'site').some((c) => c.target === site)) {
        const detail = { node: nodeId, title, agreed: [], withdrawn: [site], how: 'chosen' } as const
        record(h.project.id, meta, detail, () => {
          aina.appConsents.withdraw(nodeId, 'site', site)
          // Agreeing again later is for members: visitors are ticked again, or not at all.
          const access = aina.apps.access(nodeId)
          if (access.level !== 'link') return
          const without = (sites: readonly string[] = []) => sites.filter((s) => s !== site)
          const { sites, sitesShown } = access.agreed
          const agreed = { ...access.agreed, sites: without(sites), sitesShown: without(sitesShown) }
          aina.apps.setAccess(h.project.id, nodeId, { ...access, agreed })
        })
      }
      return { agreed: apps.agreedSites(nodeId) }
    },

    /** Called after every write: what was agreed for a deleted app goes, so whoever brings it back is asked again. */
    closeGone(project: ProjectId, gone: Gone, meta: WriteMeta): void {
      for (const id of aina.appConsents.apps(project)) {
        const left = gone.get(id)
        if (left === undefined) continue
        const sites = aina.appConsents.list(id, 'site').map((c) => c.target)
        if (!sites.length) {
          aina.appConsents.forget(id)
          continue
        }
        const title = left ?? aina.apps.hostOf(id)?.label ?? text.apps.access.unnamed
        const detail = { node: id, title, agreed: [], withdrawn: sites, how: 'deleted' } as const
        record(project, meta, detail, () => aina.appConsents.forget(id))
      }
    },
  }
}
export type AppSitesService = ReturnType<typeof createAppSites>
