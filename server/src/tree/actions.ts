/**
 * The tree, and the example every other action copies:
 *   - input is a zod object; ids use the shared schemas; every write carries `basis`
 *   - reads go through the view, writes through tx.put / tx.del; nothing here touches SQL, `_rev` or the log
 *   - rule violations call fail.*, with the message in core/text.ts
 *   - rows the write relies on but does not change are registered with tx.depend
 */
import { defineAction, type WriteTx } from '../actions/define'
import { initNode, renameRowOf } from '../actions/kinds'
import { fail } from '../core/errors'
import { idPrefix, type NodeId, newId } from '../core/ids'
import { type NodeKind, NodeKindSchema } from '../core/kinds'
import { type NodeRow, nodeIdOf, nodesTable, parentOf } from '../core/nodes'
import { between, spread } from '../core/positions'
import { BasisSchema, IconSchema, NodeIdSchema, ProjectIdSchema, TitleSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, basis: BasisSchema }

/** Puts a new node under `parentId`: after `afterId`, first with null, last without one. Its content is the caller's. */
export function addNode(
  tx: WriteTx,
  n: {
    readonly parentId: NodeId | null
    readonly afterId?: NodeId | null | undefined
    readonly kind: NodeKind
    readonly title: string
    readonly icon?: string | null | undefined
  },
): { id: NodeId; pos: string } {
  const pos = n.afterId === undefined ? appendPosition(tx, n.parentId) : placeUnder(tx, n.parentId, n.afterId, null)
  const id = newId.node()
  tx.put(nodesTable, {
    id,
    parent_id: n.parentId,
    kind: n.kind,
    title: n.title,
    icon: n.icon ?? null,
    pos,
    agent_hidden: 0,
    deleted_at: null,
  })
  return { id, pos }
}

/**
 * A position under `parent` right after `afterId` (null: first). The parent chain is depended on.
 * Two siblings can share a position: restoring or undoing puts a node back where it was, and someone
 * may have been placed there since. Siblings tied with `afterId` are moved up behind the new position,
 * so the order asked for holds and the tie is gone.
 */
function placeUnder(tx: WriteTx, parent: NodeId | null, afterId: NodeId | null, moving: NodeId | null): string {
  if (parent !== null) {
    const p = tx.node(parent)
    if (tx.rowDoc(parent)) fail.notAllowed(text.rules.underRowDoc)
    tx.depend(nodesTable, { id: p.id })
    for (const a of tx.ancestors(parent)) tx.depend(nodesTable, { id: a.id })
  }
  const siblings = tx.children(parent).filter((n) => n.id !== moving)
  if (afterId === null) return between(null, siblings[0]?.pos ?? null)
  const i = siblings.findIndex((n) => n.id === afterId)
  const after = siblings[i]
  if (!after) return fail.invalid([{ path: 'afterId', message: text.rules.afterNotSibling }])
  const rest = siblings.slice(i + 1)
  const firstAbove = rest.findIndex((n) => n.pos > after.pos)
  const tied = firstAbove === -1 ? rest : rest.slice(0, firstAbove)
  const [mine = '', ...theirs] = spread(after.pos, rest[tied.length]?.pos ?? null, 1 + tied.length)
  for (const [k, n] of tied.entries()) tx.put(nodesTable, { ...n, pos: theirs[k] ?? n.pos })
  return mine
}

/**
 * Puts a node that is out of the tree under `parent`, where its `pos` says. Whoever took that place since
 * keeps it, and the node comes right after.
 */
export function putBack(tx: WriteTx, node: Omit<NodeRow, '_rev'>, parent: NodeId | null): void {
  if (parent !== null) tx.depend(nodesTable, { id: parent })
  const taken = tx.children(parent).findLast((n) => n.pos === node.pos)
  const pos = taken ? placeUnder(tx, parent, nodeIdOf(taken), node.id as NodeId) : node.pos
  tx.put(nodesTable, { ...node, parent_id: parent, deleted_at: null, pos })
}

/** Appends after the last child when `afterId` is omitted. */
export function appendPosition(tx: WriteTx, parent: NodeId | null): string {
  const last = tx.children(parent).at(-1)
  return placeUnder(tx, parent, last ? nodeIdOf(last) : null, null)
}

const shape = (n: NodeRow) => ({ id: n.id, parentId: n.parent_id, kind: n.kind, title: n.title, pos: n.pos })

export const createNode = defineAction({
  name: 'tree.create_node',
  summary: text.actions.createNode,
  mcp: { tool: 'create_node' },
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    parentId: NodeIdSchema.nullable(),
    kind: NodeKindSchema,
    title: TitleSchema,
    icon: IconSchema.optional(),
    afterId: NodeIdSchema.nullable().optional(),
  }),
  example: { projectId: exampleProject, basis: 0, parentId: null, kind: 'doc', title: text.examples.page },
  run(tx, input) {
    const node = addNode(tx, input)
    initNode(tx, input.kind, node.id)
    return node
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
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, title: text.examples.renamedPage },
  run(tx, input) {
    const node = tx.node(input.nodeId)
    const doc = tx.rowDoc(input.nodeId)
    // The committer writes the title again from the cell, so they cannot differ.
    if (doc?.tableId) renameRowOf(tx, { ...doc, tableId: doc.tableId }, input.title)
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
    if (tx.rowDoc(input.nodeId)) fail.notAllowed(text.rules.moveRowDoc)
    const node = tx.node(input.nodeId)
    const pos = placeUnder(tx, input.parentId, input.afterId, input.nodeId)
    // Moving a node under itself is refused by the table's rules when the write is checked.
    const moved = { ...node, parent_id: input.parentId, pos }
    tx.put(nodesTable, moved)
    return shape(moved)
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
  impact: 'adds',
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, nodeId: NodeIdSchema }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode },
  run(tx, input) {
    if (tx.findNode(input.nodeId)) fail.notAllowed(text.rules.nodeNotDeleted)
    const node = tx.trashedNode(input.nodeId)
    putBack(tx, node, parentOf(node))
    return shape(tx.node(input.nodeId))
  },
})
