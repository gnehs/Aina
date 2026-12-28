/**
 * Databases: typed tables people edit cell by cell and agents query and write through MCP. Agents name
 * tables, columns and options by what people see; ids work everywhere a name does. The version check is
 * per row (decision 03), and every column a write goes through is depended on, so a value never lands
 * in a column that was renamed or retyped since the caller read it.
 */
import { defineAction, type ReadView } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId } from '../../core/ids'
import { say } from '../../core/saying'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { changeLog, writeAll } from './describe'
import { newViewId } from './ids'
import { FEW, linksOf, linksState, loadTable, rowRefs } from './links'
import {
  countRows,
  type DbTable,
  databaseNode,
  loadColumns,
  loadRowDocs,
  loadRows,
  loadTables,
  loadView,
  loadViews,
  pageOfRows,
  rowVersions,
  tableIn,
} from './load'
import {
  type Cells,
  type Column,
  cellText,
  digestOf,
  type Filter,
  type FilterOp,
  filterFits,
  filterOps,
  filterRows,
  fitConfig,
  fitsSlot,
  fold,
  isBlank,
  isLink,
  limits,
  linkColumns,
  namedValue,
  newConfig,
  opNeedsValue,
  type Slot,
  slots,
  sortRows,
  summariesOf,
  summarize,
  summaryKinds,
  typeSpecs,
  type View,
  viewTypes,
} from './model'
import { keysBetween } from './positions'
import { columnOrFail, findColumn, readOrFail, writeRows } from './rows'
import { ColumnOpSchema, changeSchema, columnFacts, losesSomething } from './structure'
import { changeTables, TableOpSchema } from './table-ops'
import { dbViewsTable, ViewConfigSchema, type ViewRow, viewConfigOf } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const inDatabase = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }
/** One table of it, by name or id. May be left out where there is only one (`tableIn` in load.ts). */
const target = { ...inDatabase, table: z.string().trim().min(1).max(limits.name).optional() }

const ColumnRef = z.string().min(1).max(100)
const ViewIdSchema = z.string().regex(/^view_[0-9A-Za-z]{1,40}$/)
const RowIdSchema = z.string().regex(/^row_[0-9A-Za-z]{1,40}$/, { message: text.database.issues.rowId })
const GivenValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string()).max(200)])

const short = (v: z.infer<typeof GivenValue>) =>
  (typeof v === 'string' ? v.length : Array.isArray(v) ? v.join('').length : 0) <= limits.filterValue
const FilterSchema = z.strictObject({
  column: ColumnRef,
  op: z.enum(filterOps),
  value: GivenValue.refine(short, { message: text.database.issues.filterTooLong }).optional(),
})

/** Rows of another table that a cell seen from this side names. Tens of thousands can link to one row. */
const NAMED = 20

/** A filter as an agent wrote it, against the column it names. */
function readFilter(
  view: ReadView,
  nodeId: NodeId,
  f: z.infer<typeof FilterSchema>,
  columns: readonly Column[],
  path: string,
): Filter {
  const t = text.database.issues
  const column = columnOrFail(view, nodeId, columns, f.column, `${path}.column`)
  const at = { column: column.id }
  if (column.type === 'bool' && (f.op === 'eq' || f.op === 'neq')) {
    const wanted = readOrFail(f.value, column, `${path}.value`) === true
    return { ...at, op: wanted === (f.op === 'eq') ? 'not_empty' : 'empty' }
  }
  const { ops } = typeSpecs[column.type]
  if (!ops.includes(f.op)) {
    fail.invalid([
      { path: `${path}.op`, message: t.noOp(column.name, text.database.types[column.type], text.joins.list(ops)) },
    ])
  }
  if (!opNeedsValue(f.op)) return { ...at, op: f.op }
  const partial: readonly FilterOp[] = ['contains', 'not_contains']
  const words = column.type === 'text' || isLink(column) || (column.type === 'url' && partial.includes(f.op))
  const value =
    words && typeof f.value !== 'object' ? String(f.value ?? '') : readOrFail(f.value, column, `${path}.value`)
  if (value === null || value === '') return fail.invalid([{ path: `${path}.value`, message: t.filterNeedsValue }])
  return { ...at, op: f.op, value }
}

