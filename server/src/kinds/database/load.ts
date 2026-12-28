/** A database node as tables, and each table as columns, rows and views; and what new ones start with. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { type NodeId, newId, type TableId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { currentLanguage } from '../../core/speaking'
import { text } from '../../core/text'
import { firstTableId, newRowId, newViewId } from './ids'
import { type Cells, type Column, emptyConfig, limits, sortFor, type TableRow } from './model'
import { byPos, keysAt, keysBetween } from './positions'
import {
  cellsOf,
  configJson,
  type DataRow,
  dbColumnsTable,
  dbRowsTable,
  dbTablesTable,
  dbViewsTable,
  liveTable,
  rowDocsTable,
  type StoredTable,
  tableNameKey,
  toColumn,
  type ViewRow,
} from './tables'

sortFor(currentLanguage)

export function databaseNode(view: ReadView, nodeId: NodeId): NodeRow {
  const node = view.node(nodeId)
  if (node.kind !== 'database') fail.invalid([{ path: 'nodeId', message: text.database.issues.notADatabase }])
  return node
}

/**
 * A table that is there and that the caller may see. Everything that reads or writes columns, rows and
 * views asks for one, and the functions below are the only ways to get it, so nothing of a deleted
 * table is ever read by accident.
 */
export type DbTable = {
  readonly nodeId: NodeId
  readonly id: TableId
  readonly name: string
  readonly pos: string
}

const toTable = (r: StoredTable): DbTable => ({
  nodeId: r.node_id as NodeId,
  id: r.table_id as TableId,
  name: r.name,
  pos: r.pos,
})

/** The columns every row of the table carries. */
const at = (t: DbTable) => ({ node_id: t.nodeId, table_id: t.id })

/** The tables of a database in order. The table's rules keep at least one. */
export const loadTables = (view: ReadView, nodeId: NodeId): readonly DbTable[] =>
  view
    .list(dbTablesTable, { node_id: nodeId })
    .filter((r) => r.deleted_at === null)
    .map(toTable)
    .sort(byPos)

/** Any table of the project by its id; null when it is deleted or out of sight, which of the two is not said. */
export function findTable(view: ReadView, tableId: string): DbTable | null {
  const row = liveTable(view, tableId)
  return row && view.findNode(row.node_id as NodeId)?.kind === 'database' ? toTable(row) : null
}

/** A view of this database by its id; null where it or its table is not there. */
export function findView(view: ReadView, nodeId: NodeId, viewId: string): ViewRow | null {
  const row = view.get(dbViewsTable, { node_id: nodeId, view_id: viewId })
  return row && findTable(view, row.table_id)?.nodeId === nodeId ? row : null
}

const reliedOn = (view: ReadView, table: DbTable): DbTable => {
  view.depend(dbTablesTable, { table_id: table.id })
  return table
}

/** By id or by name, ignoring case and width. */
export function tableOrFail(view: ReadView, tables: readonly DbTable[], ref: string, path: string): DbTable {
  const byId = tables.find((t) => t.id === ref)
  if (byId) return byId
  const named = tables.find((t) => tableNameKey(t.name) === tableNameKey(ref))
  if (named) return reliedOn(view, named)
  return fail.invalid([
    { path, message: text.database.issues.noTable(ref, text.joins.list(tables.map((t) => t.name))) },
  ])
}

/**
 * The table a caller means. Without `ref` it is the only one there is, and of several it has to be said.
 * An app means the one its database started with, whatever was made, renamed or deleted since.
 */
export function tableIn(view: ReadView, nodeId: NodeId, ref?: string, path = 'table'): DbTable {
  databaseNode(view, nodeId)
  const tables = loadTables(view, nodeId)
  if (ref !== undefined) return tableOrFail(view, tables, ref, path)
  const names = text.joins.list(tables.map((t) => t.name))
  if (view.throughApp()) {
    const first = tables.find((t) => t.id === firstTableId(nodeId))
    return first ?? fail.invalid([{ path, message: text.database.issues.firstTableGone(names) }])
  }
  const [only] = tables
  if (only && tables.length === 1) return reliedOn(view, only)
  return fail.invalid([{ path, message: text.database.issues.whichTable(names) }])
}

export type StoredColumn = Column & { readonly pos: string }

