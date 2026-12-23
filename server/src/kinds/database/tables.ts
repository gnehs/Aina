import { fileRefs } from '../../actions/file-refs'
import { idPrefix, type NodeId } from '../../core/ids'
import { nodesTable } from '../../core/nodes'
import { z } from '../../core/schema'
import { defineTable, type Reach, type RowOf, type RowRule, type RuleReader } from '../../core/table'
import { text } from '../../core/text'
import { inverseSource } from './ids'
import {
  type Cells,
  type Column,
  columnTypes,
  filterOps,
  fold,
  idsOf,
  isFileId,
  isOptionId,
  isRowId,
  limits,
  optionColors,
  searchText,
  summaryKinds,
  typeSpecs,
  type ViewConfig,
  viewTypes,
  withCells,
} from './model'

const CellValueSchema = z.union([z.string(), z.number(), z.literal(true), z.array(z.string())])
const CellsSchema = z.record(z.string(), CellValueSchema)

const OptionSchema = z.strictObject({
  id: z.string().refine(isOptionId),
  name: z.string().min(1).max(limits.name),
  color: z.enum(optionColors),
})
const ConfigSchema = z.strictObject({
  options: z.array(OptionSchema).max(limits.options).optional(),
  target: z
    .string()
    .regex(new RegExp(`^${idPrefix.table}[0-9A-Z]{1,40}$`))
    .optional(),
})
type ColumnConfig = z.infer<typeof ConfigSchema>

export const ViewConfigSchema = z.strictObject({
  filters: z
    .array(z.strictObject({ column: z.string(), op: z.enum(filterOps), value: CellValueSchema.optional() }))
    .max(50),
  match: z.enum(['all', 'any']),
  sorts: z.array(z.strictObject({ column: z.string(), desc: z.boolean() })).max(20),
  widths: z.record(z.string(), z.number().int().min(40).max(1200)),
  hidden: z.array(z.string()).max(limits.columns),
  summaries: z.record(z.string(), z.enum(summaryKinds)),
  date: z.string().optional(),
  end: z.string().optional(),
  cover: z.string().optional(),
})

function json(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return undefined
  }
}

const tableColumns = {
  table_id: z.string(),
  node_id: z.string(),
  name: z.string(),
  pos: z.string(),
  /** Soft: its columns, rows and views stay, and come back with it. */
  deleted_at: z.string().nullable(),
}
const columnColumns = {
  node_id: z.string(),
  table_id: z.string(),
  column_id: z.string(),
  name: z.string(),
  type: z.enum(columnTypes),
  config: z.string(),
  pos: z.string(),
}
const rowColumns = {
  node_id: z.string(),
  table_id: z.string(),
  row_id: z.string(),
  pos: z.string(),
  cells: z.string(),
}
const viewColumns = {
  node_id: z.string(),
  table_id: z.string(),
  view_id: z.string(),
  name: z.string(),
  type: z.enum(viewTypes),
  config: z.string(),
  pos: z.string(),
}
export type StoredTable = RowOf<typeof tableColumns>
export type ColumnRow = RowOf<typeof columnColumns>
export type DataRow = RowOf<typeof rowColumns>
export type ViewRow = RowOf<typeof viewColumns>

const configOf = (config: string): ColumnConfig | null => ConfigSchema.safeParse(json(config)).data ?? null

export const toColumn = (r: ColumnRow): Column => {
  const { options = [], target } = configOf(r.config) ?? {}
  return { id: r.column_id, name: r.name, type: r.type, options, ...(target ? { target } : {}) }
}
export const configJson = ({ options, target }: Column) =>
  JSON.stringify({ ...(options.length ? { options } : {}), ...(target ? { target } : {}) })

/** The cells of a stored row; its rule has made sure they parse. */
export const cellsOf = (r: DataRow): Cells => JSON.parse(r.cells)