function namedCells(cells: Cells, columns: readonly Column[]) {
  const named: Record<string, ReturnType<typeof namedValue>> = {}
  const totals: Record<string, number> = {}
  for (const c of columns) {
    const value = cells[c.id]
    if (value === undefined || isBlank(value, c)) continue
    const cut = c.inverseOf && typeof value === 'object' && value.length > NAMED
    if (cut) totals[c.name] = value.length
    named[c.name] = namedValue(cut ? value.slice(0, NAMED) : value, c)
  }
  return { cells: named, ...(Object.keys(totals).length ? { totals } : {}) }
}

export const queryTable = defineAction({
  name: 'database.query',
  summary: text.database.actions.query,
  mcp: { tool: 'query_table' },
  app: true,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    ...target,
    filter: z.array(FilterSchema).max(limits.filters).optional(),
    match: z.enum(['all', 'any']).default('all'),
    sort: z
      .array(z.strictObject({ column: ColumnRef, direction: z.enum(['asc', 'desc']).default('asc') }))
      .max(limits.sorts)
      .optional(),
    columns: z.array(ColumnRef).min(1).max(100).optional(),
    rowIds: z.array(RowIdSchema).min(1).max(500).optional(),
    summaries: z
      .array(z.strictObject({ column: ColumnRef, kind: z.enum(summaryKinds) }))
      .max(20)
      .optional(),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  }),
  example: {
    projectId: exampleProject,
    nodeId: exampleNode,
    filter: [{ column: text.examples.columns.date, op: 'gte', value: '2026-04-01' }],
    sort: [{ column: text.examples.columns.date, direction: 'asc' }],
  },
  run(view, input) {
    const node = databaseNode(view, input.nodeId)
    const table = tableIn(view, input.nodeId, input.table)
    // Without a condition the rows named are all there is to know, and with nothing else asked one page is.
    const given = (list?: readonly unknown[]) => list !== undefined && list.length > 0
    const paged = !input.rowIds && !given(input.filter) && !given(input.sort) && !given(input.summaries)
    const ids = paged
      ? pageOfRows(view, table, input.limit, input.offset)
      : input.rowIds && !given(input.filter)
        ? new Set(input.rowIds)
        : undefined
    const { columns, rows } = loadTable(view, table, ids)
    const filters = (input.filter ?? []).map((f, i) => readFilter(view, input.nodeId, f, columns, `filter.${i}`))
    const sorts = (input.sort ?? []).map((s, i) => ({
      column: columnOrFail(view, input.nodeId, columns, s.column, `sort.${i}.column`).id,
      desc: s.direction === 'desc',
    }))
    const shown =
      input.columns?.map((ref, i) => columnOrFail(view, input.nodeId, columns, ref, `columns.${i}`)) ?? columns
    const wanted = input.rowIds && new Set(input.rowIds)
    const all = rows.filter((r) => !wanted || wanted.has(r.id))
    const found = sortRows(filterRows(all, columns, filters, input.match), columns, sorts)
    const summaries = (input.summaries ?? []).map((s, i) => {
      const column = columnOrFail(view, input.nodeId, columns, s.column, `summaries.${i}.column`)
      const kinds = summariesOf(column.type)
      if (!kinds.includes(s.kind)) {
        fail.invalid([
          { path: `summaries.${i}.kind`, message: text.database.issues.noSummary(column.name, text.joins.list(kinds)) },
        ])
      }
      return { column: column.name, kind: s.kind, value: summarize(found, column, s.kind) }
    })
    const page = paged ? found : found.slice(input.offset, input.offset + input.limit)
    const total = paged ? countRows(view, table) : found.length
    const docs = loadRowDocs(
      view,
      input.nodeId,
      page.map((r) => r.id),
    )
    const next = input.offset + page.length
    return {
      nodeId: node.id,
      title: node.title,
      table: table.name,
      tableId: table.id,
      basis: view.basis(),
      columns: columns.map(columnFacts),
      total,
      rows: page.map((r) => {
        const docId = docs.get(r.id)
        return { rowId: r.id, ...(docId && { docId }), ...namedCells(r.cells, shown) }
      }),
      nextOffset: next < total ? next : null,
      ...(summaries.length ? { summaries } : {}),
    }
  },
})

