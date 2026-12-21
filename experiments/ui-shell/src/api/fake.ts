import {
  type Actor,
  childrenOf,
  descendantIds,
  moveNode,
  type NodeId,
  type NodeKind,
  type Person,
  type Project,
  type ProjectId,
  type RestorePoint,
  type RestorePointId,
  type Session,
  type TreeNode,
} from "../domain"
import { type ActionInput, type ActionName, type ActionOutput, ApiError, type ApiErrorCode, type Transport } from "./actions"

const ME: Person = { id: "u-me", name: "小明" }
const ZHE: Person = { id: "u-zhe", name: "阿哲" }
const human = (person: Person): Actor => ({ kind: "human", person })
const rakazo: Actor = { kind: "agent", name: "Rakazo", owner: ME }

type Snapshot = TreeNode[]

type Db = {
  clock: number
  session: Session | null
  usedTokens: string[]
  projects: Project[]
  nodes: TreeNode[]
  trash: { node: TreeNode; deletedAt: string }[]
  points: (RestorePoint & { snapshot: Snapshot })[]
}

const STORAGE_KEY = "aina-fake-db-v1"
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

function seed(): Db {
  let clock = 1
  const tick = () => ++clock
  const pid = (s: string) => s as ProjectId
  const nid = (s: string) => s as NodeId
  const project = (id: string, name: string, emoji: string, extra: Partial<Project> = {}): Project => ({
    id: pid(id),
    name,
    emoji,
    status: "active",
    owner: ME,
    isNotes: false,
    rev: tick(),
    ...extra,
  })
  const projects: Project[] = [
    project("notes", "筆記", "📝", { isNotes: true }),
    project("travel", "旅行安排", "🌸"),
    project("assets", "資產管理", "💰"),
    project("camping", "露營清單", "🏕️", { owner: ZHE }),
    project("fares", "票價追蹤", "🧪", {
      status: "draft",
      draftOrigin: { agent: "Rakazo", reason: "每天早上比對東京來回機票，結果放進儀表板" },
    }),
    project("seoul", "2025 首爾自由行", "🗼", { status: "retired" }),
  ]
  const rows: [string, string, string | null, NodeKind, string, string][] = [
    ["n-closing", "notes", null, "doc", "結案：2026 東京賞櫻", "📄"],
    ["n-ideas", "notes", null, "doc", "隨手記", "💡"],
    ["n-overview", "travel", null, "doc", "行程總覽", "📄"],
    ["n-daily", "travel", "n-overview", "sheet", "每日行程", "🗓️"],
    ["n-spots", "travel", "n-overview", "database", "景點清單", "🗃️"],
    ["n-map", "travel", null, "app", "行程地圖", "🗺️"],
    ["n-board", "travel", null, "dashboard", "出發前總覽", "📈"],
    ["n-browser", "travel", null, "window", "訂房瀏覽器", "🪟"],
    ["n-accounts", "assets", null, "sheet", "帳戶", "📊"],
    ["n-gear", "camping", null, "database", "裝備", "🎒"],
    ["n-menu", "camping", null, "doc", "菜單", "🍳"],
    ["n-fare-board", "fares", null, "dashboard", "票價走勢", "📉"],
    ["n-seoul-plan", "seoul", null, "doc", "行程", "📄"],
  ]
  const order = new Map<string, number>()
  const nodes: TreeNode[] = rows.map(([id, projectId, parentId, kind, name, emoji]) => {
    const k = `${projectId}/${parentId}`
    const o = order.get(k) ?? 0
    order.set(k, o + 1)
    return {
      id: nid(id),
      projectId: pid(projectId),
      parentId: parentId ? nid(parentId) : null,
      kind,
      name,
      emoji,
      order: o,
      rev: tick(),
      updatedAt: hoursAgo(3),
      updatedBy: projectId === "camping" ? human(ZHE) : human(ME),
    }
  })
  const travel = nodes.filter((n) => n.projectId === "travel")
  const point = (id: string, h: number, by: Actor, summary: string, trigger: "manual" | "auto", name?: string) => ({
    id: id as RestorePointId,
    projectId: pid("travel"),
    at: hoursAgo(h),
    by,
    summary,
    trigger,
    name,
    snapshot: structuredClone(travel),
  })
  const points = [
    point("rp-1", 50, human(ME), "建立專案，匯入景點清單", "manual", "出發前的版本"),
    point("rp-2", 26, rakazo, "改了行程地圖的程式和 3 個景點", "auto"),
    point("rp-3", 5, rakazo, "每日行程新增 12 列", "auto"),
    point("rp-4", 1, human(ME), "改了行程總覽的 2 個段落", "auto"),
  ]
  return { clock, session: null, usedTokens: [], projects, nodes, trash: [], points }
}

