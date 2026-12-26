/**
 * The page of notifications, across every project (docs/decisions/76). For people on the web: none of these is
 * a tool, and no app may call them.
 */
import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { ChangeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const t = text.notices.actions
const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleChange = `${idPrefix.change}01JEXAMPLE0000000000000000`
const exampleAt = '2026-01-01T00:00:00.000Z'

const person = { mcp: null, humanOnly: true, scope: 'account' } as const
const time = z.iso.datetime()

export const currentNotices = defineAction({
  ...person,
  mutates: false,
  name: 'notices.current',
  summary: t.current,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.notices.current(ctx.session),
})

export const noticeChanges = defineAction({
  ...person,
  mutates: false,
  name: 'notices.changes',
  summary: t.changes,
  input: z.object({
    /** With what the person changed by their own hand. */
    all: z.boolean().optional(),
    /** The last one of an earlier answer, for what came before it. */
    before: z.object({ at: time, id: ChangeIdSchema }).optional(),
  }),
  example: { before: { at: exampleAt, id: exampleChange } },
  run: (ctx, { all = false, before }) => ctx.services.notices.changes(ctx.session, { all, before }),
})

export const dismissNotices = defineAction({
  ...person,
  mutates: true,
  name: 'notices.dismiss',
  summary: t.dismiss,
  input: z.object({
    items: z
      .array(z.object({ projectId: ProjectIdSchema, item: z.string().min(1).max(200), at: time }))
      .min(1)
      .max(500),
  }),
  example: { items: [{ projectId: exampleProject, item: 'automation:example', at: exampleAt }] },
  run: (ctx, { items }) => {
    ctx.services.notices.dismiss(ctx.session, items)
    return { done: true }
  },
})

export const seeNotices = defineAction({
  ...person,
  mutates: true,
  name: 'notices.seen',
  summary: t.seen,
  input: z.object({ at: time }),
  example: { at: exampleAt },
  run: (ctx, { at }) => {
    ctx.services.notices.see(ctx.session, at)
    return { done: true }
  },
})
