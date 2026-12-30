import { z } from 'zod'

/**
 * Node kinds that can sit in the tree. Each name has a folder under server/src/kinds/. A new kind
 * adds its name here; the tree validates create_node against this list and nothing else.
 */
export const nodeKinds = ['doc', 'database', 'app'] as const
export type NodeKind = (typeof nodeKinds)[number]

/**
 * What the spreadsheets of before were called (docs/decisions/86). Their nodes are gone, but history has their
 * changes and documents have lines that embed them, and both still have to be read.
 */
export const formerSheet = { kind: 'sheet', tables: '_aina_sheet_' } as const

/**
 * Kinds one node of which can be put back from a restore point (decision 35). An app keeps its own
 * versions. registry.ts does not compile until every kind is either here with its tables named, or null
 * there.
 */
export const restorableKinds = ['doc', 'database'] as const satisfies readonly NodeKind[]
export type RestorableKind = (typeof restorableKinds)[number]
export const isRestorable = (kind: string): kind is RestorableKind =>
  (restorableKinds as readonly string[]).includes(kind)

export const NodeKindSchema = z.enum(nodeKinds)
