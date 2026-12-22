/** A database node as columns, rows and its view, and the ones it starts with. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import type { NodeRow } from '../../core/nodes'
import { text } from '../../core/text'
import { type Column, emptyConfig, type TableRow } from './model'
import { byPos } from './positions'
import {
  type ColumnRow,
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

/**
 * What a database starts with. The ids are fixed, so a node made before databases worked, which has
 * no columns stored, reads as if it had these and the first write to it stores them (`ensureInit`).
 * A table that has been started always keeps at least one column, so "none" only ever means that.
 */
const startingColumns = (nodeId: NodeId): ColumnRow[] => {
  const names = text.database.defaults
  return [
    { node_id: nodeId, column_id: 'col_name', name: names.name, type: 'text', config: configJson([]), pos: 'a1' },
    { node_id: nodeId, column_id: 'col_date', name: names.date, type: 'date', config: configJson([]), pos: 'a2' },
    { node_id: nodeId, column_id: 'col_type', name: names.category, type: 'select', config: configJson([]), pos: 'a3' },
  ]
}
const startingView = (nodeId: NodeId): ViewRow => ({
  node_id: nodeId,
  view_id: 'view_table',
  name: text.database.defaults.view,
  type: 'table',
  config: JSON.stringify(emptyConfig),
  pos: 'a1',
})

const storedColumns = (view: ReadView, nodeId: NodeId): ColumnRow[] => view.list(dbColumnsTable, { node_id: nodeId })
const storedViews = (view: ReadView, nodeId: NodeId): ViewRow[] => view.list(dbViewsTable, { node_id: nodeId })

export type StoredColumn = Column & { readonly pos: string }

export function loadColumns(view: ReadView, nodeId: NodeId): StoredColumn[] {
  const rows = storedColumns(view, nodeId)
  return (rows.length ? rows : startingColumns(nodeId)).map((r) => ({ ...toColumn(r), pos: r.pos })).sort(byPos)
}

/** The one view, for now: the first by position. */
export function loadView(view: ReadView, nodeId: NodeId): ViewRow {
  const [first] = storedViews(view, nodeId).sort((a, b) =>
    byPos({ id: a.view_id, pos: a.pos }, { id: b.view_id, pos: b.pos }),
  )
  return first ?? startingView(nodeId)
}

export type LoadedRow = TableRow & { readonly rev: number }

export function loadRows(view: ReadView, nodeId: NodeId): LoadedRow[] {
  return view
    .list(dbRowsTable, { node_id: nodeId })
    .map((r) => ({ id: r.row_id, pos: r.pos, cells: cellsOf(r), rev: r._rev }))
    .sort(byPos)
}

/** Every write calls this first; for a node that is already started it does nothing. */
export function ensureInit(tx: WriteTx, nodeId: NodeId): void {
  if (storedColumns(tx, nodeId).length === 0) for (const c of startingColumns(nodeId)) tx.put(dbColumnsTable, c)
  if (storedViews(tx, nodeId).length === 0) tx.put(dbViewsTable, startingView(nodeId))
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