const RowWrites = z
  .array(
    z.strictObject({
      rowId: RowIdSchema.optional(),
      /** With a rowId: makes the row under that id if there is none, so sending it twice adds it once. */
      create: z.boolean().optional(),
      after: RowIdSchema.nullable().optional(),
      cells: z.record(ColumnRef, GivenValue).optional(),
    }),
  )
  .max(1000)
  .default([])
const RowDeletes = z.array(RowIdSchema).max(5000).default([])

export const writeRowsAction = defineAction({
  name: 'database.write_rows',
  summary: text.database.actions.writeRows,
  mcp: { tool: 'write_rows' },
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    basis: BasisSchema,
    rows: RowWrites,
    deletes: RowDeletes,
    addOptions: z.boolean().default(false),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    rows: [
      { cells: { [text.examples.columns.name]: text.examples.place, [text.examples.columns.date]: '2026-04-01' } },
    ],
  },
  run(tx, input) {
    const { log, ...written } = writeRows(tx, tableIn(tx, input.nodeId, input.table), input)
    log.write(tx)
    return written
  },
})

/**
 * Rows of several tables of one database in one write, all of them or none: an order and its lines. Only
 * of one database, because the history says what was written to whoever can see any of it.
 */
export const writeTablesAction = defineAction({
  name: 'database.write_tables',
  summary: text.database.actions.writeTables,
  mcp: { tool: 'write_tables' },
  app: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...inDatabase,
    basis: BasisSchema,
    writes: z
      .array(z.strictObject({ table: target.table, rows: RowWrites, deletes: RowDeletes }))
      .min(1)
      .max(limits.tables),
    addOptions: z.boolean().default(false),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    writes: [
      {
        table: text.examples.tables.orders,
        rows: [
          { rowId: 'row_01JEXAMPLE0000000000000000', create: true, cells: { [text.examples.columns.name]: 'A001' } },
        ],
      },
      {
        table: text.examples.tables.lines,
        rows: [
          {
            cells: {
              [text.examples.columns.name]: text.examples.item,
              [text.examples.tables.orders]: ['row_01JEXAMPLE0000000000000000'],
            },
          },
        ],
      },
    ],
  },
  run(tx, { nodeId, writes, addOptions }) {
    // In the order given, so a later table can link to rows an earlier one adds.
    const done = writes.map((w, i) => {
      const at = `writes.${i}`
      return writeRows(tx, tableIn(tx, nodeId, w.table, `${at}.table`), { ...w, addOptions, path: `${at}.` })
    })
    writeAll(
      tx,
      [],
      done.map((d) => d.log),
    )
    return { nodeId, tables: done.map(({ log: _, nodeId: __, ...d }) => d) }
  },
})

/**
 * The web's autosave. It sends the ids it read as they are: a row or file deleted meanwhile is no reason
 * to refuse the rest, and a cell a person emptied is empty. Only people have it. Whoever does not see
 * everything a cell links to would take away what they do not know of, so they write with write_rows.
 */
export const saveRows = defineAction({
  name: 'database.save_rows',
  summary: text.database.actions.saveRows,
  mcp: null,
  humanOnly: true,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...target, basis: BasisSchema, rows: RowWrites, deletes: RowDeletes }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    rows: [
      {
        rowId: 'row_01JEXAMPLE0000000000000000',
        create: true,
        cells: { [text.examples.columns.name]: text.examples.place },
      },
    ],
  },
  run(tx, input) {
    const table = tableIn(tx, input.nodeId, input.table)
    const { log, ...written } = writeRows(tx, table, { ...input, addOptions: false, exactLinks: true })
    log.write(tx)
    return written
  },
})

