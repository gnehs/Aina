/** A database node as columns, rows and its view, and the ones it starts with. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { text } from '../../core/text'
import { newRowId } from './ids'
import { type Cells, type Column, emptyConfig, type TableRow } from './model'
import { byPos, keysBetween } from './positions'
import {
  cellsOf,
  configJson,
  type DataRow,
  dbColumnsTable,
  dbRowsTable,
  dbViewsTable,
  toColumn,
  type ViewRow,
} from './tables'

export function databaseNode(view: ReadView, nodeId: NodeId): NodeRow {
  const node = view.node(nodeId)
  if (node.kind !== 'database') fail.invalid([{ path: 'nodeId', message: text.database.issues.notADatabase }])
  return node
}

export type StoredColumn = Column & { readonly pos: string }

export const loadColumns = (view: ReadView, nodeId: NodeId): StoredColumn[] =>
  view
    .list(dbColumnsTable, { node_id: nodeId })
    .map((r) => ({ ...toColumn(r), pos: r.pos }))
    .sort(byPos)

/** The plain table every database starts with, and is shown as when undoing has left it no view at all. */
const firstView = (nodeId: NodeId) => ({
  node_id: nodeId,
  view_id: 'view_table',
  name: text.database.defaults.view,
  type: 'table' as const,
  config: JSON.stringify(emptyConfig),
  pos: 'a1',
})
type StoredView = ReturnType<typeof firstView> | ViewRow

/** Its views in order; never none. */
export function loadViews(view: ReadView, nodeId: NodeId): readonly StoredView[] {
  const views = view
    .list(dbViewsTable, { node_id: nodeId })
    .sort((a, b) => byPos({ id: a.view_id, pos: a.pos }, { id: b.view_id, pos: b.pos }))
  return views.length ? views : [firstView(nodeId)]
}

/** One view, or the first when none is named. */
export function loadView(view: ReadView, nodeId: NodeId, viewId?: string): StoredView {
  const views = loadViews(view, nodeId)
  const found = viewId === undefined ? views[0] : views.find((v) => v.view_id === viewId)
  return found ?? fail.invalid([{ path: 'viewId', message: text.database.issues.noView }])
}

export type LoadedRow = TableRow & { readonly rev: number }

export function loadRows(view: ReadView, nodeId: NodeId): LoadedRow[] {
  return view
    .list(dbRowsTable, { node_id: nodeId })
    .map((r) => ({ id: r.row_id, pos: r.pos, cells: cellsOf(r), rev: r._rev }))
    .sort(byPos)
}

/**
 * What a new database starts with. A node made before databases worked got the same from migration
 * 0002_first_columns.sql, so every database has at least one column and one view.
 */
export function initDatabase(tx: WriteTx, nodeId: NodeId): void {
  const names = text.database.defaults
  startDatabase(tx, nodeId, [
    { id: 'col_name', name: names.name, type: 'text', options: [] },
    { id: 'col_date', name: names.date, type: 'date', options: [] },
    { id: 'col_type', name: names.category, type: 'select', options: [] },
  ])
}

/** A new database with these columns, its first view, and any rows it is made with. */
export function startDatabase(
  tx: WriteTx,
  nodeId: NodeId,
  columns: readonly Column[],
  rows: readonly Cells[] = [],
): void {
  const places = keysBetween(null, null, columns.length)
  for (const [i, c] of columns.entries()) putColumn(tx, nodeId, { ...c, pos: places[i] ?? '' })
  tx.put(dbViewsTable, firstView(nodeId))
  const pos = keysBetween(null, null, rows.length)
  for (const [i, cells] of rows.entries()) putRow(tx, nodeId, { id: newRowId(), pos: pos[i] ?? '', cells })
}

export const putRow = (tx: WriteTx, nodeId: NodeId, row: TableRow): void =>
  tx.put(dbRowsTable, {
    node_id: nodeId,
    row_id: row.id,
    pos: row.pos,
    cells: JSON.stringify(row.cells),
  } satisfies DataRow)

export const putColumn = (tx: WriteTx, nodeId: NodeId, c: StoredColumn): void =>
  tx.put(dbColumnsTable, {
    node_id: nodeId,
    column_id: c.id,
    name: c.name,
    type: c.type,
    config: configJson(c),
    pos: c.pos,
  })
