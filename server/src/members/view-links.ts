/**
 * View links (docs/decisions/34). Making, listing and closing them is the owner's own: no MCP tool, and an
 * agent or an app does not learn whether there are any.
 */
import { defineAction, visitorRead } from '../actions/define'
import { closedKinds } from '../actions/view-links'
import { fail } from '../core/errors'
import { idPrefix, type NodeId } from '../core/ids'
import { NodeIdSchema, ProjectIdSchema, ViewLinkIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import { loadDoc } from '../kinds/doc/document'
import { unseenEmbed } from '../kinds/doc/unseen'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const owners = {
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
} as const

export const listViewLinks = defineAction({
  ...owners,
  name: 'links.list',
  summary: text.viewLinks.actions.list,
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run: (ctx) => ctx.services.viewLinks.list(ctx.handle),
})

export const openViewLink = defineAction({
  ...owners,
  name: 'links.open',
  summary: text.viewLinks.actions.open,
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema.nullable(), library: z.boolean() }),
  example: { projectId: exampleProject, nodeId: null, library: false },
  run(ctx, input) {
    const listed = ctx.services.viewLinks.open(ctx.handle, ctx.meta, input)
    ctx.services.lifecycle.keepDraft(ctx.handle, ctx.meta)
    return listed
  },
})

export const closeViewLink = defineAction({
  ...owners,
  name: 'links.close',
  summary: text.viewLinks.actions.close,
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, linkId: ViewLinkIdSchema }),
  example: { projectId: exampleProject, linkId: `${idPrefix.viewLink}01JEXAMPLE0000000000000000` },
  run: (ctx, input) => ctx.services.viewLinks.close(ctx.handle, ctx.meta, input.linkId),
})

/**
 * What a link to this page leaves out of the docs it shows: the nodes embedded there that whoever has the
 * link cannot see. Ids only, so their owner's own tree names them and no name from elsewhere goes out.
 */
export const unseenViewLinkEmbeds = defineAction({
  ...owners,
  name: 'links.unseen',
  summary: text.viewLinks.actions.unseen,
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, nodeId: `${idPrefix.node}01JEXAMPLE0000000000000000` },
  run(ctx, input) {
    const own = ctx.handle.view()
    own.node(input.nodeId)
    const guest = ctx.services.viewLinks.asGuest(ctx.handle, input.nodeId)
    const seen = (target: string) => {
      const node = guest.findNode(target as NodeId)
      return node !== null && !closedKinds.has(node.kind)
    }
    const nodeIds = guest.nodes().flatMap((page) => {
      if (page.kind !== 'doc') return []
      // As they are stored: what the guest is given has these taken out already. In the order they are read.
      return loadDoc(own, page.id as NodeId).flatMap((b) => unseenEmbed(b.row.content, seen) ?? [])
    })
    return { nodeIds: [...new Set(nodeIds)] }
  },
})

/**
 * The pages a link shows, for whoever has it (registry.ts, `linkReads`). The project is named only when the
 * link shows all of it.
 */
export const getShared = visitorRead({
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run(view, _input, { project, shows }) {
    const { root, library } = shows ?? fail.notFound()
    const top = root && view.node(root)
    const { id, name, icon } = project
    return {
      projectId: id,
      basis: view.basis(),
      root,
      name: top ? top.title : name,
      icon: top ? top.icon : icon,
      library,
      tree: view.nodes().map((n) => ({
        id: n.id,
        parentId: n.parent_id,
        kind: n.kind,
        title: n.title,
        icon: n.icon,
        pos: n.pos,
        rev: n._rev,
      })),
    }
  },
})
