import { defineAction } from '../actions/define'
import { appReachChanges, projectFaceChanges } from '../core/change'
import { fail } from '../core/errors'
import { idPrefix } from '../core/ids'
import { ChangeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`

const rowKey = z.array(z.union([z.string(), z.number(), z.null()]))

export const listChanges = defineAction({
  name: 'history.list_changes',
  summary: text.actions.listChanges,
  mcp: { tool: 'list_changes' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: z.object({
    projectId: ProjectIdSchema,
    groupId: z.string().min(1).optional(),
    kind: z.enum(['content', 'event']).optional(),
    row: z.object({ table: z.string().min(1), key: rowKey }).optional(),
    limit: z.number().int().min(1).max(500).optional(),
  }),
  example: { projectId: exampleProject, limit: 20 },
  run: (ctx, input) => ({
    changes: ctx.services.history.list(ctx.handle, {
      limit: input.limit ?? 50,
      groupId: input.groupId,
      kind: input.kind,
      row: input.row,
    }),
  }),
})

/** The history as people have it on the screen. For agents `list_changes` says all there is for them. */
export const recentChanges = defineAction({
  name: 'history.recent',
  summary: text.actions.recentChanges,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: listChanges.input.pick({ projectId: true, row: true, limit: true }),
  example: { projectId: exampleProject, limit: 20 },
  run: ({ handle, services }, { limit, row }) => ({
    changes: services.history.list(handle, {
      limit: limit ?? 50,
      kind: 'content',
      also: [...appReachChanges, ...projectFaceChanges],
      row,
    }),
  }),
})

const resolution = z.object({
  table: z.string().min(1),
  key: rowKey,
  choice: z.enum(['revert', 'keep']),
})

export const undo = defineAction({
  name: 'history.undo',
  summary: text.actions.undo,
  mcp: { tool: 'undo' },
  scope: 'project',
  effect: 'platform',
  mode: 'write',
  role: 'use',
  mutates: true,
  input: z.object({
    projectId: ProjectIdSchema,
    changeId: ChangeIdSchema.optional(),
    groupId: z.string().min(1).optional(),
    resolutions: z.array(resolution).optional(),
  }),
  example: { projectId: exampleProject, changeId: 'chg_01JEXAMPLE0000000000000000' },
  run: (ctx, input) => {
    const target =
      input.changeId !== undefined && input.groupId === undefined
        ? { changeId: input.changeId }
        : input.groupId !== undefined && input.changeId === undefined
          ? { groupId: input.groupId }
          : fail.invalid([{ path: 'changeId', message: text.issues.changeOrGroup }])
    const r = ctx.services.history.undo(ctx.handle, ctx.meta, target, input.resolutions ?? [])
    return { ...r.value, change: r.receipt }
  },
})
