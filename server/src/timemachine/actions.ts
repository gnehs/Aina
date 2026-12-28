import { defineAction } from '../actions/define'
import { screenRead } from '../actions/kinds'
import { principalOf } from '../core/actor'
import { fail } from '../core/errors'
import type { NodeId } from '../core/ids'
import { idPrefix } from '../core/ids'
import { isRestorable } from '../core/kinds'
import { BasisSchema, explainIssues, NodeIdSchema, ProjectIdSchema, RestorePointIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import { putNode, takeNode } from './restore'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const examplePoint = `${idPrefix.restorePoint}01JEXAMPLE0000000000000000`

export const createRestorePoint = defineAction({
  name: 'timemachine.create_restore_point',
  summary: text.actions.createRestorePoint,
  mcp: { tool: 'create_restore_point' },
  impact: 'adds',
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, name: z.string().trim().min(1).max(100).optional() }),
  example: { projectId: exampleProject, name: text.examples.restorePoint },
  run: (ctx, input) => ctx.services.restorePoints.create(ctx.handle, ctx.meta, input.name ?? null),
})

export const listRestorePoints = defineAction({
  name: 'timemachine.list_restore_points',
  summary: text.actions.listRestorePoints,
  mcp: { tool: 'list_restore_points' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema }),
  example: { projectId: exampleProject },
  run: (ctx) => ({ points: ctx.services.restorePoints.list(ctx.handle) }),
})

export const treeAtRestorePoint = defineAction({
  name: 'timemachine.tree_at',
  summary: text.actions.treeAt,
  mcp: { tool: 'tree_at_restore_point' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema, pointId: RestorePointIdSchema }),
  example: { projectId: exampleProject, pointId: examplePoint },
  run: (ctx, input) =>
    ctx.services.restorePoints.readAt(ctx.handle, input.pointId, (view) => ({
      // The documents of rows are not pages of the tree (decision 81).
      tree: view
        .nodes()
        .filter((n) => !view.rowDoc(n.id as NodeId))
        .map((n) => ({ id: n.id, parentId: n.parent_id, kind: n.kind, title: n.title })),
    })),
})

const nodeThen = { projectId: ProjectIdSchema, pointId: RestorePointIdSchema, nodeId: NodeIdSchema }
const exampleThen = { projectId: exampleProject, pointId: examplePoint, nodeId: exampleNode }

/** What the page around an old version needs. `basis` is of now: a restore says with it what the person had seen. */
export const nodeAtRestorePoint = defineAction({
  name: 'timemachine.node_at',
  summary: text.actions.nodeAt,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object(nodeThen),
  example: exampleThen,
  run: (ctx, input) =>
    ctx.services.restorePoints.readAt(ctx.handle, input.pointId, (view, { at, name }) => {
      const { kind, title, icon } = view.node(input.nodeId)
      if (!isRestorable(kind)) return fail.notAllowed(text.rules.notRestorable)
      const now = ctx.handle.view()
      return {
        basis: now.basis(),
        point: { at, name },
        kind,
        title,
        icon,
        here: now.findNode(input.nodeId) !== null,
        /** The name it has after being put back, which is the one it has now, in the trash as well. */
        titleNow: now.storedNode(input.nodeId)?.title ?? title,
      }
    }),
})

export const readAtRestorePoint = defineAction({
  name: 'timemachine.read_at',
  summary: text.actions.readAt,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object({
    projectId: ProjectIdSchema,
    pointId: RestorePointIdSchema,
    action: z.string().min(1).max(100),
    /** The action's own input, without the project. */
    input: z.record(z.string(), z.unknown()),
  }),
  example: { projectId: exampleProject, pointId: examplePoint, action: 'doc.blocks', input: { nodeId: exampleNode } },
  run(ctx, { projectId, pointId, action, input }) {
    const def = screenRead(action) ?? fail.invalid([{ path: 'action', message: text.rules.noSuchScreen }])
    const parsed = def.input.strict().safeParse({ ...input, projectId })
    if (!parsed.success) return fail.invalid(explainIssues(parsed.error.issues), def.example)
    const { project, role } = ctx.handle
    return ctx.services.restorePoints.readAt(ctx.handle, pointId, (view) => ({
      value: def.run(
        view,
        { ...parsed.data, projectId },
        {
          project,
          role,
          payer: principalOf(ctx.handle.session.actor),
        },
      ),
    }))
  },
})

export const restoreNodeFromPoint = defineAction({
  name: 'timemachine.restore_node',
  summary: text.actions.restoreFromPoint,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...nodeThen, basis: BasisSchema }),
  example: { ...exampleThen, basis: 0 },
  prepare: (_view, input, { handle, services }) =>
    services.restorePoints.readAt(handle, input.pointId, (past, point) => takeNode(past, input.nodeId, point)),
  run: (tx, input, taken) => putNode(tx, input.nodeId, input.basis, taken),
})

export const rewind = defineAction({
  name: 'timemachine.rewind',
  summary: text.actions.rewind,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, pointId: RestorePointIdSchema }),
  example: { projectId: exampleProject, pointId: examplePoint },
  run: (ctx, input) => ctx.services.restorePoints.rewind(ctx.handle, ctx.meta, input.pointId),
})

export const deleteRestorePoint = defineAction({
  name: 'timemachine.delete_restore_point',
  summary: text.actions.deleteRestorePoint,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'manage',
  role: 'owner',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, pointId: RestorePointIdSchema }),
  example: { projectId: exampleProject, pointId: examplePoint },
  run: (ctx, input) => {
    ctx.services.restorePoints.remove(ctx.handle, input.pointId)
    return { deleted: input.pointId }
  },
})
