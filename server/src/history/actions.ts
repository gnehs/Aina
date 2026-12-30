import { defineAction } from '../actions/define'
import { appReachChanges, projectFaceChanges } from '../core/change'
import { fail } from '../core/errors'
import { idPrefix } from '../core/ids'
import { ChangeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'
import { details, summaries } from './digest'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`

const rowKey = z.array(z.union([z.string(), z.number(), z.null()]))

const listInput = z.object({
  projectId: ProjectIdSchema,
  groupId: z.string().min(1).optional(),
  kind: z.enum(['content', 'event']).optional(),
  row: z.object({ table: z.string().min(1), key: rowKey }).optional(),
  limit: z.number().int().min(1).max(500).optional(),
})

export const listChanges = defineAction({
  name: 'history.list_changes',
  summary: text.actions.listChanges,
  mcp: { tool: 'list_changes' },
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: listInput.extend({
    changeId: ChangeIdSchema.optional(),
    /** `next` of an earlier answer, asked with the same other fields. */
    cursor: z
      .string()
      .regex(/^chg_[0-9A-Za-z]+(\/\d+)?$/)
      .optional(),
  }),
  example: { projectId: exampleProject, limit: 20 },
  run: (ctx, { changeId, groupId, kind, row, limit = 40, cursor }) => {
    const [, at = null, rows = null] = cursor?.match(/^([^/]+)(?:\/(\d+))?$/) ?? []
    const one = changeId !== undefined || groupId !== undefined
    const found = ctx.services.history.list(ctx.handle, {
      limit: limit + 1,
      changeId,
      groupId,
      kind,
      row,
      // A change that was not finished is read again, from the row it stopped at.
      ...(at !== null && { after: { id: at, including: rows !== null } }),
    })
    if (one && at === null && found.length === 0) return fail.notFound()
    const page = found.slice(0, limit)
    const more = found.length > limit
    if (!one) return summaries(page, ctx.view, more)
    const whole = row ? { table: row.table, key: JSON.stringify(row.key) } : null
    return details(page, ctx.view, { more, from: Number(rows ?? 0), whole })
  },
})

/** The history as the screens read it, every row whole. For agents `list_changes` says all there is for them. */
export const readChanges = defineAction({
  name: 'history.read_changes',
  summary: text.actions.readChanges,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'platform',
  mode: 'read',
  role: 'use',
  mutates: false,
  input: listInput.extend({
    /** Only the changes that made these versions, for a page that knows the version of each thing it shows. */
    revs: z.array(z.number().int().min(0)).min(1).max(100).optional(),
    /** Only what was changed after this time. */
    since: z.iso.datetime().optional(),
  }),
  example: { projectId: exampleProject, limit: 20 },
  run: (ctx, input) => ({
    changes: ctx.services.history.list(ctx.handle, {
      limit: input.limit ?? 50,
      groupId: input.groupId,
      kind: input.kind,
      row: input.row,
      revs: input.revs,
      since: input.since,
    }),
  }),
})

/** The recent changes people have on the screen. */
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
  input: listInput.pick({ projectId: true, row: true, limit: true }),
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
