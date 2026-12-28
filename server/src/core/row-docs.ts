import type { Row } from './table'

/**
 * A row of a database can have a document of its own (docs/decisions/81-row-docs.md): an ordinary doc
 * node under the database, and a row of `_aina_row_docs` that says whose it is. The names are here for
 * gate/, which decides whether such a document is there and may not import kinds/.
 */
export const rowDocTables = { docs: '_aina_row_docs', rows: '_aina_db_rows', tables: '_aina_db_tables' } as const

/** The entry of `_aina_node_revs` for the last write that made such documents come or go without writing a node. */
export const rowDocsMoved = '_aina_tree'

/**
 * Whether a write to a row of the tables a row's document depends on can make one come or go: its row does,
 * or moves to another table, or the table goes to the trash or comes back.
 */
export function mayMoveRowDocs(table: string, before: Row | null, after: Row | null): boolean {
  if (table === rowDocTables.rows) return before?.table_id !== after?.table_id
  return (
    table === rowDocTables.tables && (before?.deleted_at !== after?.deleted_at || before?.node_id !== after?.node_id)
  )
}

export const maxRowDocs = 5000
