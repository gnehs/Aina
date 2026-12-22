/**
 * Databases: a typed table people edit cell by cell and agents query and write through MCP. Agents
 * name columns and options by what people see; ids work everywhere a name does. The version check is
 * per row (decision 03), and every column a write goes through is depended on, so a value never lands
 * in a column that was renamed or retyped since the caller read it.
 */
import { defineAction } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix } from '../../core/ids'
import { BasisSchema, NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { linksOf, linksState, loadTable, rowRefs } from './links'
import { databaseNode, loadColumns, loadRows, loadView } from './load'
import {
  type Cells,
  type Column,
  cellText,
  digestOf,
  type Filter,
  type FilterOp,
  filterOps,
  filterRows,
  fitConfig,
  fold,
  isBlank,
  isLink,
  limits,
  linkColumns,
  namedValue,
  opNeedsValue,
  sortRows,
  summariesOf,
  summarize,
  summaryKinds,
  typeSpecs,
} from './model'
import { columnOrFail, readOrFail, writeRows } from './rows'
import { ColumnOpSchema, changeSchema, columnFacts, losesSomething } from './structure'
import { dbViewsTable, ViewConfigSchema, viewConfigOf } from './tables'

const exampleProject = `${idPrefix.project}01JEXAMPLE0000000000000000`
const exampleNode = `${idPrefix.node}01JEXAMPLE0000000000000000`
const target = { projectId: ProjectIdSchema, nodeId: NodeIdSchema }

const ColumnRef = z.string().min(1).max(100)
const RowIdSchema = z.string().regex(/^row_[0-9A-Za-z]{1,40}$/, { message: text.database.issues.rowId })
const GivenValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string()).max(200)])

const short = (v: z.infer<typeof GivenValue>) =>
  (typeof v === 'string' ? v.length : Array.isArray(v) ? v.join('').length : 0) <= limits.filterValue
const FilterSchema = z.strictObject({
  column: ColumnRef,
  op: z.enum(filterOps),
  value: GivenValue.refine(short, { message: text.database.issues.filterTooLong }).optional(),
})

/** A filter as an agent wrote it, against the column it names. */
function readFilter(f: z.infer<typeof FilterSchema>, columns: readonly Column[], path: string): Filter {
  const t = text.database.issues
  const column = columnOrFail(columns, f.column, `${path}.column`)
  const at = { column: column.id }
  if (column.type === 'bool' && (f.op === 'eq' || f.op === 'neq')) {
    const wanted = readOrFail(f.value, column, `${path}.value`) === true
    return { ...at, op: wanted === (f.op === 'eq') ? 'not_empty' : 'empty' }
  }
  const { ops } = typeSpecs[column.type]
  if (!ops.includes(f.op)) {
    fail.invalid([
      { path: `${path}.op`, message: t.noOp(column.name, text.database.types[column.type], ops.join('、')) },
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

const namedCells = (cells: Cells, columns: readonly Column[]) =>
  Object.fromEntries(
    columns.flatMap((c) => {
      const value = cells[c.id]
      return value === undefined || isBlank(value, c) ? [] : [[c.name, namedValue(value, c)] as const]
    }),
  )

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
    filter: [{ column: '日期', op: 'gte', value: '2026-04-01' }],
    sort: [{ column: '日期', direction: 'asc' }],
  },
  run(view, input) {
    const node = databaseNode(view, input.nodeId)
    const { columns, rows } = loadTable(view, input.nodeId)
    const filters = (input.filter ?? []).map((f, i) => readFilter(f, columns, `filter.${i}`))
    const sorts = (input.sort ?? []).map((s, i) => ({
      column: columnOrFail(columns, s.column, `sort.${i}.column`).id,
      desc: s.direction === 'desc',
    }))
    const shown = input.columns?.map((ref, i) => columnOrFail(columns, ref, `columns.${i}`)) ?? columns
    const wanted = input.rowIds && new Set(input.rowIds)
    const all = rows.filter((r) => !wanted || wanted.has(r.id))
    const found = sortRows(filterRows(all, columns, filters, input.match), columns, sorts)
    const summaries = (input.summaries ?? []).map((s, i) => {
      const column = columnOrFail(columns, s.column, `summaries.${i}.column`)
      const kinds = summariesOf(column.type)
      if (!kinds.includes(s.kind)) {
        fail.invalid([
          { path: `summaries.${i}.kind`, message: text.database.issues.noSummary(column.name, kinds.join('、')) },
        ])
      }
      return { column: column.name, kind: s.kind, value: summarize(found, column, s.kind) }
    })
    const page = found.slice(input.offset, input.offset + input.limit)
    const next = input.offset + page.length
    return {
      nodeId: node.id,
      title: node.title,
      basis: view.basis(),
      columns: columns.map(columnFacts),
      total: found.length,
      rows: page.map((r) => ({ rowId: r.id, cells: namedCells(r.cells, shown) })),
      nextOffset: next < found.length ? next : null,
      ...(summaries.length ? { summaries } : {}),
    }
  },
})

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
    rows: z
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
      .default([]),
    deletes: z.array(RowIdSchema).max(5000).default([]),
    addOptions: z.boolean().default(false),
    /** The web's: it sends ids it read, and a row or file deleted meanwhile is no reason to refuse the rest. */
    keepMissing: z.boolean().default(false),
  }),
  example: {
    projectId: exampleProject,
    basis: 0,
    nodeId: exampleNode,
    rows: [{ cells: { 名稱: '伏見稻荷大社', 日期: '2026-04-01' } }],
  },
  run(tx, input) {
    databaseNode(tx, input.nodeId)
    return writeRows(tx, input.nodeId, input)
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
    ops: [{ op: 'add', name: '預算', type: 'number' }],
  },
  // Without discard, a change that would lose anything is refused, so there is nothing to keep a point for.
  restorePointBefore: (view, input) => input.discard && losesSomething(view, input.nodeId, input.ops),
  run(tx, input) {
    databaseNode(tx, input.nodeId)
    return changeSchema(tx, input.nodeId, input)
  },
})

