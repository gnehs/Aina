import { z } from 'zod'
import { isBuiltInTool } from './built-in-tools'
import type { NodeId } from './ids'
import { NodeKindSchema } from './kinds'
import { defineTable, type RowOf, type RuleReader, type Stamped } from './table'
import { text } from './text'

const columns = {
  id: z.string(),
  parent_id: z.string().nullable(),
  kind: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  pos: z.string(),
  agent_hidden: z.union([z.literal(0), z.literal(1)]),
  deleted_at: z.string().nullable(),
}
type NodeContent = RowOf<typeof columns>
type NodeChange = { readonly before: NodeContent | null; readonly after: NodeContent | null }

/**
 * Why there are no nodes of this kind any more, or null for one there is. The history still has them: the terminal
 * and the browser every project has now without a node, and spreadsheets (docs/decisions/86).
 */
export function kindGone(kind: string): string | null {
  if (NodeKindSchema.safeParse(kind).success) return null
  return isBuiltInTool(kind) ? text.rules.builtInTool : text.rules.spreadsheetGone
}

/** No write makes a node of a kind that is gone, an undo of an old change included. */
function kindExists({ after }: NodeChange): string | null {
  return after && kindGone(after.kind)
}

/** A node's parent must exist. Checked when the parent changes, so renaming never pays for it. */
function parentExists({ before, after }: NodeChange, read: RuleReader): string | null {
  if (!after || after.parent_id === null || after.parent_id === before?.parent_id) return null
  return read.get(nodesTable, { id: after.parent_id }) ? null : text.rules.parentMissing
}

/** The tree stays a tree: walking up from the new parent never reaches the node itself. */
function noCycle({ before, after }: NodeChange, read: RuleReader): string | null {
  if (!after || after.parent_id === null || after.parent_id === before?.parent_id) return null
  const seen = new Set<string>()
  for (
    let cur: string | null = after.parent_id;
    cur !== null;
    cur = read.get(nodesTable, { id: cur })?.parent_id ?? null
  ) {
    if (cur === after.id) return text.rules.nodeIntoItself
    if (seen.has(cur)) return text.rules.treeCorrupt
    seen.add(cur)
  }
  return null
}

/** Removing a row (undoing its creation) may not strand its children; deleting a node is a soft delete. */
function noOrphans({ before, after }: NodeChange, read: RuleReader): string | null {
  if (after !== null || before === null) return null
  return read.list(nodesTable, { parent_id: before.id }).length > 0 ? text.rules.nodeHasChildren : null
}

/** The tree. One row per node; the title and the position are the versioned unit (03: 樹的操作以節點為單位). */
export const nodesTable = defineTable({
  name: '_aina_nodes',
  key: ['id'],
  columns,
  node: (row) => row.id as NodeId,
  shown: 'asStored',
  search: (row) => row.title,
  rules: [kindExists, parentExists, noCycle, noOrphans],
})

export type NodeRow = Stamped<ReturnType<typeof nodesTable.parse>>

export function nodeIdOf(row: NodeRow): NodeId {
  return row.id as NodeId
}

export function parentOf(row: NodeRow): NodeId | null {
  return row.parent_id as NodeId | null
}
