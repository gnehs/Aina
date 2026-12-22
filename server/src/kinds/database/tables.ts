import { idPrefix, type NodeId } from '../../core/ids'
import { z } from '../../core/schema'
import { defineTable, type RowOf, type RowRule, type RuleReader } from '../../core/table'
import { text } from '../../core/text'
import {
  type Cells,
  type Column,
  columnTypes,
  filterOps,
  isOptionId,
  limits,
  optionColors,
  summaryKinds,
  typeSpecs,
  type ViewConfig,
  viewTypes,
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
 */
function oncePerWrite<T>(make: (read: RuleReader, nodeId: string) => T) {
  const seen = new WeakMap<RuleReader, Map<string, { readonly value: T }>>()
  return (read: RuleReader, nodeId: string): T => {
    const byNode = seen.get(read) ?? new Map<string, { readonly value: T }>()
    seen.set(read, byNode)
    const made = byNode.get(nodeId) ?? { value: make(read, nodeId) }
    byNode.set(nodeId, made)
    return made.value
  }
}
const columnsFor = oncePerWrite(
  (read, nodeId): ReadonlyMap<string, Column> =>
    new Map(read.list(dbColumnsTable, { node_id: nodeId }).map((r) => [r.column_id, toColumn(r)])),
)
const rowsFor = oncePerWrite((read, nodeId) => read.list(dbRowsTable, { node_id: nodeId }).map(cellsOf))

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

export const dbColumnsTable = defineTable({
  name: '_aina_db_columns',
  key: ['node_id', 'column_id'],
  columns: columnColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => [r.name, ...toColumn(r).options.map((o) => o.name)].join(' '),
  rules: [validColumn, noOrphanedValues],
})

/** What a search finds a row by. Option ids are left out: what an option says is searched on its column. */
export const searchText = (cells: Cells): string =>
  Object.values(cells)
    .flatMap((v) => (typeof v === 'number' || (typeof v === 'string' && !isOptionId(v)) ? [String(v)] : []))
    .join(' ')

export const dbRowsTable = defineTable({
  name: '_aina_db_rows',
  key: ['node_id', 'row_id'],
  columns: rowColumns,
  node: (r) => r.node_id as NodeId,
  search: (r) => searchText(cellsOf(r)) || null,
  rules: [cellsFitColumns],
})

export const dbViewsTable = defineTable({
  name: '_aina_db_views',
  key: ['node_id', 'view_id'],
  columns: viewColumns,
  node: (r) => r.node_id as NodeId,
  rules: [validView],
})
