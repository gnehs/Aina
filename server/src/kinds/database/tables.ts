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
    .regex(new RegExp(`^${idPrefix.node}[0-9A-Z]{1,40}$`))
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

const columnColumns = {
  node_id: z.string(),
  column_id: z.string(),
  name: z.string(),
  type: z.enum(columnTypes),
  config: z.string(),
  pos: z.string(),
}
const rowColumns = { node_id: z.string(), row_id: z.string(), pos: z.string(), cells: z.string() }
const viewColumns = {
  node_id: z.string(),
  view_id: z.string(),
  name: z.string(),
  type: z.enum(viewTypes),
  config: z.string(),
  pos: z.string(),
}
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
const columnsFor = oncePer(
  (read: Pick<RuleReader, 'list'>, nodeId): ReadonlyMap<string, Column> =>
    new Map(read.list(dbColumnsTable, { node_id: nodeId }).map((r) => [r.column_id, toColumn(r)])),
)
const rowsFor = oncePer((read: RuleReader, nodeId) => read.list(dbRowsTable, { node_id: nodeId }).map(cellsOf))

const seesTarget = ({ target }: Column, to: Reach) => target !== undefined && to.findNode(target as NodeId) !== null
const seesRow = oncePer((to: Reach, key) => {
  const [node_id = '', row_id = ''] = key.split(' ')
  return to.get(dbRowsTable, { node_id, row_id }) !== null
})

/**
 * Without the rows and files the reader cannot see. What an id in an old version of a row was of is
 * known only by the column as it is now, so one that is not there, deleted or not, is left out too.
 */
function shownRow(row: DataRow, to: Reach): DataRow {
  if (!/"(?:row|fl)_/.test(row.cells)) return row
  const cells = cellsOf(row)
  const columns = columnsFor(to, row.node_id)
  const patch: Record<string, readonly string[] | null> = {}
  for (const [id, value] of Object.entries(cells)) {
    if (typeof value !== 'object') continue
    const target = columns.get(id)?.target
    const seen = idsOf(value).filter((x) =>
      isRowId(x) ? target !== undefined && seesRow(to, `${target} ${x}`) : !isFileId(x) || to.wholeProject(),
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
  const columns = columnsFor(to, row.node_id)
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
  const columns = columnsFor(read, after.node_id)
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
  const twin = [...columnsFor(read, after.node_id).values()].some(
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
  const stranded = rowsFor(read, before.node_id).some((cells) => {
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

/** A database that is there has a view to be opened with. One that goes, as when making it is undone, takes its views along. */
const notTheLastView: RowRule<ViewRow> = ({ before, after }, read) =>
  after !== null ||
  before === null ||
  read.get(nodesTable, { id: before.node_id }) === null ||
  read.list(dbViewsTable, { node_id: before.node_id }).length > 0
    ? null
    : text.database.rules.lastView

export const dbColumnsTable = defineTable({
  name: '_aina_db_columns',
  key: ['node_id', 'column_id'],
  columns: columnColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => [r.name, ...toColumn(r).options.map((o) => o.name)].join(' '),
  shown: shownColumn,
  rules: [validColumn, noOrphanedValues],
})

export const dbRowsTable = defineTable({
  name: '_aina_db_rows',
  key: ['node_id', 'row_id'],
  columns: rowColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => searchText(cellsOf(r)) || null,
  shown: shownRow,
  rules: [cellsFitColumns],
})

export const dbViewsTable = defineTable({
  name: '_aina_db_views',
  key: ['node_id', 'view_id'],
  columns: viewColumns,
  node: (r) => r.node_id as NodeId,
  shown: shownView,
  rules: [validView, notTheLastView],
})
