import type { TreeReorderRow } from "@ui-sdk/core"
import { childrenOf, type NodeId, type Project, type ProjectId, type TreeNode } from "../../domain"
import type { RowMeta } from "../tree/node-tree"

export type RowKey = `p:${string}` | `n:${string}`
export const projectKey = (id: ProjectId): RowKey => `p:${id}`
export const nodeKey = (id: NodeId): RowKey => `n:${id}`

export type RowRef = { kind: "project"; id: ProjectId } | { kind: "node"; id: NodeId }
export function parseKey(key: string): RowRef {
  return key.startsWith("p:")
    ? { kind: "project", id: key.slice(2) as ProjectId }
    : { kind: "node", id: key.slice(2) as NodeId }
}

export type SectionModel = {
  /** Every row in reading order, closed branches included. */
  rows: TreeReorderRow[]
  /** The rows to render: those whose ancestors are all open. */
  visible: TreeReorderRow[]
  meta: Map<string, RowMeta & { projectId: ProjectId; parentKey: string | null }>
}

export function buildSection(
  projects: readonly Project[],
  nodes: readonly TreeNode[],
  expanded: readonly string[],
  currentKey: string | null,
): SectionModel {
  const open = new Set(expanded)
  const rows: TreeReorderRow[] = []
  const visible: TreeReorderRow[] = []
  const meta: SectionModel["meta"] = new Map()

  const add = (
    key: RowKey,
    label: string,
    depth: number,
    childKeys: { key: RowKey; label: string; node: TreeNode }[],
    shown: boolean,
    projectId: ProjectId,
    parentKey: string | null,
    position: number,
    setSize: number,
  ) => {
    const row = { key, depth }
    rows.push(row)
    if (shown) visible.push(row)
    const expandedHere = open.has(key) && childKeys.length > 0
    meta.set(key, {
      label,
      branch: childKeys.length > 0,
      expanded: expandedHere,
      current: key === currentKey,
      position,
      setSize,
      projectId,
      parentKey,
    })
    childKeys.forEach((child, i) => {
      const grand = childrenOf(nodes, projectId, child.node.id).map((n) => ({ key: nodeKey(n.id), label: n.name, node: n }))
      add(child.key, child.label, depth + 1, grand, shown && open.has(key), projectId, key, i + 1, childKeys.length)
    })
  }

  projects.forEach((p, i) => {
    const top = childrenOf(nodes, p.id, null).map((n) => ({ key: nodeKey(n.id), label: n.name, node: n }))
    add(projectKey(p.id), p.name, 0, top, true, p.id, null, i + 1, projects.length)
  })
  return { rows, visible, meta }
}

/** The parent key and project a row would land in, read from the rows shown mid-drag. */
export function landingOf(rows: readonly TreeReorderRow[], key: string): { parent: string | null; root: string | null } {
  const index = rows.findIndex((r) => r.key === key)
  if (index < 0) return { parent: null, root: null }
  const depth = rows[index]!.depth
  let parent: string | null = null
  let root: string | null = null
  for (let i = index - 1; i >= 0; i--) {
    const r = rows[i]!
    if (parent === null && r.depth < depth) parent = r.key
    if (r.depth === 0) {
      root = r.key
      break
    }
  }
  return { parent, root }
}