export const changeSchemaAction = defineAction({
  name: 'database.change_schema',
  summary: text.database.actions.changeSchema,
  mcp: { tool: 'change_schema' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    basis: BasisSchema,
    ops: z.array(ColumnOpSchema).min(1).max(100),
    discard: z.boolean().default(false),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    ops: [{ op: 'add', name: text.examples.columns.budget, type: 'number' }],
  },
  // Without discard, a change that would lose anything is refused, so there is nothing to keep a point for.
  restorePointBefore: (view, input) => input.discard && losesSomething(view, input.nodeId, input.ops),
  run(tx, input) {
    return changeSchema(tx, tableIn(tx, input.nodeId, input.table), input)
  },
})

export const changeTablesAction = defineAction({
  name: 'database.change_tables',
  summary: text.database.actions.changeTables,
  mcp: { tool: 'change_tables' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({ ...inDatabase, basis: BasisSchema, ops: z.array(TableOpSchema).min(1).max(100) }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    ops: [
      {
        op: 'add',
        name: text.examples.tables.orders,
        columns: [
          { name: text.examples.columns.number, type: 'text' },
          { name: text.examples.columns.date, type: 'date' },
        ],
      },
      {
        op: 'add',
        name: text.examples.tables.lines,
        columns: [
          { name: text.examples.columns.item, type: 'text' },
          { name: text.examples.tables.orders, type: 'relation', table: text.examples.tables.orders },
        ],
      },
    ],
  },
  run(tx, input) {
    databaseNode(tx, input.nodeId)
    return changeTables(tx, input.nodeId, input.ops)
  },
})

/** A stored filter's value: what GivenValue takes, less what no column stores. */
const StoredValue = z.union([z.string(), z.number(), z.literal(true), z.array(z.string()).max(limits.options)])
const byColumn = <V extends z.ZodType>(value: V) => z.record(ColumnRef, value.nullable())

/** Only what changes. Null takes away a width, a summary, or the column a view is laid out by. */
const ViewSettings = z.strictObject({
  filters: z.array(FilterSchema).max(limits.filters).optional(),
  match: z.enum(['all', 'any']).optional(),
  sorts: z
    .array(z.strictObject({ column: ColumnRef, desc: z.boolean() }))
    .max(limits.sorts)
    .optional(),
  hidden: z.array(ColumnRef).max(limits.columns).optional(),
  widths: byColumn(z.number().int().min(40).max(1200)).optional(),
  summaries: byColumn(z.enum(summaryKinds)).optional(),
  date: ColumnRef.nullable().optional(),
  end: ColumnRef.nullable().optional(),
  cover: ColumnRef.nullable().optional(),
})

/**
 * The view with what was given put over its settings. Columns go by name or id. What the screen would
 * only pass over is refused, so that the caller is told instead of finding every row still shown.
 */
function configured(view: ReadView, table: DbTable, stored: ViewRow, given: z.infer<typeof ViewSettings>): ViewRow {
  const t = text.database.issues
  const now = viewConfigOf(stored)
  const own = loadColumns(view, table)
  const columns = linkColumns(own, linksOf(view, table, own, []))
  // What a deleted column left in the view may be sent again: it is there for when an undo brings it back.
  const left = new Set(Object.values(columnsNamed(now)).flat())
  const columnAt = (ref: string, part: string) =>
    left.has(ref) && !findColumn(columns, ref) ? null : columnOrFail(view, table.nodeId, columns, ref, `config.${part}`)
  const idOf = (ref: string, part: string) => columnAt(ref, part)?.id ?? ref
  const filterAt = (f: z.infer<typeof FilterSchema>, i: number): Filter => {
    const column = columnAt(f.column, `filters.${i}`)
    const value = StoredValue.safeParse(f.value).data
    const asSent: Filter = { column: column?.id ?? f.column, op: f.op, ...(value === undefined ? {} : { value }) }
    // The screen sends what is stored as it is. Anything else is read as query_table reads it.
    if (!column || (opNeedsValue(f.op) && filterFits(asSent, column))) return asSent
    return readFilter(view, table.nodeId, f, columns, `config.filters.${i}`)
  }
  const keyed = <V>(part: string, record: { readonly [ref: string]: V }) => {
    const byId = new Map<string, V>()
    for (const [ref, value] of Object.entries(record)) {
      const id = value === null ? (findColumn(columns, ref)?.id ?? ref) : idOf(ref, part)
      if (byId.has(id)) fail.invalid([{ path: `config.${part}`, message: t.sameColumnTwice(ref) }])
      byId.set(id, value)
    }
    return Object.fromEntries(byId)
  }
  for (const [ref, kind] of Object.entries(given.summaries ?? {})) {
    const column = columnAt(ref, 'summaries')
    if (kind === null || !column) continue
    const kinds = summariesOf(column.type)
    if (!kinds.includes(kind)) {
      const message = t.noSummary(column.name, text.joins.list(kinds))
      fail.invalid([{ path: 'config.summaries', message }])
    }
  }
  const laid = (slot: Slot) => {
    const ref = given[slot]
    if (ref === undefined) return now[slot]
    if (ref === null) return undefined
    const column = columnAt(ref, slot)
    if (column && !fitsSlot(slot, column)) {
      fail.invalid([{ path: `config.${slot}`, message: t.notSlot[slot](column.name) }])
    }
    return column?.id ?? ref
  }
  const merged = ViewConfigSchema.parse({
    ...now,
    match: given.match ?? now.match,
    filters: given.filters?.map(filterAt) ?? now.filters,
    sorts: given.sorts?.map((s, i) => ({ column: idOf(s.column, `sorts.${i}`), desc: s.desc })) ?? now.sorts,
    hidden: given.hidden?.map((ref, i) => idOf(ref, `hidden.${i}`)) ?? now.hidden,
    widths: withoutNulls({ ...now.widths, ...keyed('widths', given.widths ?? {}) }),
    summaries: withoutNulls({ ...now.summaries, ...keyed('summaries', given.summaries ?? {}) }),
    ...Object.fromEntries(slots.map((slot) => [slot, laid(slot)])),
  })
  const whole = JSON.stringify(merged)
  const config =
    whole.length > limits.view ? JSON.stringify(fitConfig(viewConfigOf({ ...stored, config: whole }), columns)) : whole
  if (config.length > limits.view) fail.invalid([{ path: 'config', message: t.viewTooBig }])
  return { ...stored, config }
}

const ViewName = z.string().trim().min(1).max(limits.name)

export const changeView = defineAction({
  name: 'database.change_view',
  summary: text.database.actions.changeView,
  mcp: { tool: 'change_view' },
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    basis: BasisSchema,
    change: z.discriminatedUnion('op', [
      z.strictObject({ op: z.literal('add'), name: ViewName, type: z.enum(viewTypes) }),
      /** `viewId` left out: the first view. */
      z.strictObject({ op: z.literal('set'), viewId: ViewIdSchema.optional() }),
      z.strictObject({ op: z.literal('rename'), viewId: ViewIdSchema, name: ViewName }),
      /** `after`: the view it goes behind, null for the front. */
      z.strictObject({ op: z.literal('move'), viewId: ViewIdSchema, after: ViewIdSchema.nullable() }),
      z.strictObject({ op: z.literal('delete'), viewId: ViewIdSchema }),
    ]),
    /** What `add` sets the new view up with, and what `set` changes. Beside `change` so that it is listed once. */
    config: ViewSettings.optional(),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    change: { op: 'add', name: text.examples.view, type: 'calendar' },
  },
  run(tx, { nodeId, table: ref, change, config }) {
    const table = tableIn(tx, nodeId, ref)
    const t = text.database
    if (change.op === 'set' ? !config : change.op !== 'add' && config) {
      fail.invalid([{ path: 'config', message: t.issues.configWith }])
    }
    const log = changeLog(table.name)
    const views = loadViews(tx, table)
    const done = (viewId: string) => {
      log.write(tx)
      return { viewId }
    }
    if (change.op === 'add') {
      if (views.length >= limits.views) fail.invalid([{ path: 'change', message: t.issues.tooManyViews(limits.views) }])
      const viewId = newViewId()
      const [pos = ''] = keysBetween(views.at(-1)?.pos ?? null, null, 1)
      const starts = JSON.stringify(newConfig(change.type, loadColumns(tx, table)))
      const { name, type } = change
      const fresh = { node_id: nodeId, table_id: table.id, view_id: viewId, name, type, config: starts, pos }
      tx.put(dbViewsTable, config ? configured(tx, table, fresh, config) : fresh)
      log.structure(say('database', 'addView', change.name))
      return done(viewId)
    }
    const stored = loadView(tx, table, change.viewId)
    if (change.op === 'set') {
      if (config) tx.put(dbViewsTable, configured(tx, table, stored, config))
      log.structure(say('database', 'view', stored.name))
    } else if (change.op === 'rename') {
      tx.put(dbViewsTable, { ...stored, name: change.name })
      log.structure(say('database', 'renameView', stored.name, change.name))
    } else if (change.op === 'delete') {
      tx.del(dbViewsTable, { node_id: nodeId, view_id: stored.view_id })
      log.structure(say('database', 'removeView', stored.name))
    } else {
      const others = views.filter((v) => v.view_id !== stored.view_id)
      const { after } = change
      const at = after === null ? 0 : others.findIndex((v) => v.view_id === after) + 1
      if (after !== null && at === 0) fail.invalid([{ path: 'change.after', message: t.issues.noView }])
      const [pos = ''] = keysBetween(others[at - 1]?.pos ?? null, others[at]?.pos ?? null, 1)
      tx.put(dbViewsTable, { ...stored, pos })
      log.structure(say('database', 'moveView', stored.name))
    }
    return done(stored.view_id)
  },
})