function load(): Db {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as Db
  } catch {
    // A broken or unavailable store starts over from the seed.
  }
  return seed()
}

let db = load()
const save = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
  } catch {
    // Private browsing can refuse storage; the session still works in memory.
  }
}

type Fault = { action: ActionName | "*"; code: ApiErrorCode }
const faults: Fault[] = []
let latency = 180

const err = (code: ApiErrorCode, message: string = code, current?: TreeNode) => new ApiError(code, message, current)
const requireSession = () => {
  if (!db.session) throw err("unauthenticated")
  return db.session.user
}
const findNode = (id: NodeId) => {
  const n = db.nodes.find((x) => x.id === id)
  if (!n) throw err("not_found")
  return n
}
const writable = (projectId: ProjectId) => {
  const p = db.projects.find((x) => x.id === projectId)
  if (!p) throw err("not_found")
  if (p.status === "retired") throw err("forbidden", "retired")
  return p
}
const checkRev = (node: TreeNode, rev: number) => {
  if (node.rev !== rev) throw err("conflict", "conflict", structuredClone(node))
}
const stamp = (node: TreeNode, by: Actor): TreeNode => ({
  ...node,
  rev: ++db.clock,
  updatedAt: new Date().toISOString(),
  updatedBy: by,
})

/** Someone else edits the node right before our write lands, so our rev is stale. */
function editAsOther(id: NodeId) {
  const n = db.nodes.find((x) => x.id === id)
  if (!n) return
  const edited = stamp({ ...n, name: `${n.name}（阿哲改過）` }, human(ZHE))
  db.nodes = db.nodes.map((x) => (x.id === id ? edited : x))
}

