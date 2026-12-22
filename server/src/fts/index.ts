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
 * An FTS table cannot be looked up by row key, only read through, so one write's rows are taken out in
 * one pass per table: once per row would make a large write cost its size times the whole index.
 */
export function reindexRows(db: Db, rows: readonly IndexedRow[]): void {
  for (const [table, list] of Map.groupBy(rows, (r) => r.table)) {
    db.run('DELETE FROM _aina_fts WHERE tbl = ? AND row_key IN (SELECT value FROM json_each(?))', [
      table,
      JSON.stringify(list.map((r) => r.key)),
    ])
    for (const r of list) {
      const body = r.text === null ? '' : indexText(r.text)
      if (!body) continue
      db.run('INSERT INTO _aina_fts (body, tbl, row_key, node_id) VALUES (?, ?, ?, ?)', [body, table, r.key, r.node])
    }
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
      'SELECT tbl, row_key, node_id FROM _aina_fts WHERE _aina_fts MATCH ?',
      [match],
    )
    .map((r) => ({ table: r.tbl, key: r.row_key, node: r.node_id }))
}
