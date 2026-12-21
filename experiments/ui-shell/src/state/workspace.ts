import { useSyncExternalStore } from "react"
import { ApiError } from "../api/actions"
import { api } from "../api/client"
import {
  DEFAULT_EMOJI,
  descendantIds,
  moveNode,
  type NodeId,
  type NodeKind,
  type Person,
  type Project,
  type ProjectId,
  type RestorePoint,
  type TreeNode,
} from "../domain"
import { t } from "../i18n/zh-TW"
import { notify, reportFailure } from "./feedback"

export type WorkspaceState = {
  status: "loading" | "ready" | "error"
  me: Person | null
  projects: Project[]
  nodes: TreeNode[]
  /** Row keys (`p:<id>` or `n:<id>`) that are open in the sidebar. Kept per person, on this device. */
  expanded: string[]
  /** The node whose name is being edited in place, and where. */
  renaming: { id: NodeId; where: "tree" | "title" } | null
  /** Bumps when a project's restore points change, so open lists refetch. */
  pointsVersion: number
}

const EXPANDED_KEY = "aina-expanded"
const readExpanded = (): string[] => {
  try {
    const raw = localStorage.getItem(EXPANDED_KEY)
    if (raw) return JSON.parse(raw) as string[]
  } catch {
    // Fall through to the default.
  }
  return ["p:notes", "p:travel", "n:n-overview"]
}

let state: WorkspaceState = {
  status: "loading",
  me: null,
  projects: [],
  nodes: [],
  expanded: readExpanded(),
  renaming: null,
  pointsVersion: 0,
}
const listeners = new Set<() => void>()
function set(patch: Partial<WorkspaceState> | ((s: WorkspaceState) => Partial<WorkspaceState>)) {
  const prev = state.expanded
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }
  if (state.expanded !== prev) {
    try {
      localStorage.setItem(EXPANDED_KEY, JSON.stringify(state.expanded))
    } catch {
      // Losing the open branches on reload is acceptable.
    }
  }
  listeners.forEach((l) => l())
}

export function useWorkspace<T>(select: (s: WorkspaceState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(state),
  )
}
export const getWorkspace = () => state

const replaceNodes = (nodes: TreeNode[], incoming: readonly TreeNode[]) => {
  const byId = new Map(incoming.map((n) => [n.id, n]))
  const known = new Set(nodes.map((n) => n.id))
  return [...nodes.map((n) => byId.get(n.id) ?? n), ...incoming.filter((n) => !known.has(n.id))]
}

/**
 * Runs one write: shows its result at once, sends it, and on failure puts
 * back exactly the nodes it touched. A conflict also takes in what the server
 * holds now, so the next try starts from the other person's edit.
 */
async function mutate<R>(opts: {
  apply: (nodes: TreeNode[]) => TreeNode[]
  send: () => Promise<R>
  commit?: (result: R) => void
  retry?: () => void
}): Promise<R | undefined> {
  const before = state.nodes
  const after = opts.apply(before)
  const beforeById = new Map(before.map((n) => [n.id, n]))
  const afterIds = new Set(after.map((n) => n.id))
  const touched = [
    ...after.filter((n) => beforeById.get(n.id) !== n).map((n) => n.id),
    ...before.filter((n) => !afterIds.has(n.id)).map((n) => n.id),
  ]
  set({ nodes: after })
  try {
    const result = await opts.send()
    opts.commit?.(result)
    return result
  } catch (error) {
    set((s) => {
      const rolled = s.nodes.filter((n) => !touched.includes(n.id) || beforeById.has(n.id))
      const restored = touched.flatMap((id) => (beforeById.has(id) ? [beforeById.get(id)!] : []))
      let nodes = replaceNodes(rolled, restored)
      if (error instanceof ApiError && error.code === "conflict" && error.current) {
        nodes = replaceNodes(nodes, [error.current])
      }
      return { nodes }
    })
    reportFailure(error, state.me?.id ?? "", opts.retry)
    return undefined
  }
}

const nodeById = (id: NodeId) => state.nodes.find((n) => n.id === id)

