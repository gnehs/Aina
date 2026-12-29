import { z } from 'zod'
import { defineTable } from './table'

/**
 * What every project has without anybody adding it (docs/decisions/84): a terminal and a browser. Each was a
 * kind of node in the tree until then. A person uses them by their role; for AI agents the owner has one
 * switch for each.
 */
export const builtInTools = ['terminal', 'browser'] as const
export type BuiltInTool = (typeof builtInTools)[number]

export const isBuiltInTool = (kind: string): kind is BuiltInTool => (builtInTools as readonly string[]).includes(kind)

/** What the tree of a project from before held of them (migrations/project/0003). Nothing writes it. */
export const formerToolsTable = defineTable({
  name: '_aina_former_tools',
  key: ['id'],
  columns: {
    id: z.string(),
    kind: z.enum(builtInTools),
    agents_saw: z.union([z.literal(0), z.literal(1)]),
    live: z.union([z.literal(0), z.literal(1)]),
  },
  node: null,
})
