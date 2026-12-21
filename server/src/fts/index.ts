import type { NodeId } from '../core/ids'
import type { Db } from '../store/sqlite'
import { indexText, matchQuery } from './bigram'

/** Called by the committer inside the write transaction, so the index never drifts from the content. */
export function reindexRow(db: Db, table: string, key: string, node: NodeId | null, textOrNull: string | null): void {
  db.run('DELETE FROM _aina_fts WHERE tbl = ? AND row_key = ?', [table, key])
  const body = textOrNull === null ? '' : indexText(textOrNull)
  if (body) db.run('INSERT INTO _aina_fts (body, tbl, row_key, node_id) VALUES (?, ?, ?, ?)', [body, table, key, node])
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