type Settings = { [K in 'filters' | 'sorts']?: readonly { readonly column: string }[] | undefined } & {
  [K in 'widths' | 'summaries']?: { readonly [columnId: string]: unknown } | undefined
} & { [K in Slot]?: string | null | undefined } & { hidden?: readonly string[] | undefined }

/** The columns each part of a view names. A null, which takes a width or summary away, names none. */
function columnsNamed({ filters = [], sorts = [], hidden = [], widths = {}, summaries = {}, ...laid }: Settings) {
  const set = (record: { readonly [columnId: string]: unknown }) =>
    Object.keys(record).filter((id) => record[id] !== null)
  return {
    filters: filters.map((f) => f.column),
    sorts: sorts.map((s) => s.column),
    hidden,
    widths: set(widths),
    summaries: set(summaries),
    ...Object.fromEntries(slots.map((slot) => [slot, laid[slot] ? [laid[slot]] : []])),
  }
}

const withoutNulls = <V>(record: { readonly [k: string]: V | null }) =>
  Object.fromEntries(Object.entries(record).filter((e): e is [string, V] => e[1] !== null))

/**
 * What the web keeps on screen: the tables there are, and of one of them the columns, the views and the
 * rows changed after `since`. `total` and `digest` describe all its rows; a reader whose own rows do not
 * add up to them (some were deleted, or a rewind brought back old versions) asks again without `since`.
 */
