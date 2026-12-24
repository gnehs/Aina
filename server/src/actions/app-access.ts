import { randomBytes } from 'node:crypto'
import type { Apps } from '../apps/service'
import type { WriteMeta } from '../changes/committer'
import { type AccessLevel, type AppAccess, agreedTo, siteAddress } from '../core/apps'
import type { AppAccessChange } from '../core/change'
import { fail } from '../core/errors'
import type { BuildId, NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import type { Gone, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import { eventRecord } from './services'

/** 32 characters, as core/apps.ts reads them out of an address. */
const newLink = () => randomBytes(24).toString('base64url')

/**
 * Who may open each app. It is kept in aina.db and not in the project, so neither an undo nor a rewind
 * brings back an app that was closed, and each request asks again, so closing one works at once.
 */
export function createAppAccess(deps: {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly apps: Apps['project']
}) {
  const { aina, stores, apps } = deps

  function record(
    project: ProjectId,
    meta: WriteMeta,
    node: { readonly id: NodeId; readonly title: string },
    to: AppAccess,
    how: AppAccessChange['how'],
  ) {
    const from = aina.apps.access(node.id).level
    const detail = { change: 'app_access', node: node.id, title: node.title, from, to: to.level, how } as const
    aina.withEvent(project, eventRecord(meta, 0, detail), () => aina.apps.setAccess(project, node.id, to))
    stores.drainEvents(project)
  }
  const change = (
    h: Handle<'manage', 'owner'>,
    meta: WriteMeta,
    id: NodeId,
    to: AppAccess,
    how: 'chosen' | 'renewed',
  ) => record(h.project.id, meta, { id, title: h.view().node(id).title }, to, how)

  return {
    /**
     * `seen`: the version the owner was shown, and what was listed that it reads. Opening to anyone with
     * the link agrees to that and nothing else, so what came to be there since has to be shown first.
     */
    set(
      h: Handle<'manage', 'owner'>,
      meta: WriteMeta,
      nodeId: NodeId,
      level: AccessLevel,
      seen: {
        readonly buildId: BuildId | null
        readonly shown: readonly string[]
        readonly visitorSites: readonly string[]
        readonly shownSites: readonly string[]
      },
    ) {
      const { buildId, exposes, sites } = apps.showing(h, nodeId)
      const now = aina.apps.access(nodeId)
      if (level !== 'link') {
        if (now.level !== level) change(h, meta, nodeId, { level }, 'chosen')
        return { level }
      }
      if (h.project.lifecycle !== 'active') return fail.notAllowed(text.apps.access.projectNotActive)
      if (seen.buildId !== buildId) return fail.notAllowed(text.apps.access.otherVersion)
      if (exposes.some((item) => !seen.shown.includes(item.id))) return fail.notAllowed(text.apps.access.otherData)
      // Only what the live version asks for and is open to it.
      const reaches = sites.filter((site) => aina.appReach.isOpen(nodeId, siteAddress(site)))
      if (seen.visitorSites.some((site) => !reaches.includes(site))) {
        return fail.notAllowed(text.apps.access.otherSites)
      }
      const chosen = new Set(seen.visitorSites)
      const agreed = {
        ...agreedTo(exposes),
        sites: [...chosen],
        sitesShown: reaches.filter((site) => chosen.has(site) || seen.shownSites.includes(site)),
      }
      const link = now.level === 'link' ? now : { link: newLink(), closesTo: now.level }
      change(h, meta, nodeId, { level, link: link.link, agreed, closesTo: link.closesTo }, 'chosen')
      return { level }
    },

    /** The old link stops working at once. */
    renew(h: Handle<'manage', 'owner'>, meta: WriteMeta, nodeId: NodeId) {
      apps.showing(h, nodeId)
      const now = aina.apps.access(nodeId)
      if (now.level !== 'link') return fail.notAllowed(text.apps.access.noLink)
      change(h, meta, nodeId, { ...now, link: newLink() }, 'renewed')
      return { level: now.level }
    },

    /** The apps open to more than the project's owner and developers. */
    opened: (project: ProjectId): readonly NodeId[] => aina.apps.opened(project),
    /** Called after every write: an app that was deleted is closed, so whoever brings it back does not open it. */
    closeGone(project: ProjectId, gone: Gone, meta: WriteMeta): void {
      for (const id of aina.apps.opened(project)) {
        const left = gone.get(id)
        if (left === undefined) continue
        const title = left ?? aina.apps.hostOf(id)?.label ?? text.apps.access.unnamed
        record(project, meta, { id, title }, { level: 'private' }, 'deleted')
      }
    },
  }
}
export type AppAccessService = ReturnType<typeof createAppAccess>
