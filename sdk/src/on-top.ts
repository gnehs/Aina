/** What a page shows of its own writes before the server has said anything: only what is certain to read back the same. */
import type { ActionContract } from '../../server/src/registry'
import type { Place } from './data'
import type { CellValue, ColumnInfo, NodeId, QueryOptions, RowWrite } from './types'

export type Rows = ActionContract['database.query']['output']
export type Asked = { readonly at: Place; readonly options: QueryOptions }
/** Rows to write to one table. All of them have an id. */
export type Part = { table?: string | undefined; rows: (RowWrite & { rowId: string })[]; deletes: string[] }

/** The table a database starts with has the database's own id (server/src/kinds/database/ids.ts). */
const firstTable = (nodeId: NodeId) => `tbl_${nodeId.slice('nd_'.length)}`
export function isTable(said: Rows, nodeId: NodeId, table: string | undefined): boolean {
  const named = table ?? firstTable(nodeId)
  return said.nodeId === nodeId && (said.tableId === named || said.table === named)
}

const isEmpty = (raw: CellValue | null) =>
  raw === null || (typeof raw === 'string' && raw.trim() === '') || (Array.isArray(raw) && raw.length === 0)

/** The value as it will be read, null for none, or undefined where only the server knows. */
export function readBack(column: ColumnInfo, raw: CellValue | null): CellValue | null | undefined {
  if (column.readOnly || column.type === 'relation' || column.type === 'file') return undefined
  if (raw === null || isEmpty(raw)) return null
  const has = (name: unknown) => column.options?.some((o) => o === name) === true
  switch (column.type) {
    case 'text':
      return typeof raw === 'string' ? raw : undefined
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    case 'bool':
      return typeof raw === 'boolean' ? raw || null : undefined
    case 'date':
      return typeof raw === 'string' && /^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(raw) ? raw : undefined
    case 'url':
      return typeof raw === 'string' && /^https?:\/\/\S+$/i.test(raw) ? raw : undefined
    case 'select':
      return has(raw) ? raw : undefined
    case 'multi':
      return Array.isArray(raw) && raw.every(has) ? [...new Set(raw)] : undefined
  }
}

/** Whether every value means what it says, and nothing by the name of a row or a file. */
export const isPlain = (columns: readonly ColumnInfo[], { rows }: Part): boolean =>
  rows.every(({ cells }) =>
    Object.entries(cells ?? {}).every(([name, raw]) => {
      const column = columns.find((c) => c.name === name)
      return column !== undefined && readBack(column, raw) !== undefined
    }),
  )

/** The answer with the rows written on top. Doing it to one that has them already changes none of its rows. */
export function withPart(said: Rows, options: QueryOptions, { rows: writes, deletes }: Part): Rows {
  type Row = Rows['rows'][number]
  const columns = new Map(said.columns.map((c) => [c.name, c]))
  const order = options.columns ?? [...columns.keys()]
  const cellsWith = (cells: Row['cells'], change: RowWrite['cells']): Row['cells'] => {
    const next = { ...cells }
    for (const [name, raw] of Object.entries(change ?? {})) {
      const column = columns.get(name)
      const value = column && order.includes(name) ? readBack(column, raw) : undefined
      if (value === null) delete next[name]
      else if (value !== undefined) next[name] = value
    }
    // In the order the server gives them, or it would look like another answer.
    const names = [...new Set([...order, ...Object.keys(next)])]
    return Object.fromEntries(names.flatMap((n) => (next[n] === undefined ? [] : [[n, next[n]]])))
  }

  const everything = !options.filter?.length && !options.rowIds
  const inOrder = everything && !options.sort?.length
  const { offset = 0, limit = 100 } = options
  const rows = [...said.rows]
  let { total } = said
  for (const { rowId, create, cells } of writes) {
    const i = rows.findIndex((r) => r.rowId === rowId)
    const row = rows[i]
    if (row) rows[i] = { ...row, cells: cellsWith(row.cells, cells) }
    else if (create && everything) {
      const last = offset + rows.length === total
      total++
      if (inOrder && last && rows.length < limit) rows.push({ rowId, cells: cellsWith({}, cells) })
    }
  }
  for (const rowId of deletes) {
    const i = rows.findIndex((r) => r.rowId === rowId)
    // Not among all the rows there are: it is gone already.
    if (i === -1 && (!everything || (offset === 0 && rows.length === total))) continue
    if (i !== -1) rows.splice(i, 1)
    total--
  }
  return { ...said, rows, total }
}