export const tableRows = defineAction({
  name: 'database.rows',
  summary: text.database.actions.rows,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    ...inDatabase,
    /** The id of the one on screen. When it is not there any more, or not given, the answer is about the first. */
    tableId: z.string().max(100).optional(),
    since: z.number().int().nonnegative().optional(),
    /** The `mark` of the links the reader has: sent again only when they are others. */
    links: z.string().max(100).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    databaseNode(view, input.nodeId)
    const basis = view.basis()
    const tables = loadTables(view, input.nodeId)
    const asked = tables.find((t) => t.id === input.tableId)
    const table = asked ?? tables[0] ?? fail.notFound()
    // What the reader has is of the table it asked for.
    const have = asked ? { since: input.since, links: input.links } : { since: undefined, links: undefined }
    const columns = loadColumns(view, table)
    const state = linksState(view, table, columns)
    const [shape, content] = have.links?.split('.') ?? []
    if (
      have.since !== undefined &&
      (have.links === undefined ? !state.any : shape === state.shape) &&
      Math.max(view.changedAt(input.nodeId), state.changedAt) <= have.since
    ) {
      return { basis, unchanged: true as const }
    }
    const since = have.since ?? -1
    // What links stand for is worked out from every row. Without any, the ones that changed are enough.
    const held = have.since === undefined || state.any ? null : rowVersions(view, table)
    const news = held?.flatMap(([id, rev]) => (rev > since ? [id] : []))
    const rows = loadRows(view, table, news && news.length <= FEW ? news : undefined)
    const versions = held ?? rows.map((r) => [r.id, r.rev] as const)
    const links = linksOf(view, table, columns, rows)
    const now = state.any ? Bun.hash(JSON.stringify(links)).toString(36) : '0'
    const all = linkColumns(columns, links)
    return {
      basis,
      unchanged: false as const,
      tableId: table.id,
      tables: tables.map(({ id, name }) => ({ id, name })),
      columns: columns.map(({ pos: _, ...c }) => c),
      links: { mark: `${state.shape}.${now}`, ...(content === now && shape === state.shape ? {} : { now: links }) },
      views: loadViews(view, table).map(
        (v): View => ({ id: v.view_id, name: v.name, type: v.type, config: fitConfig(viewConfigOf(v), all) }),
      ),
      rows: rows.filter((r) => r.rev > since),
      total: versions.length,
      digest: digestOf(versions),
    }
  },
})

