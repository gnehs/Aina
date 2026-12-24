/** Making, renaming, moving, copying and deleting the tables of a database. */
import type { WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { type Saying, say } from '../../core/saying'
import { z } from '../../core/schema'
import { text } from '../../core/text'
import { writeAll } from './describe'
import { newColumnId, newViewId } from './ids'
import {
  type DbTable,
  defaultColumns,
  freeTableName,
  loadColumns,
  loadTables,
  loadViews,
  newTable,
  putColumn,
  putColumns,
  putFirstView,
  putTable,
  tableIn,
  tableNameTaken,
  tablePlace,
} from './load'
import { type Column, fitConfig, limits, slots, type ViewConfig } from './model'
import { columnFrom, NewColumnSchema } from './structure'
import { dbViewsTable, viewConfigOf } from './tables'

const TableName = z.string().trim().min(1).max(limits.name)
/** Null: first. Left out: last. */
const After = TableName.nullable().optional()

export const TableOpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('add'),
    name: TableName,
    /** Left out: the ones a new database starts with. */
    columns: z.array(NewColumnSchema).min(1).max(limits.columns).optional(),
    after: After,
  }),
  z.strictObject({ op: z.literal('rename'), table: TableName, name: TableName }),
  z.strictObject({ op: z.literal('move'), table: TableName, after: TableName.nullable() }),
  /** Its columns and views, without its rows. */
  z.strictObject({ op: z.literal('duplicate'), table: TableName, name: TableName.optional() }),
  z.strictObject({ op: z.literal('delete'), table: TableName }),
])
type TableOp = z.infer<typeof TableOpSchema>

export function changeTables(tx: WriteTx, nodeId: NodeId, ops: readonly TableOp[]) {
  const t = text.database
  const said: Saying[] = []
  // Every table is there before any column is, so two tables made together can point at each other.
  const toFill: (() => void)[] = []
  const changed = ops.map((op, n) => {
    const path = `ops.${n}`
    if (op.op === 'add') {
      const table = newTable(tx, nodeId, op.name, { after: op.after, path })
      putTable(tx, table)
      putFirstView(tx, table)
      toFill.push(() => putColumns(tx, table, columnsFor(tx, table, op.columns, `${path}.columns`)))
      said.push(say('database', 'addTable', op.name))
      return table.id
    }
    const table = tableIn(tx, nodeId, op.table, `${path}.table`)
    switch (op.op) {
      case 'rename':
        if (op.name === table.name) break
        if (tableNameTaken(loadTables(tx, nodeId), op.name, table.id)) {
          fail.invalid([{ path: `${path}.name`, message: t.issues.tableNameTaken(op.name) }])
        }
        putTable(tx, { ...table, name: op.name })
        said.push(say('database', 'renameTable', table.name, op.name))
        break
      case 'move': {
        if (op.after === table.id || op.after === table.name) break
        const rest = loadTables(tx, nodeId).filter((x) => x.id !== table.id)
        putTable(tx, { ...table, pos: tablePlace(tx, rest, op.after, `${path}.after`) })
        said.push(say('database', 'moveTable', table.name))
        break
      }
      case 'duplicate': {
        const name = op.name ?? freeTableName(loadTables(tx, nodeId), t.copyOf(table.name))
        const copy = newTable(tx, nodeId, name, { after: table.id, path })
        putTable(tx, copy)
        toFill.push(() => copyStructure(tx, table, copy))
        said.push(say('database', 'copyTable', table.name, name))
        return copy.id
      }
      case 'delete':
        putTable(tx, table, new Date().toISOString())
        said.push(say('database', 'removeTable', table.name))
        break
    }
    return table.id
  })
  for (const fill of toFill) fill()
  writeAll(tx, said, [])
  return { nodeId, changed, tables: loadTables(tx, nodeId).map(({ id, name }) => ({ tableId: id, name })) }
}

function columnsFor(
  tx: WriteTx,
  table: DbTable,
  asked: readonly z.infer<typeof NewColumnSchema>[] | undefined,
  path: string,
): Column[] {
  if (!asked) return defaultColumns(newColumnId)
  const names = new Set<string>()
  return asked.map((c, i) => {
    if (names.has(c.name)) {
      fail.invalid([{ path: `${path}.${i}.name`, message: text.database.issues.nameTaken(c.name) }])
    }
    names.add(c.name)
    return columnFrom(tx, table, c, `${path}.${i}`)
  })
}

function copyStructure(tx: WriteTx, from: DbTable, to: DbTable): void {
  const ids = new Map<string, string>()
  const columns = loadColumns(tx, from).map((c) => {
    const id = newColumnId()
    ids.set(c.id, id)
    // A table that links to itself becomes one that links to itself.
    return { ...c, id, ...(c.target === from.id ? { target: to.id } : {}) }
  })
  for (const c of columns) putColumn(tx, to, c)
  for (const v of loadViews(tx, from)) {
    const config = fitConfig(withColumns(viewConfigOf(v), ids), columns)
    tx.put(dbViewsTable, { ...v, table_id: to.id, view_id: newViewId(), config: JSON.stringify(config) })
  }
}

/** The view with other columns in the same places. A column of another table's stays as it was, for `fitConfig` to drop. */
function withColumns(config: ViewConfig, ids: ReadonlyMap<string, string>): ViewConfig {
  const to = (id: string) => ids.get(id) ?? id
  const keyed = <V>(record: { readonly [id: string]: V }) =>
    Object.fromEntries(Object.entries(record).map(([id, v]) => [to(id), v]))
  return {
    match: config.match,
    filters: config.filters.map((f) => ({ ...f, column: to(f.column) })),
    sorts: config.sorts.map((s) => ({ ...s, column: to(s.column) })),
    hidden: config.hidden.map(to),
    widths: keyed(config.widths),
    summaries: keyed(config.summaries),
    ...Object.fromEntries(slots.flatMap((slot) => (config[slot] ? [[slot, to(config[slot])]] : []))),
  }
}
