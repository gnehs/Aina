import type { TreeReorderRow } from '@ui-sdk/core'
import { childrenOf, type NodeId, type Project, type ProjectId, type TreeNode } from '../../domain'
import type { TreeState } from '../../state/workspace'
import type { RowMeta } from '../tree/node-tree'

export type RowKey = `p:${string}` | `n:${string}`
export const projectKey = (id: ProjectId): RowKey => `p:${id}`
export const nodeKey = (id: NodeId): RowKey => `n:${id}`

export type RowRef = { kind: 'project'; id: ProjectId } | { kind: 'node'; id: NodeId }
export function parseKey(key: string): RowRef {
  return key.startsWith('p:')
    ? { kind: 'project', id: key.slice(2) as ProjectId }
    : { kind: 'node', id: key.slice(2) as NodeId }
}

export type SectionModel = {
  /** Every row in reading order, closed branches included. */
  rows: TreeReorderRow[]
  /** The rows to render: those whose ancestors are all open. */
  visible: TreeReorderRow[]
  meta: Map<string, RowMeta & { projectId: ProjectId; parentKey: string | null }>
}

/**
 * Flattens the section's projects and their loaded trees into rows. A project whose tree is not read
 * yet counts as a branch, so it can be opened; opening it is what reads the tree.
 */
export function buildSection(
  projects: readonly Project[],
  trees: Readonly<Record<string, TreeState>>,
  expanded: readonly string[],
  currentKey: string | null,
): SectionModel {
  const open = new Set(expanded)
  const rows: TreeReorderRow[] = []
  const visible: TreeReorderRow[] = []
  const meta: SectionModel['meta'] = new Map()

  const addNode = (
    nodes: readonly TreeNode[],
    node: TreeNode,
    depth: number,
    shown: boolean,
    parentKey: string,
    position: number,
    setSize: number,
  ) => {
    const key = nodeKey(node.id)
    const kids = childrenOf(nodes, node.id)
    rows.push({ key, depth })
    if (shown) visible.push({ key, depth })
    meta.set(key, {
      label: node.title,
      branch: kids.length > 0,
      expanded: open.has(key) && kids.length > 0,
      current: key === currentKey,
      position,
      setSize,
      projectId: node.projectId,
      parentKey,
    })
    kids.forEach((k, i) => {
      addNode(nodes, k, depth + 1, shown && open.has(key), key, i + 1, kids.length)
    })
  }

  projects.forEach((p, i) => {
    const key = projectKey(p.id)
    const tree = trees[p.id]
    const nodes = tree?.status === 'ready' ? tree.nodes : null
    const top = nodes ? childrenOf(nodes, null) : []
    const branch = nodes ? top.length > 0 : tree?.status !== 'missing'
    rows.push({ key, depth: 0 })
    visible.push({ key, depth: 0 })
    meta.set(key, {
      label: p.name,
      branch,
      expanded: open.has(key) && branch,
      current: key === currentKey,
      position: i + 1,
      setSize: projects.length,
      projectId: p.id,
      parentKey: null,
    })
    if (nodes) {
      top.forEach((n, j) => {
        addNode(nodes, n, 1, open.has(key), key, j + 1, top.length)
      })
    }
  })
  return { rows, visible, meta }
}

/** The parent key and project a row would land in, read from the rows shown mid-drag. */
export function landingOf(
  rows: readonly TreeReorderRow[],
  key: string,
): { parent: string | null; root: string | null } {
  const index = rows.findIndex((r) => r.key === key)
  const row = rows[index]
  if (!row) return { parent: null, root: null }
  let parent: string | null = null
  let root: string | null = null
  for (let i = index - 1; i >= 0; i--) {
    const r = rows[i]
    if (!r) continue
    if (parent === null && r.depth < row.depth) parent = r.key
    if (r.depth === 0) {
      root = r.key
      break
    }
  }
  return { parent, root }
}
