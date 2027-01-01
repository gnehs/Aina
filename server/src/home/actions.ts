/**
 * The home page: a person's pins, and the names of the pages their browser opened last (docs/decisions/90).
 * For people on the web: none of these is a tool, and no app may call them. What was opened is asked about,
 * never kept.
 */
import { defineAction } from '../actions/define'
import { idPrefix } from '../core/ids'
import { NodeIdSchema, ProjectIdSchema, z } from '../core/schema'
import { text } from '../core/text'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`

const person = { mcp: null, humanOnly: true, scope: 'account' } as const
const page = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }
const examplePage = { projectId: exampleProject, nodeId: exampleNode }

export const readHome = defineAction({
  ...person,
  mutates: false,
  name: 'home.read',
  summary: text.actions.readHome,
  input: z.object({ recent: z.array(z.object(page)).max(20) }),
  example: { recent: [examplePage] },
  run: (ctx, { recent }) => ctx.services.home.read(ctx.session, recent),
})

export const pinPage = defineAction({
  ...person,
  mutates: true,
  name: 'pins.add',
  summary: text.actions.pinPage,
  input: z.object(page),
  example: examplePage,
  run: (ctx, input) => {
    ctx.services.home.pin(ctx.session, input)
    return { done: true }
  },
})

export const unpinPage = defineAction({
  ...person,
  mutates: true,
  name: 'pins.remove',
  summary: text.actions.unpinPage,
  input: z.object(page),
  example: examplePage,
  run: (ctx, input) => {
    ctx.services.home.unpin(ctx.session, input)
    return { done: true }
  },
})

export const movePin = defineAction({
  ...person,
  mutates: true,
  name: 'pins.move',
  summary: text.actions.movePin,
  input: z.object({ ...page, afterId: NodeIdSchema.nullable() }),
  example: { ...examplePage, afterId: null },
  run: (ctx, { afterId, ...input }) => {
    ctx.services.home.move(ctx.session, input, afterId)
    return { done: true }
  },
})