export const viewConfigOf = (r: ViewRow): ViewConfig => {
  const { filters, date, end, cover, ...rest } = ViewConfigSchema.parse(json(r.config))
  return {
    ...rest,
    filters: filters.map(({ value, ...f }) => (value === undefined ? f : { ...f, value })),
    ...(date === undefined ? {} : { date }),
    ...(end === undefined ? {} : { end }),
    ...(cover === undefined ? {} : { cover }),
  }
}

/** Names as people and agents tell tables apart by them. */
export const tableNameKey = (name: string) => fold(name.trim())

/**
 * A rule reader sees what one write left behind, and rules run when it is done writing, so the
 * columns are read once however many rows the write changed, and the rows however many columns.
 * The reach of a reader is made for one response, and is the same for every row in it.
 */
function oncePer<Reads extends object, T>(make: (read: Reads, key: string) => T) {
  const seen = new WeakMap<Reads, Map<string, { readonly value: T }>>()
  return (read: Reads, key: string): T => {
    const byKey = seen.get(read) ?? new Map<string, { readonly value: T }>()
    seen.set(read, byKey)
    const made = byKey.get(key) ?? { value: make(read, key) }
    byKey.set(key, made)
    return made.value
  }
}
type InTable = { readonly node_id: string; readonly table_id: string }
/** By node too: that is how the index over them starts. */
const keyOf = (r: InTable) => `${r.node_id} ${r.table_id}`
const placeOf = (key: string): InTable => {
  const [node_id = '', table_id = ''] = key.split(' ')
  return { node_id, table_id }
}

const columnsFor = oncePer(
  (read: Pick<RuleReader, 'list'>, key): ReadonlyMap<string, Column> =>
    new Map(read.list(dbColumnsTable, placeOf(key)).map((r) => [r.column_id, toColumn(r)])),
)
const rowsFor = oncePer((read: RuleReader, key) => read.list(dbRowsTable, placeOf(key)).map(cellsOf))

/** A table that is there for this reader: neither it nor its database is deleted or out of their sight. */
export function liveTable(to: Pick<Reach, 'get'>, tableId: string): StoredTable | null {
  const row = to.get(dbTablesTable, { table_id: tableId })
  return row?.deleted_at === null ? row : null
}
const tableSeen = oncePer((to: Reach, tableId) => liveTable(to, tableId))

const seesTarget = ({ target }: Column, to: Reach) => target !== undefined && tableSeen(to, target) !== null
const seesRow = oncePer((to: Reach, key) => {
  const [table_id = '', row_id = ''] = key.split(' ')
  const table = tableSeen(to, table_id)
  return table !== null && to.get(dbRowsTable, { node_id: table.node_id, row_id })?.table_id === table_id
})

/**
 * Without the rows and files the reader cannot see. What an id in an old version of a row was of is
 * known only by the column as it is now, so one that is not there, deleted or not, is left out too.
 */
function shownRow(row: DataRow, to: Reach): DataRow {
  if (!/"(?:row|fl)_/.test(row.cells)) return row
  const cells = cellsOf(row)
  const columns = columnsFor(to, keyOf(row))
  const patch: Record<string, readonly string[] | null> = {}
  for (const [id, value] of Object.entries(cells)) {
    if (typeof value !== 'object') continue
    const target = columns.get(id)?.target
    const seen = idsOf(value).filter((x) =>
      isRowId(x)
        ? target !== undefined && seesRow(to, `${target} ${x}`)
        : !isFileId(x) || to.wholeProject() || fileRefs(to, new Set([x])).length > 0,
    )
    if (seen.length < value.length) patch[id] = seen.length ? seen : null
  }
  return { ...row, cells: JSON.stringify(withCells(cells, patch)) }
}

function shownColumn(row: ColumnRow, to: Reach): ColumnRow {
  const { target, ...column } = toColumn(row)
  return target === undefined || seesTarget({ ...column, target }, to) ? row : { ...row, config: configJson(column) }
}

/** Without the columns other tables add, where those are out of sight, and without the names looked for in a relation. */
function shownView(row: ViewRow, to: Reach): ViewRow {
  const config = viewConfigOf(row)
  const columns = columnsFor(to, keyOf(row))
  const seen = (id: string) => {
    const source = inverseSource(id)
    return source === null || to.findNode(source) !== null
  }
  const words = ({ column: id }: { readonly column: string }) => {
    const column = columns.get(id)
    if (column?.type === 'relation') return seesTarget(column, to)
    return column?.type === 'file' ? to.wholeProject() : seen(id)
  }
  const only = <V>(record: { readonly [id: string]: V }) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => seen(id)))
  return {
    ...row,
    config: JSON.stringify({
      ...config,
      filters: config.filters.filter(words),
      sorts: config.sorts.filter((s) => seen(s.column)),
      hidden: config.hidden.filter(seen),
      widths: only(config.widths),
      summaries: only(config.summaries),
    }),
  }
}

