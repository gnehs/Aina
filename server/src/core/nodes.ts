import { z } from 'zod'
import type { NodeId } from './ids'
import { defineTable, type Stamped } from './table'

/** The tree. One row per node; the title and the position are the versioned unit (03: 樹的操作以節點為單位). */
export const nodesTable = defineTable({
  name: '_aina_nodes',
  key: ['id'],
  columns: {
    id: z.string(),
    parent_id: z.string().nullable(),
    kind: z.string(),
    title: z.string(),
    icon: z.string().nullable(),
    pos: z.string(),
    agent_hidden: z.union([z.literal(0), z.literal(1)]),
    deleted_at: z.string().nullable(),
  },
  node: (row) => row.id as NodeId,
  search: (row) => row.title,
})

export type NodeRow = Stamped<ReturnType<typeof nodesTable.parse>>

export function nodeIdOf(row: NodeRow): NodeId {
  return row.id as NodeId
}

export function parentOf(row: NodeRow): NodeId | null {
  return row.parent_id as NodeId | null
}
