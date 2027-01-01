import type { TreeReorderRow } from '@ui-sdk/core'
import {
  childrenOf,
  type NodeId,
  nodeKey,
  type Project,
  type ProjectId,
  parseKey,
  projectKey,
  type RowKey,
  type TreeNode,
} from '../../domain'
import type { TreeState, WorkspaceState } from '../../state/workspace'
import type { RowMeta } from '../tree/node-tree'

/**
 * The app a project's row stands for: it is all there is at the top, so the two are one row. Not while the
 * project is a draft, whose own page is where the person decides to keep it, nor while the app is not saved
 * yet or is being named in the tree, which takes a row of its own.
 */
export function soleApp(
  project: Project,
  tree: TreeState | undefined,
  renaming: WorkspaceState['renaming'],
): TreeNode | null {
  if (project.lifecycle === 'draft' || tree?.status !== 'ready') return null
  const [only, another] = childrenOf(tree.nodes, null)
  if (!only || another || only.kind !== 'app' || only.pending) return null
  return renaming?.where === 'tree' && renaming.key === nodeKey(only.id) ? null : only
}

type Row = RowMeta & {
  projectId: ProjectId
  parentKey: string | null
  /** Where whether it is open is kept: its own key, or that of the app it stands for. */
  fold: string
  /** On a project's row, the app it stands for. */
  app: TreeNode | null
}

export type SectionModel = {
  /** Every row in reading order, closed branches included. */
  rows: TreeReorderRow[]
  /** The rows to render: those whose ancestors are all open. */
  visible: TreeReorderRow[]
  meta: Map<string, Row>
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
  renaming: WorkspaceState['renaming'] = null,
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
      fold: key,
      app: null,
    })
    kids.forEach((k, i) => {
      addNode(nodes, k, depth + 1, shown && open.has(key), key, i + 1, kids.length)
    })
  }

  projects.forEach((p, i) => {
    const key = projectKey(p.id)
    const tree = trees[p.id]
    const nodes = tree?.status === 'ready' ? tree.nodes : null
    const app = soleApp(p, tree, renaming)
    const fold = app ? nodeKey(app.id) : key
    // What is listed right under the row: under an app it stands for, that app's own pages.
    const top = nodes ? childrenOf(nodes, app?.id ?? null) : []
    const branch = nodes ? top.length > 0 : tree?.status !== 'missing'
    rows.push({ key, depth: 0 })
    visible.push({ key, depth: 0 })
    meta.set(key, {
      label: p.name,
      branch,
      expanded: open.has(fold) && branch,
      current: key === currentKey || (!!app && fold === currentKey),
      position: i + 1,
      setSize: projects.length,
      projectId: p.id,
      parentKey: null,
      fold,
      app,
    })
    if (nodes) {
      top.forEach((n, j) => {
        addNode(nodes, n, 1, open.has(fold), key, j + 1, top.length)
      })
    }
  })
  return { rows, visible, meta }
}

/**
 * The page that one dropped right under the row `parentKey` goes under: null for the top of the project.
 * A project's row that stands for its app has that app's pages under it.
 */
export function pageUnder(meta: SectionModel['meta'], parentKey: string): NodeId | null {
  const ref = parseKey(parentKey as RowKey)
  return ref.kind === 'node' ? ref.id : (meta.get(parentKey)?.app?.id ?? null)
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