/** Every value sits in a column that exists and is one that column may hold. Undo and rewind included. */
const cellsFitColumns: RowRule<DataRow> = ({ after }, read) => {
  if (!after) return null
  const parsed = CellsSchema.safeParse(json(after.cells))
  if (!parsed.success) return text.database.rules.badCells
  const columns = columnsFor(read, keyOf(after))
  for (const [id, value] of Object.entries(parsed.data)) {
    const column = columns.get(id)
    if (!column) return text.database.rules.noColumn
    if (!typeSpecs[column.type].valid(value, column)) return text.database.rules.badValue(column.name)
  }
  return null
}

const validColumn: RowRule<ColumnRow> = ({ after }, read) => {
  if (!after) return null
  const config = configOf(after.config)
  if (config === null || after.name.trim() === '' || after.name.length > limits.name)
    return text.database.rules.badColumn
  const { options = [], target } = config
  if ((after.type === 'relation') !== (target !== undefined)) return text.database.rules.badColumn
  if (options.length > 0 && after.type !== 'select' && after.type !== 'multi') return text.database.rules.badColumn
  if (new Set(options.map((o) => o.id)).size < options.length) return text.database.rules.badColumn
  if (new Set(options.map((o) => o.name)).size < options.length) return text.database.rules.sameOption
  const twin = [...columnsFor(read, keyOf(after)).values()].some(
    (c) => c.id !== after.column_id && c.name === after.name,
  )
  return twin ? text.database.rules.sameName(after.name) : null
}

/** Deleting a column, changing its type or dropping an option leaves no cell holding what no longer fits. */
const noOrphanedValues: RowRule<ColumnRow> = ({ before, after }, read) => {
  if (!before) return null
  const kept = new Set(after ? toColumn(after).options.map((o) => o.id) : [])
  const narrower = !after || after.type !== before.type || toColumn(before).options.some((o) => !kept.has(o.id))
  if (!narrower) return null
  const column = after ? toColumn(after) : null
  const stranded = rowsFor(read, keyOf(before)).some((cells) => {
    const value = cells[before.column_id]
    return value !== undefined && !(column && typeSpecs[column.type].valid(value, column))
  })
  return stranded ? text.database.rules.stranded(before.name) : null
}

const validView: RowRule<ViewRow> = ({ after }) =>
  !after ||
  (after.name.trim() !== '' &&
    after.name.length <= limits.name &&
    ViewConfigSchema.safeParse(json(after.config)).success)
    ? null
    : text.database.rules.badView

/** A table that is there has a view to be opened with. One that goes, as when making it is undone, takes its views along. */
const notTheLastView: RowRule<ViewRow> = ({ before, after }, read) =>
  after !== null ||
  before === null ||
  read.get(dbTablesTable, { table_id: before.table_id }) === null ||
  read.get(nodesTable, { id: before.node_id }) === null ||
  read.list(dbViewsTable, { node_id: before.node_id, table_id: before.table_id }).length > 0
    ? null
    : text.database.rules.lastView

