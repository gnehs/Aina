import type { Visibility } from '../core/access'
import { type AppFolder, libraryTables } from '../core/apps'
import { fail } from '../core/errors'
import { inFolder } from '../core/filename'
import { asRev, type NodeId, type Rev } from '../core/ids'
import { type NodeRow, nodesTable } from '../core/nodes'
import { rowDocsMoved } from '../core/row-docs'
import {
  type AnyTable,
  type Cell,
  type KeyOf,
  keyValues,
  type LinkedLibrary,
  type Reach,
  type Row,
  type Stamped,
  type TableDef,
} from '../core/table'
import type { LinkScope } from '../core/visitor'
import type { Db, Param } from '../store/sqlite'
import { type RowDoc, type SeenTree, type StoredTree, treeOf } from './tree'

export type { RowDoc } from './tree'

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
  /** Whose document a visible node is, when it is the document of a row (core/row-docs.ts); null otherwise. */
  rowDoc(id: NodeId): RowDoc | null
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
  /**
   * The same for the tree itself: the last write that made, renamed, moved or deleted any node, raised to
   * the rewind floor. Hidden nodes count, so it is for someone who may see them all; anyone else gets
   * `basis()`, which does not tell a change in the tree from one in some page.
   */
  treeChangedAt(): Rev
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
   * files only those in its own folder are; through a view link, those of the files it shows are.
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
  /**
   * Of those rows: the greatest `last`, null when there are none, and how many bytes `texts` take up, which
   * are never fewer than their characters. For limits and for adding at the end, without reading the rows.
   */
  extentOf<R extends Row & { node_id: string }>(
    table: TableDef<R>,
    node: NodeId,
    of: { readonly last: keyof R & string; readonly texts: readonly (keyof R & string)[] },
    where?: Partial<R>,
  ): { readonly last: Cell; readonly bytes: number }
  /**
   * Only these columns of a visible node's rows, for when the rest would be thrown away: in key order, or
   * those of one page of them in the order of `page.by`.
   */
  listOnly<R extends Row & { node_id: string }, K extends keyof R & string>(
    table: TableDef<R>,
    node: NodeId,
    columns: readonly K[],
    where?: Partial<R>,
    page?: { readonly by: keyof R & string; readonly limit: number; readonly offset: number },
  ): Stamped<Pick<R, K>>[]
  /** The rows of a visible node written after version `rev`: what someone who read at `rev` has not seen. */
  listSince<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, rev: number): Stamped<R>[]
}

/**
 * Which files of the library a view link shows. gate/ knows neither the library nor what in a page names
 * a file, so the file library works it out (kinds/files/library.ts) from the pages the link shows.
 */
export type FilesShown = (
  read: {
    list<R extends Row>(table: TableDef<R>): R[]
    /** The rows on the pages shown that mention `word` in `column`. Not those in a part of a page that is in the trash. */
    mentioning(table: Pick<AnyTable, 'name' | 'nodeOf' | 'partOf'>, column: string, word: string): Row[]
  },
  whole: boolean,
) => LinkedLibrary

const noFiles: LinkedLibrary = { whole: false, versionsOf: () => undefined }

/**
 * What each link shows of the library, while nothing in the project changes. Working it out reads every row
 * that names a file, and each picture on a page is a request of its own.
 */
const librariesNow = new WeakMap<Db, { readonly clock: Rev; readonly of: Map<string, LinkedLibrary> }>()

/** What a handle reads from: the project's tree, and what its reader sees of it. */
export type Tree = SeenTree & { readonly stored: StoredTree }