export const loadColumns = (view: ReadView, table: DbTable): StoredColumn[] =>
  view
    .list(dbColumnsTable, at(table))
    .map((r) => ({ ...toColumn(r), pos: r.pos }))
    .sort(byPos)

/** The plain table view every table starts with. */
export const putFirstView = (tx: WriteTx, table: DbTable): void =>
  tx.put(dbViewsTable, {
    ...at(table),
    // Unique in the database.
    view_id: table.id === firstTableId(table.nodeId) ? 'view_table' : newViewId(),
    name: text.database.defaults.view,
    type: 'table' as const,
    config: JSON.stringify(emptyConfig),
    pos: 'a1',
  })

/** Its views in order. The table's rule keeps at least one. */
export const loadViews = (view: ReadView, table: DbTable): readonly ViewRow[] =>
  view.list(dbViewsTable, at(table)).sort((a, b) => byPos({ id: a.view_id, pos: a.pos }, { id: b.view_id, pos: b.pos }))

/** One view, or the first when none is named. */
export function loadView(view: ReadView, table: DbTable, viewId?: string): ViewRow {
  const views = loadViews(view, table)
  const found = viewId === undefined ? views[0] : views.find((v) => v.view_id === viewId)
  return found ?? fail.invalid([{ path: 'viewId', message: text.database.issues.noView }])
}

export type LoadedRow = TableRow & { readonly rev: number }

/** Every row as stored. */
export const listRows = (view: ReadView, table: DbTable) => view.list(dbRowsTable, at(table))

export const countRows = (view: ReadView, table: DbTable): number =>
  view.countOf(dbRowsTable, table.nodeId, { table_id: table.id })

/** One row of this table. An id of a row in another table of the database is none. */
export function findRow(view: ReadView, table: DbTable, rowId: string) {
  const row = view.get(dbRowsTable, { node_id: table.nodeId, row_id: rowId })
  return row?.table_id === table.id ? row : null
}

/** Rows in order, all of them or those of these ids that are there. */
export const loadRows = (view: ReadView, table: DbTable, ids?: Iterable<string>): LoadedRow[] =>
  (ids ? [...ids].flatMap((id) => findRow(view, table, id) ?? []) : listRows(view, table))
    .map((r) => ({ id: r.row_id, pos: r.pos, cells: cellsOf(r), rev: r._rev }))
    .sort(byPos)

/** The ids of one page of the rows, in their own order. */
export const pageOfRows = (view: ReadView, table: DbTable, limit: number, offset: number): string[] =>
  view
    .listOnly(dbRowsTable, table.nodeId, ['row_id'], { table_id: table.id }, { by: 'pos', limit, offset })
    .map((r) => r.row_id)

/** Which version of each row there is. */
export const rowVersions = (view: ReadView, table: DbTable) =>
  view.listOnly(dbRowsTable, table.nodeId, ['row_id'], { table_id: table.id }).map((r) => [r.row_id, r._rev] as const)

/** The last place taken, and how much the rows take up: at least as much as counting characters would say. */
export function rowsExtent(view: ReadView, table: DbTable): { last: string | null; bytes: number } {
  const of = { last: 'pos', texts: ['cells', 'pos'] } as const
  const { last, bytes } = view.extentOf(dbRowsTable, table.nodeId, of, { table_id: table.id })
  return { last: last === null ? null : String(last), bytes }
}

/** The ones every new table starts with, unless it is given its own. */
export const defaultColumns = (id: (name: string) => string): Column[] => {
  const names = text.database.defaults
  return [
    { id: id('name'), name: names.name, type: 'text', options: [] },
    { id: id('date'), name: names.date, type: 'date', options: [] },
    { id: id('type'), name: names.category, type: 'select', options: [] },
  ]
}

export type NewTable = {
  readonly name: string
  readonly columns: readonly Column[]
  readonly rows?: readonly Cells[]
}

/** What a new database starts with, so every table has at least one column and one view. */
export const initDatabase = (tx: WriteTx, nodeId: NodeId): void =>
  startDatabase(tx, nodeId, [
    { name: text.database.defaults.table(1), columns: defaultColumns((name) => `col_${name}`) },
  ])

