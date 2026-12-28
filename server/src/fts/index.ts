import type { NodeId } from '../core/ids'
import type { Db } from '../store/sqlite'
import { indexText, matchQuery } from './bigram'

export type IndexedRow = {
  readonly table: string
  readonly key: string
  readonly node: NodeId | null
  /** What to index, or null when the row is gone or has no text. */
  readonly text: string | null
}

/**
 * Called by the committer inside the write transaction, so the index never drifts from the content.
 * `_aina_fts` holds words only, and `_aina_fts_rows` says which row each of its entries is for. All entries
 * go before any is added: FTS5 gathers a run of changes in memory, and a removal among additions ends the
 * run. So would RETURNING, which is why the number of a new entry is asked for by the next statement.
 */
export function reindexRows(db: Db, rows: readonly IndexedRow[]): void {
  for (const r of rows) {
    const key = [r.table, r.key]
    db.run('DELETE FROM _aina_fts WHERE rowid = (SELECT id FROM _aina_fts_rows WHERE tbl = ? AND row_key = ?)', key)
    db.run('DELETE FROM _aina_fts_rows WHERE tbl = ? AND row_key = ?', key)
  }
  for (const r of rows) {
    const body = r.text === null ? '' : indexText(r.text)
    if (!body) continue
    db.run('INSERT INTO _aina_fts_rows (tbl, row_key, node_id) VALUES (?, ?, ?)', [r.table, r.key, r.node])
    db.run('INSERT INTO _aina_fts (rowid, body) VALUES (last_insert_rowid(), ?)', [body])
  }
}

export type FtsHit = {
  readonly table: string
  readonly key: string
  readonly node: NodeId | null
}

/**
 * Every indexed row matching the query, unranked and uncounted: the caller filters by visibility
 * before it limits or orders anything.
 */
export function queryIndex(db: Db, query: string): FtsHit[] {
  const match = matchQuery(query)
  if (match === null) return []
  return db
    .all<{ tbl: string; row_key: string; node_id: NodeId | null }>(
      `SELECT r.tbl, r.row_key, r.node_id FROM _aina_fts JOIN _aina_fts_rows AS r ON r.id = _aina_fts.rowid
       WHERE _aina_fts MATCH ? ORDER BY _aina_fts.rowid`,
      [match],
    )
    .map((r) => ({ table: r.tbl, key: r.row_key, node: r.node_id }))
}
