/**
 * The tree, and the example every other action copies:
 *   - input is a zod object; ids use the shared schemas; every write carries `basis`
 *   - reads go through the view, writes through tx.put / tx.del; nothing here touches SQL, `_rev` or the log
 *   - rule violations call fail.*, with the message in core/text.ts
 *   - rows the write relies on but does not change are registered with tx.depend
 */
import { defineAction, type WriteTx } from '../actions/define'
import { fail } from '../core/errors'
import { idPrefix, type NodeId, newId } from '../core/ids'
import { NodeKindSchema } from '../core/kinds'
import { type NodeRow, nodeIdOf, nodesTable } from '../core/nodes'
import { between } from '../core/positions'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, basis: BasisSchema }

/** A position under `parent` right after `afterId` (null: first). The parent chain is depended on. */
function placeUnder(tx: WriteTx, parent: NodeId | null, afterId: NodeId | null, moving: NodeId | null): string {
  if (parent !== null) {
    const p = tx.node(parent)
    tx.depend(nodesTable, { id: p.id })
    for (const a of tx.ancestors(parent)) tx.depend(nodesTable, { id: a.id })
  }
  const siblings = tx.children(parent).filter((n) => n.id !== moving)
  if (afterId === null) return between(null, siblings[0]?.pos ?? null)
  const i = siblings.findIndex((n) => n.id === afterId)
  const after = siblings[i]
  if (!after) return fail.invalid([{ path: 'afterId', message: text.rules.afterNotSibling }])
  return between(after.pos, siblings[i + 1]?.pos ?? null)
}

/** Appends after the last child when `afterId` is omitted. */
function appendPosition(tx: WriteTx, parent: NodeId | null): string {
  const last = tx.children(parent).at(-1)
  return placeUnder(tx, parent, last ? nodeIdOf(last) : null, null)
}

const shape = (n: NodeRow) => ({ id: n.id, parentId: n.parent_id, kind: n.kind, title: n.title, pos: n.pos })

export const createNode = defineAction({
  name: 'tree.create_node',
  summary: text.actions.createNode,
  mcp: { tool: 'create_node' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    parentId: NodeIdSchema.nullable(),
    kind: NodeKindSchema,
    title: TitleSchema,
    icon: z.string().max(32).nullable().optional(),
    afterId: NodeIdSchema.nullable().optional(),
  }),
  example: { projectId: exampleProject, basis: 0, parentId: null, kind: 'doc', title: '行程' },
  run(tx, input) {
    const pos =
      input.afterId === undefined
        ? appendPosition(tx, input.parentId)
        : placeUnder(tx, input.parentId, input.afterId, null)
    const row = {
      id: newId.node(),
      parent_id: input.parentId,
      kind: input.kind,
      title: input.title,
      icon: input.icon ?? null,
      pos,
      agent_hidden: 0 as const,
      deleted_at: null,
    }
    tx.put(nodesTable, row)
    return { id: row.id, pos }
  },
})

export const renameNode = defineAction({
  name: 'tree.rename_node',
  summary: text.actions.renameNode,
  mcp: { tool: 'rename_node' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, nodeId: NodeIdSchema, title: TitleSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, title: '京都行程' },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    tx.put(nodesTable, { ...node, title: input.title })
    return shape(tx.node(input.nodeId))
  },
})

export const moveNode = defineAction({
  name: 'tree.move_node',
  summary: text.actions.moveNode,
  mcp: { tool: 'move_node' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    nodeId: NodeIdSchema,
    parentId: NodeIdSchema.nullable(),
    afterId: NodeIdSchema.nullable(),
  }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, parentId: null, afterId: null },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    if (input.parentId !== null) {
      const chain = [input.parentId, ...tx.ancestors(input.parentId).map((a) => a.id)]
      if (chain.includes(node.id)) fail.notAllowed(text.rules.nodeIntoItself)
    }
    const pos = placeUnder(tx, input.parentId, input.afterId, input.nodeId)
    tx.put(nodesTable, { ...node, parent_id: input.parentId, pos })
    return shape(tx.node(input.nodeId))
  },
})

export const deleteNode = defineAction({
  name: 'tree.delete_node',
  summary: text.actions.deleteNode,
  mcp: { tool: 'delete_node' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    tx.put(nodesTable, { ...node, deleted_at: new Date().toISOString() })
    return { id: node.id }
  },
})

export const restoreNode = defineAction({
  name: 'tree.restore_node',
  summary: text.actions.restoreNode,
  mcp: { tool: 'restore_node' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode },
  run(tx, input) {
    if (tx.findNode(input.nodeId)) fail.notAllowed(text.rules.nodeNotDeleted)
    const node = tx.trashedNode(input.nodeId)
    if (node.parent_id !== null) tx.depend(nodesTable, { id: node.parent_id })
    tx.put(nodesTable, { ...node, deleted_at: null })
    return shape(tx.node(input.nodeId))
  },
})
