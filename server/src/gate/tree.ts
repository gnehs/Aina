import type { NodeId } from '../core/ids'
import { type NodeRow, nodesTable } from '../core/nodes'
import { rowDocTables } from '../core/row-docs'
import type { Db } from '../store/sqlite'

/** `tableId` null: the row is gone, or its table is in the trash, and the document is not there. */
export type RowDoc = { readonly databaseId: NodeId; readonly rowId: string; readonly tableId: string | null }

/** Every node of a project as it is stored, before anyone's visibility. Shared by its readers, so nothing in it changes. */
export type StoredTree = {
  readonly all: ReadonlyMap<string, NodeRow>
  /** By parent, siblings by position. */
  readonly kids: ReadonlyMap<string | null, readonly NodeRow[]>
  /** The nodes that are the document of a row, whether or not they are there. */
  readonly docs: ReadonlyMap<string, RowDoc>
}

/** What one kind of reader sees of it, parents before children. */
export type SeenTree = { readonly visible: ReadonlyMap<string, NodeRow>; readonly order: readonly NodeRow[] }

/** By parent, in the order given. */
export function byParent<R extends { readonly parent_id: string | null }>(rows: Iterable<R>): Map<string | null, R[]> {
  const kids = new Map<string | null, R[]>()
  for (const r of rows) {
    const siblings = kids.get(r.parent_id)
    if (siblings) siblings.push(r)
    else kids.set(r.parent_id, [r])
  }
  return kids
}

/**
 * Only the documents rows have are looked up, in one query. Where a node is not under the database any
 * more, it is an ordinary document (one that was replaced, say).
 */
function rowDocsIn(db: Db, all: ReadonlyMap<string, NodeRow>): Map<string, RowDoc> {
  const rows = db.all<{ doc_id: string; node_id: string; row_id: string; table_id: string | null }>(
    `SELECT d.doc_id, d.node_id, d.row_id, t.table_id FROM ${rowDocTables.docs} d
     LEFT JOIN ${rowDocTables.rows} r ON r.node_id = d.node_id AND r.row_id = d.row_id
     LEFT JOIN ${rowDocTables.tables} t ON t.table_id = r.table_id AND t.node_id = d.node_id AND t.deleted_at IS NULL`,
  )
  const out = new Map<string, RowDoc>()
  for (const r of rows) {
    if (all.get(r.doc_id)?.parent_id !== r.node_id) continue
    out.set(r.doc_id, Object.freeze({ databaseId: r.node_id as NodeId, rowId: r.row_id, tableId: r.table_id }))
  }
  return out
}

/** The tree as this connection reads it now, writes of the transaction under way included. */
export function readTree(db: Db): StoredTree {
  const rows = db.all<NodeRow>(`SELECT * FROM ${nodesTable.name} ORDER BY parent_id, pos, id`)
  for (const r of rows) Object.freeze(r)
  const all = new Map(rows.map((r) => [r.id, r]))
  return { all, kids: byParent(rows), docs: rowDocsIn(db, all) }
}

/**
 * When something was read. The clock moves with every write of any connection; `writes` with every row
 * this one writes, in or out of a transaction that is then rolled back, whether or not the clock moves.
 */
type Moment = { readonly clock: number; readonly writes: number }
const momentOf = (db: Db): Moment | null =>
  db.get<Moment>('SELECT clock, total_changes() AS writes FROM _aina_meta WHERE id = 1')

type Kept = { at: Moment; readonly stored: StoredTree; readonly seen: Map<string, SeenTree> }

/**
 * The tree of each open project as it was last read, while nothing in it changes: most requests ask for
 * one node of it. Holds committed state only. It goes with its connection, which a rewind replaces.
 */
const treesNow = new WeakMap<Db, Kept>()

/** The tree, and where `seen` keeps what whole kinds of readers see of it: null inside a transaction. */
export function treeOf(db: Db): { readonly stored: StoredTree; readonly seen: Map<string, SeenTree> | null } {
  if (db.inTransaction) return { stored: readTree(db), seen: null }
  // Before the tree, so that a write in between by another connection makes this too old and not too new.
  const at = momentOf(db)
  const last = treesNow.get(db)
  if (last && at && last.at.clock === at.clock && last.at.writes === at.writes) return last
  const stored = readTree(db)
  const kept: Kept | null = at && { at, stored, seen: new Map() }
  if (!kept) return { stored, seen: null }
  treesNow.set(db, kept)
  return kept
}

/**
 * Says that `stored`, read just before a transaction, is still the tree after it, which left the clock at
 * `clock`: it was rolled back, or wrote nothing that decides which nodes there are.
 */
export function treeStands(db: Db, stored: StoredTree, clock: number): void {
  const last = treesNow.get(db)
  if (last?.stored !== stored || db.inTransaction) return
  const at = momentOf(db)
  if (at?.clock === clock) last.at = at
}