export const tableNames = defineAction({
  name: 'database.table_names',
  summary: text.database.actions.tableNames,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  /** `nodeId` left out: every database in the project that the reader can see. */
  input: z.object({ ...inDatabase, nodeId: NodeIdSchema.optional() }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, { nodeId }) {
    const databases = nodeId ? [databaseNode(view, nodeId)] : view.nodes().filter((n) => n.kind === 'database')
    const tables = databases.flatMap((d) =>
      loadTables(view, d.id as NodeId).map((table) => ({
        nodeId: d.id,
        id: table.id,
        name: table.name,
        views: loadViews(view, table).map((v) => ({ id: v.view_id, name: v.name, type: v.type })),
      })),
    )
    return { basis: view.basis(), tables }
  },
})

/** What the web offers when someone looks for a row to link to, or pastes the names of some. */
export const linkable = defineAction({
  name: 'database.linkable',
  summary: text.database.actions.linkable,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    ...target,
    query: z.string().max(limits.filterValue).default(''),
    /** Only the rows with exactly one of these names. */
    named: z.array(z.string().max(limits.text)).max(5000).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode, query: text.examples.rowSearch },
  run(view, input) {
    const table = tableIn(view, input.nodeId, input.table)
    if (input.named) {
      const names = new Set(input.named.map((n) => fold(n.trim())))
      const rows = rowRefs(view, table, null).filter((r) => names.has(fold(r.name.trim())))
      return { rows: rows.map((r) => ({ ...r, hint: '' })), total: rows.length }
    }
    const words = fold(input.query).split(/\s+/).filter(Boolean)
    const names = new Map(rowRefs(view, table, null).map((r) => [r.id, r]))
    const found = loadRows(view, table).filter((r) => {
      const name = fold(names.get(r.id)?.name ?? '')
      return words.every((w) => name.includes(w))
    })
    const rest = loadColumns(view, table).slice(1)
    const page = found.slice(0, input.limit)
    return {
      total: found.length,
      rows: page.map((r) => ({
        id: r.id,
        name: names.get(r.id)?.name ?? '',
        /** Tells rows of the same name apart. */
        hint: rest
          .filter((c) => !isLink(c) && c.type !== 'bool')
          .flatMap((c) => cellText(r.cells[c.id], c) || [])
          .slice(0, 2)
          .join('・')
          .slice(0, 100),
      })),
    }
  },
})
