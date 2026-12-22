import type { Visibility } from '../core/access'
import { type AppFolder, libraryTables } from '../core/apps'
import { fail } from '../core/errors'
import { inFolder } from '../core/filename'
import { asRev, type NodeId, type Rev } from '../core/ids'
import { type NodeRow, nodesTable } from '../core/nodes'
import { type Cell, type KeyOf, keyValues, type Row, type Stamped, type TableDef } from '../core/table'
import type { Db, Param } from '../store/sqlite'

/**
 * The only way action bodies read project content. Every read is filtered by the handle's visibility:
 * a node that is deleted, under a deleted node, or (for agents) marked agent_hidden or under one does
 * not exist here, and neither do the rows that belong to it.
 */
export interface ReadView {
  /** The clock value now. A later write that carries it as `basis` conflicts with anything changed since. */
  basis(): Rev
  /** The node, or Abort(not_found). */
  node(id: NodeId): NodeRow
  findNode(id: NodeId): NodeRow | null
  /** A deleted node whose ancestors are all visible (so it can be restored), or Abort(not_found). */
  trashedNode(id: NodeId): NodeRow
  /**
   * The node's row whatever state it is in: in the trash, or under something that is. null when it was
   * never there, is there no more, or this reader may not reach it.
   */
  storedNode(id: NodeId): NodeRow | null
  /** Every visible node, parents before children, siblings by position. */
  nodes(): NodeRow[]
  children(parent: NodeId | null): NodeRow[]
  /** Ancestors of a visible node, nearest first. */
  ancestors(id: NodeId): NodeRow[]
  /**
   * The clock value of the last committed write that changed any row of this visible node, raised to
   * the rewind floor. A reader that saw the node at `basis` has seen everything if this is ≤ basis;
   * editors poll it to notice other people's and agents' writes.
   */
  changedAt(id: NodeId): Rev
  get<R extends Row>(table: TableDef<R>, key: KeyOf<R>): Stamped<R> | null
  /** Rows matching every column = value pair in `where`, in key order. */
  list<R extends Row>(table: TableDef<R>, where?: Partial<R>): Stamped<R>[]
  /**
   * Says that the answer rests on this row, as when a name was looked up: a name means whatever had it
   * when the caller looked. A write whose `run`, or `prepare`, says so is refused when the row changed
   * since `basis`; for a read it means nothing. What finds something by its name says it itself, so
   * nobody who calls that has to remember to.
   */
  depend<R extends Row>(table: TableDef<R>, key: KeyOf<R>): void
  /**
   * Whether all rows that belong to no node, the file library's, are here. For an app that did not declare
   * files only those in its own folder are.
   */
  wholeProject(): boolean
  /** The folder of the app this reader comes through; null for everyone else. */
  appFolder(): AppFolder | null
  /** Where an app that is visible here keeps its files, or null when it has kept none yet. */
  folderOfApp(id: NodeId): string | null
  /** Whether this is a web page an agent wrote, used by a person or tried out by the agent, and not either of them. */
  throughApp(): boolean
  /** How many rows of `table` a visible node has, of those matching `where`. The table must keep its node in `node_id`. */
  countOf<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, where?: Partial<R>): number
  /** The rows of a visible node written after version `rev`: what someone who read at `rev` has not seen. */
  listSince<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, rev: number): Stamped<R>[]
}

type Tree = { visible: Map<string, NodeRow>; order: NodeRow[]; all: Map<string, NodeRow> }

export type ViewHandle = {
  readonly view: ReadView
  invalidate(): void
  /**
   * Whether this handle may touch the node at all: it exists and, for agents, neither it nor an
   * ancestor is agent_hidden. Deleted state is ignored, so trash can be restored. For the committer.
   */
  reachable(id: string): boolean
  /** Every node that exists but this handle may not reach. Old restore points hide these too. */
  unreachable(): ReadonlySet<string>
}