const handlers: { [A in ActionName]: (input: ActionInput<A>) => ActionOutput<A> } = {
  "auth.redeemLink": ({ token }) => {
    if (db.usedTokens.includes(token) || token.startsWith("used-")) throw err("link_used")
    if (token.startsWith("expired-")) throw err("link_expired")
    if (!token.startsWith("valid-")) throw err("link_invalid")
    db.usedTokens.push(token)
    db.session = { user: ME }
    return db.session
  },
  "auth.session": () => db.session,
  "auth.signOut": () => {
    db.session = null
    return null
  },
  "workspace.load": () => {
    requireSession()
    return { projects: structuredClone(db.projects), nodes: structuredClone(db.nodes) }
  },
  "project.create": ({ name, emoji }) => {
    const user = requireSession()
    if (!name.trim()) throw err("invalid")
    const p: Project = {
      id: `p-${crypto.randomUUID().slice(0, 8)}` as ProjectId,
      name: name.trim(),
      emoji,
      status: "active",
      owner: user,
      isNotes: false,
      rev: ++db.clock,
    }
    db.projects.push(p)
    return structuredClone(p)
  },
  "node.create": ({ projectId, parentId, kind, name, emoji }) => {
    const user = requireSession()
    writable(projectId)
    if (parentId) findNode(parentId)
    const n: TreeNode = stamp(
      {
        id: `n-${crypto.randomUUID().slice(0, 8)}` as NodeId,
        projectId,
        parentId,
        kind,
        name,
        emoji,
        order: childrenOf(db.nodes, projectId, parentId).length,
        rev: 0,
        updatedAt: "",
        updatedBy: human(user),
      },
      human(user),
    )
    db.nodes.push(n)
    return structuredClone(n)
  },
  "node.rename": ({ id, name, rev }) => {
    const user = requireSession()
    const n = findNode(id)
    writable(n.projectId)
    checkRev(n, rev)
    if (!name.trim()) throw err("invalid")
    const next = stamp({ ...n, name: name.trim() }, human(user))
    db.nodes = db.nodes.map((x) => (x.id === id ? next : x))
    return structuredClone(next)
  },
  "node.setEmoji": ({ id, emoji, rev }) => {
    const user = requireSession()
    const n = findNode(id)
    writable(n.projectId)
    checkRev(n, rev)
    const next = stamp({ ...n, emoji }, human(user))
    db.nodes = db.nodes.map((x) => (x.id === id ? next : x))
    return structuredClone(next)
  },
  "node.move": ({ id, parentId, index, rev }) => {
    const user = requireSession()
    const n = findNode(id)
    writable(n.projectId)
    checkRev(n, rev)
    if (parentId) {
      const parent = findNode(parentId)
      if (parent.projectId !== n.projectId) throw err("invalid", "cross_project")
      if (parentId === id || descendantIds(db.nodes, id).includes(parentId)) throw err("invalid", "into_self")
    }
    const before = new Map(db.nodes.map((x) => [x.id, x]))
    db.nodes = moveNode(db.nodes, id, parentId, index).map((x) =>
      x.id === id ? stamp(x, human(user)) : x,
    )
    return structuredClone(db.nodes.filter((x) => x.projectId === n.projectId && before.get(x.id) !== x))
  },
  "node.delete": ({ id, rev }) => {
    requireSession()
    const n = findNode(id)
    writable(n.projectId)
    checkRev(n, rev)
    const ids = [id, ...descendantIds(db.nodes, id)]
    const at = new Date().toISOString()
    db.trash.push(...db.nodes.filter((x) => ids.includes(x.id)).map((node) => ({ node, deletedAt: at })))
    db.nodes = db.nodes.filter((x) => !ids.includes(x.id))
    return { deleted: ids }
  },
  "node.restore": ({ id }) => {
    const user = requireSession()
    const entry = db.trash.find((t) => t.node.id === id)
    if (!entry) throw err("not_found")
    const batch = db.trash.filter((t) => t.deletedAt === entry.deletedAt).map((t) => stamp(t.node, human(user)))
    db.trash = db.trash.filter((t) => t.deletedAt !== entry.deletedAt)
    db.nodes.push(...batch)
    return structuredClone(batch)
  },
  "restorePoint.list": ({ projectId }) => {
    requireSession()
    return db.points
      .filter((p) => p.projectId === projectId)
      .map(({ snapshot: _s, ...p }) => p)
      .sort((a, b) => b.at.localeCompare(a.at))
  },
  "restorePoint.create": ({ projectId, name }) => {
    const user = requireSession()
    const point = {
      id: `rp-${crypto.randomUUID().slice(0, 8)}` as RestorePointId,
      projectId,
      at: new Date().toISOString(),
      by: human(user),
      summary: "手動建立",
      trigger: "manual" as const,
      name: name.trim() || undefined,
      snapshot: structuredClone(db.nodes.filter((n) => n.projectId === projectId)),
    }
    db.points.push(point)
    const { snapshot: _s, ...out } = point
    return out
  },
  "project.rewind": ({ projectId, restorePointId }) => {
    const user = requireSession()
    writable(projectId)
    const target = db.points.find((p) => p.id === restorePointId)
    if (!target) throw err("not_found")
    const undo = {
      id: `rp-${crypto.randomUUID().slice(0, 8)}` as RestorePointId,
      projectId,
      at: new Date().toISOString(),
      by: human(user),
      summary: "倒回前自動建立",
      trigger: "auto" as const,
      snapshot: structuredClone(db.nodes.filter((n) => n.projectId === projectId)),
    }
    db.points.push(undo)
    // Every unit gets a fresh rev, so a stale rev held from before the rewind can't overwrite it.
    const restored = structuredClone(target.snapshot).map((n) => ({ ...n, rev: ++db.clock }))
    db.nodes = [...db.nodes.filter((n) => n.projectId !== projectId), ...restored]
    const { snapshot: _s, ...undoPoint } = undo
    return { nodes: structuredClone(restored), undoPoint }
  },
}

const targetOf = (input: unknown): NodeId | undefined =>
  typeof input === "object" && input && "id" in input && typeof input.id === "string" ? (input.id as NodeId) : undefined

export const fakeTransport: Transport = async (action, input) => {
  await new Promise((r) => setTimeout(r, latency))
  const i = faults.findIndex((f) => f.action === action || (f.action === "*" && !action.startsWith("auth.") && action !== "workspace.load" && action !== "restorePoint.list"))
  if (i >= 0) {
    const [fault] = faults.splice(i, 1)
    if (fault!.code === "conflict") {
      const target = targetOf(input)
      if (target) editAsOther(target)
    } else {
      throw err(fault!.code)
    }
  }
  try {
    const handler = handlers[action] as (input: ActionInput<typeof action>) => ActionOutput<typeof action>
    return handler(structuredClone(input))
  } finally {
    save()
  }
}

/** Hooks for trying failure paths by hand and from the browser checks. */
export const fakeControls = {
  failNext(action: ActionName | "*", code: ApiErrorCode) {
    faults.push({ action, code })
  },
  editAsOther(id: string) {
    editAsOther(id as NodeId)
    save()
  },
  setLatency(ms: number) {
    latency = ms
  },
  reset() {
    db = seed()
    save()
  },
}

if (typeof window !== "undefined") {
  Object.assign(window, { __ainaFake: fakeControls })
}