export const workspace = {
  async load() {
    set({ status: "loading" })
    try {
      const session = await api.call("auth.session", {})
      if (!session) {
        set({ status: "error", me: null })
        return false
      }
      const { projects, nodes } = await api.call("workspace.load", {})
      set({ status: "ready", me: session.user, projects, nodes })
      return true
    } catch {
      set({ status: "error" })
      return false
    }
  },

  setExpanded(expanded: string[]) {
    set({ expanded })
  },
  expand(key: string) {
    if (!state.expanded.includes(key)) set({ expanded: [...state.expanded, key] })
  },
  toggle(key: string) {
    set({ expanded: state.expanded.includes(key) ? state.expanded.filter((k) => k !== key) : [...state.expanded, key] })
  },
  startRename(id: NodeId, where: "tree" | "title" = "tree") {
    set({ renaming: { id, where } })
  },
  stopRename() {
    set({ renaming: null })
  },

  async createProject(name: string, emoji: string): Promise<Project | undefined> {
    try {
      const project = await api.call("project.create", { name, emoji })
      set((s) => ({ projects: [...s.projects, project] }))
      return project
    } catch (error) {
      reportFailure(error, state.me?.id ?? "")
      return undefined
    }
  },

  async createNode(projectId: ProjectId, parentId: NodeId | null, kind: NodeKind): Promise<TreeNode | undefined> {
    const name = t.kindName[kind] === "app" ? "新 app" : `新${t.kindName[kind]}`
    const tempId = `tmp-${crypto.randomUUID()}` as NodeId
    const temp: TreeNode = {
      id: tempId,
      projectId,
      parentId,
      kind,
      name,
      emoji: DEFAULT_EMOJI[kind],
      order: Number.MAX_SAFE_INTEGER,
      rev: -1,
      updatedAt: new Date().toISOString(),
      updatedBy: { kind: "human", person: state.me! },
    }
    if (parentId) this.expand(`n:${parentId}`)
    else this.expand(`p:${projectId}`)
    const created = await mutate({
      apply: (nodes) => [...nodes, temp],
      send: () => api.call("node.create", { projectId, parentId, kind, name, emoji: temp.emoji }),
      commit: (node) => set((s) => ({ nodes: s.nodes.map((n) => (n.id === tempId ? node : n)) })),
      retry: () => void workspace.createNode(projectId, parentId, kind),
    })
    return created
  },

  async rename(id: NodeId, name: string) {
    const node = nodeById(id)
    const trimmed = name.trim()
    if (!node || !trimmed || trimmed === node.name) return
    await mutate({
      apply: (nodes) => nodes.map((n) => (n.id === id ? { ...n, name: trimmed } : n)),
      send: () => api.call("node.rename", { id, name: trimmed, rev: node.rev }),
      commit: (next) => set((s) => ({ nodes: replaceNodes(s.nodes, [next]) })),
      retry: () => void workspace.rename(id, name),
    })
  },

  async setEmoji(id: NodeId, emoji: string) {
    const node = nodeById(id)
    if (!node || emoji === node.emoji) return
    await mutate({
      apply: (nodes) => nodes.map((n) => (n.id === id ? { ...n, emoji } : n)),
      send: () => api.call("node.setEmoji", { id, emoji, rev: node.rev }),
      commit: (next) => set((s) => ({ nodes: replaceNodes(s.nodes, [next]) })),
      retry: () => void workspace.setEmoji(id, emoji),
    })
  },

  async move(id: NodeId, parentId: NodeId | null, index: number) {
    const node = nodeById(id)
    if (!node) return
    if (parentId) this.expand(`n:${parentId}`)
    await mutate({
      apply: (nodes) => moveNode(nodes, id, parentId, index),
      send: () => api.call("node.move", { id, parentId, index, rev: node.rev }),
      commit: (changed) => set((s) => ({ nodes: replaceNodes(s.nodes, changed) })),
      retry: () => void workspace.move(id, parentId, index),
    })
  },

  async remove(id: NodeId) {
    const node = nodeById(id)
    if (!node) return
    const gone = new Set([id, ...descendantIds(state.nodes, id)])
    const result = await mutate({
      apply: (nodes) => nodes.filter((n) => !gone.has(n.id)),
      send: () => api.call("node.delete", { id, rev: node.rev }),
      retry: () => void workspace.remove(id),
    })
    if (!result) return
    const others = result.deleted.length - 1
    notify(others > 0 ? t.toast.deletedWithChildren(node.name, others) : t.toast.deleted(node.name), {
      duration: 8000,
      action: { label: t.toast.undo, onAction: () => workspace.restore(id, node.name) },
    })
  },

  async restore(id: NodeId, name: string) {
    try {
      const nodes = await api.call("node.restore", { id })
      set((s) => ({ nodes: replaceNodes(s.nodes, nodes) }))
      notify(t.toast.restored(name), { type: "success" })
    } catch (error) {
      reportFailure(error, state.me?.id ?? "")
    }
  },

  async createRestorePoint(projectId: ProjectId, name: string): Promise<RestorePoint | undefined> {
    try {
      const point = await api.call("restorePoint.create", { projectId, name })
      set((s) => ({ pointsVersion: s.pointsVersion + 1 }))
      return point
    } catch (error) {
      reportFailure(error, state.me?.id ?? "")
      return undefined
    }
  },

  async rewind(projectId: ProjectId, point: RestorePoint): Promise<RestorePoint | undefined> {
    try {
      const { nodes, undoPoint } = await api.call("project.rewind", { projectId, restorePointId: point.id })
      set((s) => ({
        nodes: [...s.nodes.filter((n) => n.projectId !== projectId), ...nodes],
        pointsVersion: s.pointsVersion + 1,
        renaming: null,
      }))
      return undoPoint
    } catch (error) {
      reportFailure(error, state.me?.id ?? "")
      return undefined
    }
  },
}
