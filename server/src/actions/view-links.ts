/**
 * View links (docs/decisions/34): who has no account sees a project or one page of it through one. Only the
 * project's owner makes, sees and closes them. What a guest then sees is the gate's to say, not this file's.
 */
import { randomBytes } from 'node:crypto'
import type { WriteMeta } from '../changes/committer'
import type { ChangeDetail } from '../core/change'
import { fail } from '../core/errors'
import { type NodeId, newId, type ProjectId, type ViewLinkId } from '../core/ids'
import type { NodeKind } from '../core/kinds'
import { text } from '../core/text'
import type { Gate, Gone, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { ProjectStores } from '../store/project-store'
import type { Vault } from '../store/vault'
import { eventRecord } from './services'

/** A project's links, all together. Whoever wants more pages shown shares the page they are under. */
export const maxLinks = 50

/** What a guest is not shown, so a link to one alone would show a title and nothing else. */
export const closedKinds: ReadonlySet<string> = new Set<NodeKind>(['app'])

type Deps = {
  readonly aina: AinaDb
  readonly stores: ProjectStores
  readonly siteUrl: () => string
  readonly gate: Gate
  readonly vault: Vault
}

export function createViewLinks({ aina, stores, siteUrl, gate, vault }: Deps) {
  /** Ties a sealed secret to its own row, so one moved to another row no longer opens (store/vault.ts). */
  const place = (id: ViewLinkId) => `view-link:${id}`

  // Seal the secrets that an upgrade left in the clear. Runs once, when the server builds its services.
  for (const { id, secret } of aina.viewLinks.legacy()) aina.viewLinks.seal(id, secret, vault.seal(place(id), secret))

  const logged = (project: ProjectId, meta: WriteMeta, detail: ChangeDetail, fn: () => void) => {
    aina.withEvent(project, eventRecord(meta, 0, detail), fn)
    stores.drainEvents(project)
  }

  const list = (h: Handle<'manage', 'owner'>) => {
    const view = h.view()
    return {
      links: aina.viewLinks.of(h.project.id).flatMap((l) => {
        const node = l.node && view.findNode(l.node)
        if (l.node && !node) return []
        return {
          id: l.id,
          nodeId: l.node,
          /** null for the whole project. */
          page: node && { title: node.title, kind: node.kind, icon: node.icon },
          library: l.library,
          url: `${siteUrl()}/share#${(l.sealed && vault.open(place(l.id), l.sealed)) ?? ''}`,
          at: l.at,
        }
      }),
    }
  }

  return {
    list,
    /** What someone with a link to this page would read, whether or not there is one yet. */
    asGuest: (h: Handle<'manage', 'owner'>, nodeId: NodeId) => gate.asLinked(h, { root: nodeId, library: false }),
    /** One link for each thing shown: asking again gives the one there is. */
    open(h: Handle<'manage', 'owner'>, meta: WriteMeta, input: { nodeId: NodeId | null; library: boolean }) {
      const { nodeId, library } = input
      const node = nodeId && h.view().node(nodeId)
      if (node && closedKinds.has(node.kind)) fail.notAllowed(text.viewLinks.rules.kind)
      if (node && library) fail.notAllowed(text.viewLinks.rules.libraryOfPage)
      // A link would show nothing of it (decision 81).
      if (nodeId && h.view().rowDoc(nodeId)) fail.notAllowed(text.viewLinks.rules.rowDoc)
      const { actor } = h.session
      if (actor.kind !== 'human') return fail.notFound()
      const links = aina.viewLinks.of(h.project.id)
      const there = links.find((l) => l.node === nodeId)
      if (there && there.library !== library) fail.notAllowed(text.viewLinks.rules.other)
      if (there) return list(h)
      if (links.length >= maxLinks) fail.notAllowed(text.viewLinks.rules.tooMany(maxLinks))
      logged(
        h.project.id,
        meta,
        { change: 'link_opened', node: nodeId, title: node ? node.title : null, library },
        () => {
          const id = newId.viewLink()
          const secret = randomBytes(32).toString('base64url')
          aina.viewLinks.add({
            id,
            project: h.project.id,
            node: nodeId,
            library,
            secret,
            sealed: vault.seal(place(id), secret),
            madeBy: actor.userId,
            at: new Date().toISOString(),
          })
        },
      )
      return list(h)
    },
    close(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: ViewLinkId) {
      const link = aina.viewLinks.of(h.project.id).find((l) => l.id === id) ?? fail.notFound()
      const title = link.node && h.view().node(link.node).title
      logged(h.project.id, meta, { change: 'link_closed', node: link.node, title, how: 'chosen' }, () =>
        aina.viewLinks.remove(h.project.id, id),
      )
      return list(h)
    },
    /** The pages that have a link of their own. */
    opened: (project: ProjectId): readonly NodeId[] => aina.viewLinks.of(project).flatMap((l) => l.node ?? []),
    /**
     * Called after every write: the link of a page that was deleted, or went with one above it, is closed,
     * so whoever brings the page back does not share it.
     */
    closeGone(project: ProjectId, gone: Gone, meta: WriteMeta): void {
      for (const { id, node } of aina.viewLinks.of(project)) {
        const title = node === null ? undefined : gone.get(node)
        if (title === undefined) continue
        logged(project, meta, { change: 'link_closed', node, title, how: 'deleted' }, () =>
          aina.viewLinks.remove(project, id),
        )
      }
    },
  }
}
export type ViewLinks = ReturnType<typeof createViewLinks>
