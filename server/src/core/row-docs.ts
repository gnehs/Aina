/**
 * A row of a database can have a document of its own (docs/decisions/81-row-docs.md): an ordinary doc
 * node under the database, and a row of `_aina_row_docs` that says whose it is. The names are here for
 * gate/, which decides whether such a document is there and may not import kinds/.
 */
export const rowDocTables = { docs: '_aina_row_docs', rows: '_aina_db_rows', tables: '_aina_db_tables' } as const

/** The entry of `_aina_node_revs` for the last write that made such documents come or go without writing a node. */
export const rowDocsMoved = '_aina_tree'

export const maxRowDocs = 5000
