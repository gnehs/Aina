import { z } from 'zod'

/**
 * Node kinds that can sit in the tree. Each name has a folder under server/src/kinds/. A new kind
 * adds its name here; the tree validates create_node against this list and nothing else.
 */
export const nodeKinds = ['doc', 'sheet', 'database', 'app', 'browser', 'terminal'] as const
export type NodeKind = (typeof nodeKinds)[number]
export const NodeKindSchema = z.enum(nodeKinds)