export type ViewHandle = {
  readonly view: ReadView
  tree(): Tree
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
 * `known` gives what another handle of the same reader has read, while that still holds; null: read it.
 */
export function createView(
  db: Db,
  visibility: Visibility,
  opts: {
    readonly alsoHidden?: ReadonlySet<string>
    readonly filesShown?: FilesShown
    readonly known?: () => Tree | null
  } = {},
): ViewHandle {
  const { alsoHidden, filesShown, known } = opts
  let tree: Tree | null = null
  let folder: AppFolder | null = null
  const { app, link } = visibility
  /** A row's document is not shown through a link, to a member's view link or to a visitor of an app. */
  const noRowDocs = link !== null || app?.visitor === true

  /** An app reaches a node it declared even when it did not declare the ones above it, and the documents of its rows. */
  const declared = (id: string, docs: ReadonlyMap<string, RowDoc>) => {
    if (app === null) return true
    const doc = docs.get(id)
    if (!doc) return app.nodes.has(id)
    return !app.visitor && app.nodes.has(doc.databaseId)
  }

  const hidden = (r: NodeRow) => (visibility.hideAgentHidden && r.agent_hidden === 1) || alsoHidden?.has(r.id) === true

  /**
   * Everyone who reads as themselves sees one of two trees, so those are kept. An app, a link and a restore
   * point have a tree of their own, worked out each time.
   */
  const shared = app === null && link === null && !alsoHidden ? String(visibility.hideAgentHidden) : null

  const see = ({ kids, docs }: StoredTree): SeenTree => {
    const visible = new Map<string, NodeRow>()
    const order: NodeRow[] = []
    const walk = (parent: string | null, within: boolean) => {
      for (const r of kids.get(parent) ?? []) {
        if (r.deleted_at !== null || hidden(r)) continue
        const doc = docs.get(r.id)
        if (doc && (doc.tableId === null || noRowDocs)) continue
        const top = !within && r.id === link?.root
        if ((within || top) && declared(r.id, docs)) {
          // Where the page a link shows sits is not part of what it shows.
          const row = top ? { ...r, parent_id: null } : r
          visible.set(r.id, row)
          order.push(row)
        }
        walk(r.id, within || top)
      }
    }
    walk(null, link === null || link.root === null)
    return { visible, order }
  }

  const load = (): Tree => {
    tree ??= known?.() ?? null
    if (tree) return tree
    const { stored, seen } = treeOf(db)
    const now = (shared !== null && seen?.get(shared)) || see(stored)
    if (shared !== null) seen?.set(shared, now)
    tree = { ...now, stored }
    return tree
  }

  /** Whether a node and everything above it is out of the trash, whoever may see it. */
  const standing = (id: string) => {
    const { all } = load().stored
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

  /** Before `linked` has had its say: for a link's own working out, which must not go round in circles. */
  const rowVisible = <R extends Row>(table: TableDef<R>, row: R) => {
    const node = table.node(row)
    if (node !== null) return load().visible.has(node)
    if (view.wholeProject()) return true
    const at = table.folder?.(row, view) ?? null
    return at !== null && view.appFolder()?.holds(at) === true
  }

  const reachable = (id: string) => {
    const { all, docs } = load().stored
    if (!declared(id, docs) || (noRowDocs && docs.has(id))) return false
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

  const getRow = <R extends Row>(table: TableDef<R>, key: KeyOf<R>) => {
    const cond = table.key.map((k) => `${k} = ?`).join(' AND ')
    const row = db.get<Stamped<R>>(`SELECT * FROM ${table.name} WHERE ${cond}`, keyValues(table, key))
    return row && rowVisible(table, row) ? row : null
  }
  const listRows = <R extends Row>(table: TableDef<R>, filter: Partial<R>) => {
    const w = whereOf(table, filter)
    const rows = db.all<Stamped<R>>(`SELECT * FROM ${table.name}${w.sql} ORDER BY ${table.key.join(', ')}`, w.params)
    return rows.filter((r) => rowVisible(table, r))
  }

  let library: LinkedLibrary | null = null
  const linkedLibrary = (shows: LinkScope): LinkedLibrary => {
    if (library || !filesShown) return library ?? noFiles
    const clock = view.basis()
    const last = librariesNow.get(db)
    const now = last?.clock === clock ? last : { clock, of: new Map<string, LinkedLibrary>() }
    librariesNow.set(db, now)
    const scope = JSON.stringify([shows.root, shows.library])
    library = now.of.get(scope) ?? libraryOf(filesShown, shows)
    now.of.set(scope, library)
    return library
  }
  const libraryOf = (filesShown: FilesShown, shows: LinkScope): LinkedLibrary =>
    filesShown(
      {
        list: (table) => listRows(table, {}),
        mentioning: (table, column, word) =>
          db
            .all<Row>(`SELECT * FROM ${table.name} WHERE instr(${column}, ?) > 0`, [word])
            .filter((r) => load().visible.has(table.nodeOf(r) ?? '') && table.partOf?.(r, reach) !== null),
      },
      shows.library,
    )
  /** Not `view`: a row's own ids are looked up among rows that have not been through here themselves. */
  const reach: Reach = {
    get: getRow,
    list: listRows,
    findNode: (id) => view.findNode(id),
    wholeProject: () => view.wholeProject(),
    appFolder: () => view.appFolder(),
  }
  /**
   * The row as someone with a view link has it. Everyone else is given rows as they are stored, ids of what
   * they may not see included, and actions leave those out where they answer; here nothing is left to them.
   */
  const linked = <R extends Row>(table: TableDef<R>, row: Stamped<R>): Stamped<R> | null => {
    if (link === null) return row
    const known = typeof table.shown === 'function' ? table.shown(row, reach) : row
    if (!table.throughLink) return table.node(row) === null ? null : { ...known, _rev: row._rev }
    const shown = table.throughLink(known, linkedLibrary(link))
    return shown && { ...shown, _rev: row._rev }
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
      const row = t.stored.all.get(id)
      if (!row || row.deleted_at === null) return fail.notFound()
      if (hidden(row)) return fail.notFound()
      // A row's document in the trash whose row is gone cannot come back by itself.
      const doc = t.stored.docs.get(id)
      if (doc && (doc.tableId === null || noRowDocs)) return fail.notFound()
      if (row.parent_id !== null && !t.visible.has(row.parent_id)) return fail.notFound()
      return row
    },
    storedNode(id) {
      return reachable(id) ? (load().stored.all.get(id) ?? null) : null
    },
    rowDoc(id) {
      const t = load()
      return t.visible.has(id) ? (t.stored.docs.get(id) ?? null) : null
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
    treeChangedAt() {
      if (visibility.hideAgentHidden || app !== null || link !== null) return view.basis()
      // An undone creation deletes the row itself, and only its tombstone says when.
      const r = db.get<{ rev: number }>(
        `SELECT max(
           (SELECT floor FROM _aina_meta WHERE id = 1),
           (SELECT coalesce(max(_rev), 0) FROM ${nodesTable.name}),
           (SELECT coalesce(max(rev), 0) FROM _aina_tombstones WHERE tbl = ?),
           (SELECT coalesce(max(rev), 0) FROM _aina_node_revs WHERE node_id = ?)
         ) AS rev`,
        [nodesTable.name, rowDocsMoved],
      )
      return asRev(r?.rev ?? 0)
    },
    get<R extends Row>(table: TableDef<R>, key: KeyOf<R>) {
      const row = getRow(table, key)
      return row && linked(table, row)
    },
    list<R extends Row>(table: TableDef<R>, filter: Partial<R> = {}) {
      const rows = listRows(table, filter)
      return link === null ? rows : rows.flatMap((r) => linked(table, r) ?? [])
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
    extentOf<R extends Row & { node_id: string }>(
      table: TableDef<R>,
      node: NodeId,
      { last, texts }: { readonly last: keyof R & string; readonly texts: readonly (keyof R & string)[] },
      where: Partial<R> = {},
    ) {
      view.node(node)
      const w = whereOf(table, { ...where, node_id: node })
      // Not octet_length(): the SQLite that comes with macOS may be too old for it.
      const bytes = texts.map((c) => `length(CAST(${declaredColumn(table, c)} AS BLOB))`).join(' + ')
      const r = db.get<{ last: Cell; bytes: number }>(
        `SELECT max(${declaredColumn(table, last)}) AS last, coalesce(sum(${bytes}), 0) AS bytes FROM ${table.name}${w.sql}`,
        w.params,
      )
      return r ?? { last: null, bytes: 0 }
    },
    listOnly<R extends Row & { node_id: string }, K extends keyof R & string>(
      table: TableDef<R>,
      node: NodeId,
      columns: readonly K[],
      where: Partial<R> = {},
      page?: { readonly by: keyof R & string; readonly limit: number; readonly offset: number },
    ) {
      view.node(node)
      const filter = { ...where, node_id: node }
      if (link !== null) {
        // What a link shows of a row is worked out from all of it.
        const rows = view.list(table, filter)
        if (!page) return rows
        const { by, limit, offset } = page
        const at = (r: R) => String(r[by])
        return rows.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0)).slice(offset, offset + limit)
      }
      const w = whereOf(table, filter)
      const order = [...(page ? [declaredColumn(table, page.by)] : []), ...table.key].join(', ')
      return db.all<Stamped<Pick<R, K>>>(
        `SELECT ${[...columns.map((c) => declaredColumn(table, c)), '_rev'].join(', ')} FROM ${table.name}${w.sql}
         ORDER BY ${order}${page ? ' LIMIT ? OFFSET ?' : ''}`,
        page ? [...w.params, page.limit, page.offset] : w.params,
      )
    },
    listSince<R extends Row & { node_id: string }>(table: TableDef<R>, node: NodeId, rev: number) {
      view.node(node)
      const rows = db.all<Stamped<R>>(`SELECT * FROM ${table.name} WHERE node_id = ? AND _rev > ?`, [node, rev])
      return link === null ? rows : rows.flatMap((r) => linked(table, r) ?? [])
    },
  }
  return {
    view,
    tree: load,
    invalidate() {
      tree = null
      folder = null
      library = null
    },
    reachable,
    unreachable() {
      const { all, kids, docs } = load().stored
      const reached = new Set<string>()
      const walk = (parent: string | null) => {
        for (const r of kids.get(parent) ?? []) {
          if (hidden(r)) continue
          if (declared(r.id, docs)) reached.add(r.id)
          walk(r.id)
        }
      }
      walk(null)
      return new Set([...all.keys()].filter((id) => !reached.has(id)))
    },
  }
}

function declaredColumn<R extends Row>(table: TableDef<R>, column: string): string {
  if (!(table.columns as readonly string[]).includes(column)) throw new Error(`${table.name}: no column "${column}"`)
  return column
}

/** `WHERE col = ? AND …` for a filter on declared columns; undefined values are skipped. */
export function whereOf<R extends Row>(table: TableDef<R>, filter: Partial<R>): { sql: string; params: Param[] } {
  const clauses: string[] = []
  const params: Param[] = []
  for (const [col, value] of Object.entries(filter) as [string, Cell | undefined][]) {
    if (value === undefined) continue
    declaredColumn(table, col)
    if (value === null) clauses.push(`${col} IS NULL`)
    else {
      clauses.push(`${col} = ?`)
      params.push(value)
    }
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params }
}