/** A new database with these tables, the first of which goes by the database's own id. */
export function startDatabase(tx: WriteTx, nodeId: NodeId, tables: readonly NewTable[]): void {
  const places = keysBetween(null, null, tables.length)
  for (const [i, t] of tables.entries()) {
    const id = i === 0 ? firstTableId(nodeId) : newId.table()
    startTable(tx, { nodeId, id, name: t.name, pos: places[i] ?? '' }, t.columns, t.rows)
  }
}

export const putTable = (tx: WriteTx, t: DbTable, deletedAt: string | null = null): void =>
  tx.put(dbTablesTable, { table_id: t.id, node_id: t.nodeId, name: t.name, pos: t.pos, deleted_at: deletedAt })

/** A new table with these columns, its first view, and any rows it is made with. */
export function startTable(tx: WriteTx, table: DbTable, columns: readonly Column[], rows: readonly Cells[] = []): void {
  putTable(tx, table)
  putFirstView(tx, table)
  putColumns(tx, table, columns)
  const pos = keysBetween(null, null, rows.length)
  for (const [i, cells] of rows.entries()) putRow(tx, table, { id: newRowId(), pos: pos[i] ?? '', cells })
}

/** A place among a database's tables, and a name for it that is still free. Refuses one table too many. */
export function newTable(
  tx: WriteTx,
  nodeId: NodeId,
  name: string,
  { after, path }: { readonly after?: string | null | undefined; readonly path: string },
): DbTable {
  const tables = loadTables(tx, nodeId)
  const t = text.database.issues
  if (tables.length >= limits.tables) fail.invalid([{ path, message: t.tableLimit(limits.tables) }])
  if (tableNameTaken(tables, name)) fail.invalid([{ path: `${path}.name`, message: t.tableNameTaken(name) }])
  return { nodeId, id: newId.table(), name, pos: tablePlace(tx, tables, after, `${path}.after`) }
}

export const tableNameTaken = (tables: readonly DbTable[], name: string, self?: string): boolean =>
  tables.some((x) => x.id !== self && tableNameKey(x.name) === tableNameKey(name))

/** The name itself, or with the first number that makes it free. */
export function freeTableName(taken: readonly { readonly name: string }[], name: string): string {
  const keys = new Set(taken.map((t) => tableNameKey(t.name)))
  const base = [...name.trim()].slice(0, limits.name - 4).join('')
  for (let n = 1; ; n++) {
    const next = n === 1 ? base : `${base} ${n}`
    if (!keys.has(tableNameKey(next))) return next
  }
}

/** After the table named; null: first; left out: last. */
export function tablePlace(
  view: ReadView,
  rest: readonly DbTable[],
  after: string | null | undefined,
  path: string,
): string {
  const index =
    after === undefined ? rest.length : after === null ? 0 : rest.indexOf(tableOrFail(view, rest, after, path)) + 1
  return keysAt(rest, index, 1).join('')
}

export const putRow = (tx: WriteTx, table: DbTable, row: TableRow): void =>
  tx.put(dbRowsTable, {
    ...at(table),
    row_id: row.id,
    pos: row.pos,
    cells: JSON.stringify(row.cells),
  } satisfies DataRow)

export function putColumns(tx: WriteTx, table: DbTable, columns: readonly Column[]): void {
  const places = keysBetween(null, null, columns.length)
  for (const [i, c] of columns.entries()) putColumn(tx, table, { ...c, pos: places[i] ?? '' })
}

export const putColumn = (tx: WriteTx, table: DbTable, c: StoredColumn): void =>
  tx.put(dbColumnsTable, {
    ...at(table),
    column_id: c.id,
    name: c.name,
    type: c.type,
    config: configJson(c),
    pos: c.pos,
  })

/** The documents the rows of a database have, or those of these rows, as far as this caller may read them. */
export function loadRowDocs(view: ReadView, nodeId: NodeId, rowIds?: readonly string[]): ReadonlyMap<string, NodeId> {
  const mapped = rowIds
    ? rowIds.flatMap((row_id) => view.get(rowDocsTable, { node_id: nodeId, row_id }) ?? [])
    : view.list(rowDocsTable, { node_id: nodeId })
  return new Map(
    mapped.flatMap(({ row_id, doc_id }) =>
      view.rowDoc(doc_id as NodeId)?.databaseId === nodeId ? [[row_id, doc_id as NodeId] as const] : [],
    ),
  )
}
