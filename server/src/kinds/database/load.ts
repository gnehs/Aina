/** A database node as columns, rows and its view, and the ones it starts with. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { text } from '../../core/text'
import { type Column, emptyConfig, type TableRow } from './model'
import { byPos } from './positions'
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

/** The one view, for now: the first by position. */
export function loadView(view: ReadView, nodeId: NodeId): ViewRow {
  const [first] = view
    .list(dbViewsTable, { node_id: nodeId })
    .sort((a, b) => byPos({ id: a.view_id, pos: a.pos }, { id: b.view_id, pos: b.pos }))
  if (!first) throw new Error('a database without a view')
  return first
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
  putColumn(tx, nodeId, { id: 'col_name', name: names.name, type: 'text', options: [], pos: 'a1' })
  putColumn(tx, nodeId, { id: 'col_date', name: names.date, type: 'date', options: [], pos: 'a2' })
  putColumn(tx, nodeId, { id: 'col_type', name: names.category, type: 'select', options: [], pos: 'a3' })
  tx.put(dbViewsTable, {
    node_id: nodeId,
    view_id: 'view_table',
    name: names.view,
    type: 'table',
    config: JSON.stringify(emptyConfig),
    pos: 'a1',
  })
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
    config: configJson(c.options),
    pos: c.pos,
  })