/** A stored filter's value: what GivenValue takes, less what no column stores. */
const StoredValue = z
  .union([z.string(), z.number(), z.literal(true), z.array(z.string()).max(limits.options)])
  .refine(short, { message: text.database.issues.filterTooLong })
const byColumn = <V extends z.ZodType>(value: V) => z.record(ColumnRef, value.nullable())

export const setView = defineAction({
  name: 'database.set_view',
  summary: text.database.actions.setView,
  mcp: null,
  scope: 'project',
  effect: 'write',
  role: 'use',
  input: z.object({
    ...target,
    basis: BasisSchema,
    /** Only what changes. Widths and summaries go column by column, null taking one away. */
    config: z.strictObject({
      filters: z
        .array(z.strictObject({ column: ColumnRef, op: z.enum(filterOps), value: StoredValue.optional() }))
        .max(limits.filters)
        .optional(),
      match: z.enum(['all', 'any']).optional(),
      sorts: z
        .array(z.strictObject({ column: ColumnRef, desc: z.boolean() }))
        .max(limits.sorts)
        .optional(),
      hidden: z.array(ColumnRef).max(limits.columns).optional(),
      widths: byColumn(z.number().int().min(40).max(1200)).optional(),
      summaries: byColumn(z.enum(summaryKinds)).optional(),
    }),
  }),
  example: { projectId: exampleProject, basis: 0, nodeId: exampleNode, config: { hidden: [] } },
  run(tx, input) {
    databaseNode(tx, input.nodeId)
    const stored = loadView(tx, input.nodeId)
    const now = viewConfigOf(stored)
    const own = loadColumns(tx, input.nodeId)
    const columns = linkColumns(own, linksOf(tx, input.nodeId, own, []))
    const { widths, summaries, ...rest } = input.config
    // What a deleted column left in the view may be sent again: it is there for when an undo brings it back.
    const known = new Set([...columns.map((c) => c.id), ...Object.values(columnsNamed(now)).flat()])
    for (const [part, ids] of Object.entries(columnsNamed(input.config))) {
      const id = ids.find((x) => !known.has(x))
      if (id !== undefined) {
        const names = columns.map((c) => c.name).join('、')
        fail.invalid([{ path: `config.${part}`, message: text.database.issues.noColumn(id, names) }])
      }
    }
    const merged = ViewConfigSchema.parse({
      ...now,
      ...rest,
      widths: withoutNulls({ ...now.widths, ...widths }),
      summaries: withoutNulls({ ...now.summaries, ...summaries }),
    })
    const whole = JSON.stringify(merged)
    const config =
      whole.length > limits.view
        ? JSON.stringify(fitConfig(viewConfigOf({ ...stored, config: whole }), columns))
        : whole
    if (config.length > limits.view) fail.invalid([{ path: 'config', message: text.database.issues.viewTooBig }])
    tx.put(dbViewsTable, { ...stored, config })
    const log = changeLog()
    log.structure(text.database.describe.view)
    log.write(tx)
    return { saved: true as const }
  },
})

