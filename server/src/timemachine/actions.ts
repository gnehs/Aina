import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { ProjectIdSchema, RestorePointIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const examplePoint = `${idPrefix.restorePoint}01JEXAMPLE0000000000000000`

export const createRestorePoint = defineAction({
  name: 'timemachine.create_restore_point',
  summary: text.actions.createRestorePoint,
  mcp: { tool: 'create_restore_point' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'develop',
  mutates: true,
  input: z.object({ projectId: ProjectIdSchema, name: z.string().trim().min(1).max(100).optional() }),
  example: { projectId: exampleProject, name: '改版前' },
  run: (ctx, input) => ctx.services.restorePoints.create(ctx.handle, ctx.meta, input.name ?? null),
})

export const listRestorePoints = defineAction({
  name: 'timemachine.list_restore_points',
  summary: text.actions.listRestorePoints,
  mcp: { tool: 'list_restore_points' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'view',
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
  role: 'view',
  mutates: false,
  input: z.object({ projectId: ProjectIdSchema, pointId: RestorePointIdSchema }),
  example: { projectId: exampleProject, pointId: examplePoint },
  run: (ctx, input) => ({ tree: ctx.services.restorePoints.treeAt(ctx.handle, input.pointId) }),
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
