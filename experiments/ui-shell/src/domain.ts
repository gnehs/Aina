type Brand<T, B extends string> = T & { readonly __brand: B }

export type ProjectId = Brand<string, "ProjectId">
export type NodeId = Brand<string, "NodeId">
export type RestorePointId = Brand<string, "RestorePointId">

export const NODE_KINDS = ["doc", "sheet", "database", "dashboard", "app", "window"] as const
export type NodeKind = (typeof NODE_KINDS)[number]

export type ProjectStatus = "draft" | "active" | "retired"

export type Person = { id: string; name: string }

export type Actor =
  | { kind: "human"; person: Person }
  | { kind: "agent"; name: string; owner: Person }

export type Project = {
  id: ProjectId
  name: string
  emoji: string
  status: ProjectStatus
  owner: Person
  isNotes: boolean
  draftOrigin?: { agent: string; reason: string }
  rev: number
}

export type TreeNode = {
  id: NodeId
  projectId: ProjectId
  parentId: NodeId | null
  kind: NodeKind
  name: string
  emoji: string
  order: number
  rev: number
  updatedAt: string
  updatedBy: Actor
}

export type RestorePoint = {
  id: RestorePointId
  projectId: ProjectId
  at: string
  by: Actor
  summary: string
  trigger: "manual" | "auto"
  name?: string
}

export type Session = { user: Person }

/** Which sidebar group a project sits in, as the signed-in person sees it. */
export type SidebarSection = "notes" | "mine" | "shared" | "drafts" | "retired"

export function sectionOf(project: Project, me: Person): SidebarSection {
  if (project.isNotes) return "notes"
  if (project.status === "draft") return "drafts"
  if (project.status === "retired") return "retired"
  return project.owner.id === me.id ? "mine" : "shared"
}

export function isReadOnly(project: Project): boolean {
  return project.status === "retired"
}

export function childrenOf(nodes: readonly TreeNode[], projectId: ProjectId, parentId: NodeId | null): TreeNode[] {
  return nodes
    .filter((n) => n.projectId === projectId && n.parentId === parentId)
    .sort((a, b) => a.order - b.order)
}

export function descendantIds(nodes: readonly TreeNode[], id: NodeId): NodeId[] {
  const out: NodeId[] = []
  const walk = (parent: NodeId) => {
    for (const n of nodes) {
      if (n.parentId === parent) {
        out.push(n.id)
        walk(n.id)
      }
    }
  }
  walk(id)
  return out
}

export function ancestorsOf(nodes: readonly TreeNode[], id: NodeId): TreeNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: TreeNode[] = []
  let cur = byId.get(id)?.parentId ?? null
  while (cur) {
    const n = byId.get(cur)
    if (!n) break
    out.unshift(n)
    cur = n.parentId
  }
  return out
}

/**
 * Moves `id` under `parentId` at `index` among its new siblings and renumbers
 * both sibling lists. Pure, so the optimistic client and the fake server share it.
 */
export function moveNode(
  nodes: readonly TreeNode[],
  id: NodeId,
  parentId: NodeId | null,
  index: number,
): TreeNode[] {
  const moving = nodes.find((n) => n.id === id)
  if (!moving) return [...nodes]
  const siblings = childrenOf(nodes, moving.projectId, parentId).filter((n) => n.id !== id)
  siblings.splice(Math.min(index, siblings.length), 0, { ...moving, parentId })
  const order = new Map(siblings.map((n, i) => [n.id, i]))
  const oldSiblings = childrenOf(nodes, moving.projectId, moving.parentId).filter((n) => n.id !== id)
  const oldOrder = new Map(oldSiblings.map((n, i) => [n.id, i]))
  return nodes.map((n) => {
    if (n.id === id) return { ...n, parentId, order: order.get(id)! }
    if (order.has(n.id)) return { ...n, order: order.get(n.id)! }
    if (oldOrder.has(n.id)) return { ...n, order: oldOrder.get(n.id)! }
    return n
  })
}

export const DEFAULT_EMOJI: Record<NodeKind, string> = {
  doc: "📄",
  sheet: "📊",
  database: "🗃️",
  dashboard: "📈",
  app: "🧩",
  window: "🪟",
}