type Settings = { [K in 'filters' | 'sorts']?: readonly { readonly column: string }[] | undefined } & {
  [K in 'widths' | 'summaries']?: { readonly [columnId: string]: unknown } | undefined
} & { hidden?: readonly string[] | undefined }

/** The columns each part of a view names. A null, which takes a width or summary away, names none. */
function columnsNamed({ filters = [], sorts = [], hidden = [], widths = {}, summaries = {} }: Settings) {
  const set = (record: { readonly [columnId: string]: unknown }) =>
    Object.keys(record).filter((id) => record[id] !== null)
  return {
    filters: filters.map((f) => f.column),
    sorts: sorts.map((s) => s.column),
    hidden,
    widths: set(widths),
    summaries: set(summaries),
  }
}

const withoutNulls = <V>(record: { readonly [k: string]: V | null }) =>
  Object.fromEntries(Object.entries(record).filter((e): e is [string, V] => e[1] !== null))

/**
 * What the web keeps on screen: the columns, the view and the rows changed after `since`. `total` and
 * `digest` describe all rows; a reader whose own rows do not add up to them (some were deleted, or a
 * rewind brought back old versions) asks again without `since`.
 */
export const tableRows = defineAction({
  name: 'database.rows',
  summary: text.database.actions.rows,
  mcp: null,
  scope: 'project',
  effect: 'read',
  role: 'view',
  input: z.object({
    ...target,
    since: z.number().int().nonnegative().optional(),
    /** The `mark` of the links the reader has: sent again only when they are others. */
    links: z.string().max(100).optional(),
  }),
  example: { projectId: exampleProject, nodeId: exampleNode },
  run(view, input) {
    databaseNode(view, input.nodeId)
    const basis = view.basis()
    const columns = loadColumns(view, input.nodeId)
    const state = linksState(view, input.nodeId, columns)
    const [shape, content] = input.links?.split('.') ?? []
    if (
      input.since !== undefined &&
      (input.links === undefined ? !state.any : shape === state.shape) &&
      Math.max(view.changedAt(input.nodeId), state.changedAt) <= input.since
    ) {
      return { basis, unchanged: true as const }
    }
    const rows = loadRows(view, input.nodeId)
    const links = linksOf(view, input.nodeId, columns, rows)
    const now = state.any ? Bun.hash(JSON.stringify(links)).toString(36) : '0'
    const since = input.since ?? -1
    return {
      basis,
      unchanged: false as const,
      columns: columns.map(({ pos: _, ...c }) => c),
      links: { mark: `${state.shape}.${now}`, ...(content === now && shape === state.shape ? {} : { now: links }) },
      config: fitConfig(viewConfigOf(loadView(view, input.nodeId)), linkColumns(columns, links)),
      rows: rows.filter((r) => r.rev > since),
      total: rows.length,
      digest: digestOf(rows.map((r) => [r.id, r.rev])),
    }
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
  example: { projectId: exampleProject, nodeId: exampleNode, query: '清水' },
  run(view, input) {
    databaseNode(view, input.nodeId)
    if (input.named) {
      const names = new Set(input.named.map((n) => fold(n.trim())))
      const rows = rowRefs(view, input.nodeId, null).filter((r) => names.has(fold(r.name.trim())))
      return { rows: rows.map((r) => ({ ...r, hint: '' })), total: rows.length }
    }
    const words = fold(input.query).split(/\s+/).filter(Boolean)
    const names = new Map(rowRefs(view, input.nodeId, null).map((r) => [r.id, r]))
    const found = loadRows(view, input.nodeId).filter((r) => {
      const name = fold(names.get(r.id)?.name ?? '')
      return words.every((w) => name.includes(w))
    })
    const rest = loadColumns(view, input.nodeId).slice(1)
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