/**
 * `alsoHidden` hides more nodes than `visibility` would: a restore point's view passes the nodes that
 * are hidden now, so marking a node agent_hidden also hides it in every older point.
 */
export function createView(db: Db, visibility: Visibility, alsoHidden: ReadonlySet<string> = new Set()): ViewHandle {
  let tree: Tree | null = null
  let folder: AppFolder | null = null
  const { app } = visibility
  /** An app reaches a node it declared even when it did not declare the ones above it. */
  const declared = (id: string) => app === null || app.nodes.has(id)

  const hidden = (r: NodeRow) => (visibility.hideAgentHidden && r.agent_hidden === 1) || alsoHidden.has(r.id)

  const load = (): Tree => {
    if (tree) return tree
    const rows = db.all<NodeRow>(`SELECT * FROM ${nodesTable.name} ORDER BY parent_id, pos, id`)
    const all = new Map(rows.map((r) => [r.id, r]))
    const kids = new Map<string | null, NodeRow[]>()
    for (const r of rows) {
      const list = kids.get(r.parent_id) ?? []
      list.push(r)
      kids.set(r.parent_id, list)
    }
    const visible = new Map<string, NodeRow>()
    const order: NodeRow[] = []
    const walk = (parent: string | null) => {
      for (const r of kids.get(parent) ?? []) {
        if (r.deleted_at !== null || hidden(r)) continue
        if (declared(r.id)) {
          visible.set(r.id, r)
          order.push(r)
        }
        walk(r.id)
      }
    }
    walk(null)
    tree = { visible, order, all }
    return tree
  }

  /** Whether a node and everything above it is out of the trash, whoever may see it. */
  const standing = (id: string) => {
    const { all } = load()
    let row = all.get(id)
    while (row && row.deleted_at === null && row.parent_id !== null) row = all.get(row.parent_id)
    return row !== undefined && row.deleted_at === null
  }

  const loadFolder = (id: string): AppFolder => {
    const claims = db.all<{ node_id: string; folder: string }>(
      `SELECT node_id, folder FROM ${libraryTables.appFolders}`,
    )
    const path = standing(id) ? (claims.find((c) => c.node_id === id)?.folder ?? null) : null
    const inside = claims.filter((c) => c.node_id !== id && path !== null && inFolder(c.folder, path))
    return {
      path,
      holds: (f) => path !== null && inFolder(f, path) && !inside.some((c) => inFolder(f, c.folder)),
      taken(name) {
        if (claims.some((c) => inFolder(c.folder, name))) return true
        const rows = db.all<{ folder: string }>(`SELECT DISTINCT folder FROM ${libraryTables.files}`)
        return rows.some((r) => inFolder(r.folder, name))
      },
    }
  }

  const rowVisible = <R extends Row>(table: TableDef<R>, row: R) => {
    const node = table.node(row)
    if (node !== null) return load().visible.has(node)
    if (view.wholeProject()) return true
    const at = table.folder?.(row, view) ?? null
    return at !== null && view.appFolder()?.holds(at) === true
  }

  const reachable = (id: string) => {
    if (!declared(id)) return false
    const all = load().all
    const seen = new Set<string>()
    let cur = all.get(id)
    while (cur) {
      if (seen.has(cur.id)) throw new Error(`corrupt tree: parent chain of ${id} loops at ${cur.id}`)
      seen.add(cur.id)
      if (hidden(cur)) return false
      if (cur.parent_id === null) return true
      cur = all.get(cur.parent_id)
    }
    return false
  }

  const view: ReadView = {
    basis() {
      const r = db.get<{ clock: number }>('SELECT clock FROM _aina_meta WHERE id = 1')
      return asRev(r?.clock ?? 0)
    },
    node(id) {
      return view.findNode(id) ?? fail.notFound()
    },
    findNode(id) {
      return load().visible.get(id) ?? null
    },
    trashedNode(id) {
      const t = load()
      const row = t.all.get(id)
      if (!row || row.deleted_at === null) return fail.notFound()
      if (hidden(row)) return fail.notFound()
      if (row.parent_id !== null && !t.visible.has(row.parent_id)) return fail.notFound()
      return row
    },
    storedNode(id) {
      return reachable(id) ? (load().all.get(id) ?? null) : null
    },
    nodes() {
      return [...load().order]
    },
    children(parent) {
      return load().order.filter((r) => r.parent_id === parent)
    },
    ancestors(id) {
      const t = load()
      const out: NodeRow[] = []
      let cur = t.visible.get(id)?.parent_id ?? null
      while (cur !== null) {
        const row = t.visible.get(cur)
        if (!row) break
        out.push(row)
        cur = row.parent_id
      }
      return out
    },
    changedAt(id) {
      view.node(id)
      const at = db.get<{ rev: number }>('SELECT rev FROM _aina_node_revs WHERE node_id = ?', [id])?.rev ?? 0
      const floor = db.get<{ floor: number }>('SELECT floor FROM _aina_meta WHERE id = 1')?.floor ?? 0
      return asRev(Math.max(at, floor))
    },
    get<R extends Row>(table: TableDef<R>, key: KeyOf<R>) {
      const cond = table.key.map((k) => `${k} = ?`).join(' AND ')
      const row = db.get<Stamped<R>>(`SELECT * FROM ${table.name} WHERE ${cond}`, keyValues(table, key))
      return row && rowVisible(table, row) ? row : null
    },
    list<R extends Row>(table: TableDef<R>, filter: Partial<R> = {}) {
      const w = whereOf(table, filter)
      const rows = db.all<Stamped<R>>(`SELECT * FROM ${table.name}${w.sql} ORDER BY ${table.key.join(', ')}`, w.params)
      return rows.filter((r) => rowVisible(table, r))
    },
    depend() {},
    wholeProject: () => app === null || app.files,
    throughApp: () => app !== null,
    appFolder() {
      if (!app?.page) return null
      folder ??= loadFolder(app.page.id)
      return folder
    },
    folderOfApp: (id) => (load().visible.has(id) ? loadFolder(id).path : null),
    countOf<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, where: Partial<R> = {}) {
      view.node(node)
      const w = whereOf(table, { ...where, node_id: node })
      return db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table.name}${w.sql}`, w.params)?.n ?? 0
    },
    listSince<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, rev: number) {
      view.node(node)
      return db.all<Stamped<R>>(`SELECT * FROM ${table.name} WHERE node_id = ? AND _rev > ?`, [node, rev])
    },
  }
  return {
    view,
    invalidate() {
      tree = null
      folder = null
    },
    reachable,
    unreachable() {
      const t = load()
      const kids = new Map<string | null, NodeRow[]>()
      for (const r of t.all.values()) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r])
      const reached = new Set<string>()
      const walk = (parent: string | null) => {
        for (const r of kids.get(parent) ?? []) {
          if (hidden(r)) continue
          if (declared(r.id)) reached.add(r.id)
          walk(r.id)
        }
      }
      walk(null)
      return new Set([...t.all.keys()].filter((id) => !reached.has(id)))
    },
  }
}

/** `WHERE col = ? AND …` for a filter on declared columns; undefined values are skipped. */
export function whereOf<R extends Row>(table: TableDef<R>, filter: Partial<R>): { sql: string; params: Param[] } {
  const clauses: string[] = []
  const params: Param[] = []
  for (const [col, value] of Object.entries(filter) as [string, Cell | undefined][]) {
    if (value === undefined) continue
    if (!(table.columns as readonly string[]).includes(col)) throw new Error(`${table.name}: no column "${col}"`)
    if (value === null) clauses.push(`${col} IS NULL`)
    else {
      clauses.push(`${col} = ?`)
      params.push(value)
    }
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params }
}