const holds = oncePer((read: RuleReader, key) => {
  const { node_id, table_id } = placeOf(key)
  return read.get(dbTablesTable, { table_id })?.node_id === node_id
})
/** Columns, rows and views are of one table of their own database, and stay with it. */
const staysInTable = <R extends InTable>({ before, after }: { before: R | null; after: R | null }, read: RuleReader) =>
  after === null || (holds(read, keyOf(after)) && (before === null || before.table_id === after.table_id))
    ? null
    : text.database.rules.noTable

const validTable: RowRule<StoredTable> = ({ before, after }, read) => {
  if (!after) return null
  if (after.name.trim() === '' || [...after.name].length > limits.name) return text.database.rules.badTable
  if (before && before.node_id !== after.node_id) return text.database.rules.badTable
  if (after.deleted_at !== null) return null
  const live = read.list(dbTablesTable, { node_id: after.node_id }).filter((t) => t.deleted_at === null)
  if (live.length > limits.tables) return text.database.rules.tooManyTables(limits.tables)
  const key = tableNameKey(after.name)
  const twin = live.some((t) => t.table_id !== after.table_id && tableNameKey(t.name) === key)
  return twin ? text.database.rules.sameTable(after.name) : null
}

/** A database that is there has a table to be opened with. */
const notTheLastTable: RowRule<StoredTable> = ({ before, after }, read) =>
  before === null ||
  before.deleted_at !== null ||
  after?.deleted_at === null ||
  read.get(nodesTable, { id: before.node_id }) === null ||
  read.list(dbTablesTable, { node_id: before.node_id }).some((t) => t.deleted_at === null)
    ? null
    : text.database.rules.lastTable

/** Deleting is soft. The row itself goes only when making the table is undone, and by then others may have filled it. */
const leavesNothing: RowRule<StoredTable> = ({ before, after }, read) => {
  if (before === null || after !== null || read.get(nodesTable, { id: before.node_id }) === null) return null
  const place = { node_id: before.node_id, table_id: before.table_id }
  const left =
    read.list(dbColumnsTable, place).length +
    read.list(dbViewsTable, place).length +
    read.list(dbRowsTable, place).length
  if (left === 0) return null
  return text.database.rules.tableHasContent(before.name)
}

/** Where a row is found: in its table, unless that is in the trash. */
const inTable = ({ table_id }: InTable, to: Reach) => {
  const table = tableSeen(to, table_id)
  return table && { id: table.table_id, name: table.name }
}

export const dbTablesTable = defineTable({
  name: '_aina_db_tables',
  key: ['table_id'],
  columns: tableColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => r.name,
  shown: 'asStored',
  within: inTable,
  rules: [validTable, notTheLastTable, leavesNothing],
})

export const dbColumnsTable = defineTable({
  name: '_aina_db_columns',
  key: ['node_id', 'column_id'],
  columns: columnColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => [r.name, ...toColumn(r).options.map((o) => o.name)].join(' '),
  shown: shownColumn,
  within: inTable,
  rules: [staysInTable, validColumn, noOrphanedValues],
})

export const dbRowsTable = defineTable({
  name: '_aina_db_rows',
  key: ['node_id', 'row_id'],
  columns: rowColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => searchText(cellsOf(r)) || null,
  files: {
    in: 'cells',
    of: (r) =>
      Object.values(cellsOf(r)).flatMap((v) =>
        typeof v === 'object' ? idsOf(v).flatMap((id) => (isFileId(id) ? [{ id, version: null }] : [])) : [],
      ),
  },
  shown: shownRow,
  within: inTable,
  rules: [staysInTable, cellsFitColumns],
})

export const dbViewsTable = defineTable({
  name: '_aina_db_views',
  key: ['node_id', 'view_id'],
  columns: viewColumns,
  node: (r) => r.node_id as NodeId,
  shown: shownView,
  rules: [staysInTable, validView, notTheLastView],
})
