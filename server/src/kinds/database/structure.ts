/** Changing the columns, and what that does to the values already in them. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { say, typeName } from '../../core/saying'
import { z } from '../../core/schema'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { newColumnId, newOptionId } from './ids'
import { linkReader, linksOf, relationTarget, withRefs } from './links'
import { countRows, type DbTable, listRows, loadColumns, putColumn, putRow, type StoredColumn } from './load'
import {
  type Cells,
  type CellValue,
  type Column,
  canRequire,
  cellText,
  columnTypes,
  convertCell,
  fold,
  idsOf,
  limits,
  linkColumns,
  nextColor,
  type Option,
  optionColors,
  optionNamed,
  splitNames,
  weightOf,
} from './model'
import { byPos, keysAt } from './positions'
import { columnOrFail, withOptions } from './rows'
import { cellsOf, dbColumnsTable } from './tables'

const ColumnRef = z.string().min(1).max(limits.name)
const Name = z.string().trim().min(1).max(limits.name)
const OptionName = z.string().trim().min(1).max(limits.name)
/** Null: first. Left out: last. */
const After = ColumnRef.nullable().optional()
/** Of a relation: the table it points at, by name or id, and its database by title or node id where that is another one. */
const Target = {
  database: z.string().trim().min(1).max(200).optional(),
  table: Name.optional(),
}

/** A column as it is asked for, in a table that exists or one being made. */
export const NewColumnSchema = z.strictObject({
  name: Name,
  type: z.enum(columnTypes),
  options: z.array(OptionName).max(limits.options).optional(),
  required: z.boolean().optional(),
  ...Target,
})
export type NewColumn = z.infer<typeof NewColumnSchema>

export const ColumnOpSchema = z.discriminatedUnion('op', [
  NewColumnSchema.extend({ op: z.literal('add'), after: After }),
  z.strictObject({ op: z.literal('rename'), column: ColumnRef, name: Name }),
  z.strictObject({
    op: z.literal('retype'),
    column: ColumnRef,
    type: z.enum(columnTypes),
    options: z.array(OptionName).max(limits.options).optional(),
    ...Target,
  }),
  z.strictObject({
    op: z.literal('add_options'),
    column: ColumnRef,
    options: z.array(OptionName).min(1).max(limits.options),
  }),
  z.strictObject({
    op: z.literal('set_options'),
    column: ColumnRef,
    /** `from`: the option's name or id until now. Without it, an option of this name is kept. */
    options: z
      .array(z.strictObject({ name: OptionName, from: z.string().optional(), color: z.enum(optionColors).optional() }))
      .max(limits.options),
  }),
  z.strictObject({ op: z.literal('set_required'), column: ColumnRef, required: z.boolean() }),
  z.strictObject({ op: z.literal('move'), column: ColumnRef, after: ColumnRef.nullable() }),
  z.strictObject({ op: z.literal('delete'), column: ColumnRef }),
])
export type ColumnOp = z.infer<typeof ColumnOpSchema>

/** Ops that may throw values away; a restore point is made before them. */
export const mayLose = (op: ColumnOp) => op.op === 'delete' || op.op === 'retype' || op.op === 'set_options'

/** What an op does to the values of its column. `lost` values cannot be kept, `rewritten` ones read differently after. */
type Effect = {
  readonly column: string
  readonly op: ColumnOp['op']
  readonly filled: number
  readonly rewritten: number
  readonly lost: number
  /** A few of the lost ones, as text. */
  readonly samples: readonly string[]
}

/**
 * A row while the ops go over it: `cells` is `was` until something changes, then a copy the ops share,
 * since a hundred of them may each change one cell of it. `size`: what it takes up of `limits.size`,
 * give or take a comma.
 */
type WorkingRow = {
  readonly id: string
  readonly pos: string
  readonly was: Cells
  cells: { [columnId: string]: CellValue }
  size: number
}

const sizeIn = (value: CellValue | null) => (value === null ? 0 : JSON.stringify(value).length)

function only(cells: Cells, ids: readonly string[]): Cells {
  const some: Record<string, CellValue> = {}
  for (const id of ids) {
    const value = cells[id]
    if (value !== undefined) some[id] = value
  }
  return some
}

const sizeOf = (rows: readonly WorkingRow[]) => rows.reduce((sum, r) => sum + r.size, 0)

const workingRows = (tx: WriteTx, table: DbTable): WorkingRow[] =>
  listRows(tx, table)
    .map((r) => ({ id: r.row_id, pos: r.pos, was: cellsOf(r), size: weightOf(r).size }))
    .map((r) => ({ ...r, cells: r.was }))
    .sort(byPos)

const isChoice = (c: Pick<Column, 'type'>) => c.type === 'select' || c.type === 'multi'

/** The options a column turned into select or multi starts with: the ones asked for, then the values it holds. */
function optionsFor(
  op: { options?: string[] | undefined },
  to: 'select' | 'multi',
  from: Column,
  rows: readonly WorkingRow[],
) {
  const asked = withOptions(isChoice(from) ? from.options : [], op.options ?? [], 'options')
  if (isChoice(from)) return asked
  const next = [...asked]
  const known = new Set(asked.map((o) => fold(o.name)))
  for (const r of rows) {
    const value = r.cells[from.id]
    if (value === undefined) continue
    const words = cellText(value, from)
    for (const name of to === 'multi' ? splitNames(words) : [words.trim()]) {
      if (next.length >= limits.options) return next
      if (name.length > limits.name || known.has(fold(name))) continue
      known.add(fold(name))
      next.push({ id: newOptionId(), name, color: nextColor(next) })
    }
  }
  return next
}

/** Replaces the option list, keeping an option's id when it is only renamed, moved or recoloured. */
function replaceOptions(column: Column, wanted: Extract<ColumnOp, { op: 'set_options' }>['options'], path: string) {
  const used = new Set<string>()
  const next: Option[] = []
  for (const [i, w] of wanted.entries()) {
    const old = optionNamed(column.options, w.from ?? w.name)
    if (w.from !== undefined && !old) {
      const names = text.joins.list(column.options.map((o) => o.name))
      fail.invalid([{ path: `${path}.${i}.from`, message: text.database.issues.noOption(column.name, w.from, names) }])
    }
    if (next.some((o) => o.name === w.name) || (old && used.has(old.id))) {
      fail.invalid([{ path: `${path}.${i}`, message: text.database.issues.sameOption(w.name) }])
    }
    if (old) used.add(old.id)
    next.push({ id: old?.id ?? newOptionId(), name: w.name, color: w.color ?? old?.color ?? nextColor(next) })
  }
  return next
}

/** What a new column is, apart from its place. */
export function columnFrom(tx: WriteTx, table: Pick<DbTable, 'nodeId'>, asked: NewColumn, path: string): Column {
  if (asked.options?.length && !isChoice(asked)) {
    fail.invalid([{ path: `${path}.options`, message: text.database.issues.optionsOnlyInChoice }])
  }
  if (asked.required && !canRequire(asked.type)) {
    fail.invalid([{ path: `${path}.required`, message: text.database.issues.neverRequired }])
  }
  return {
    id: newColumnId(),
    name: asked.name,
    type: asked.type,
    options: withOptions([], asked.options ?? [], `${path}.options`),
    ...(asked.required ? { required: true } : {}),
    ...targetFor(tx, table, asked, path),
  }
}

function targetFor(
  tx: WriteTx,
  from: Pick<DbTable, 'nodeId'>,
  asked: Pick<NewColumn, 'type' | 'database' | 'table'>,
  path: string,
): Pick<Column, 'target'> {
  if (asked.type === 'relation') return { target: relationTarget(tx, from.nodeId, asked, path).id }
  if (asked.database || asked.table) {
    fail.invalid([
      { path: `${path}.${asked.table ? 'table' : 'database'}`, message: text.database.issues.targetOnlyInRelation },
    ])
  }
  return {}
}

export function changeSchema(tx: WriteTx, table: DbTable, input: { ops: readonly ColumnOp[]; discard: boolean }) {
  const t = text.database
  const { nodeId } = table
  const log = changeLog(table.name)
  const effects: Effect[] = []
  let columns = loadColumns(tx, table)
  const rewrites = input.ops.filter(mayLose).length
  const total = rewrites > 1 ? countRows(tx, table) : 0
  if (total * rewrites > limits.rewrites) {
    fail.invalid([{ path: 'ops', message: t.issues.tooManyRewrites(total, Math.floor(limits.rewrites / total)) }])
  }
  // Every op goes over the values in memory; what comes out of all of them is written once.
  const rows = rewrites > 0 ? workingRows(tx, table) : []
  const room = Math.max(limits.size, sizeOf(rows))
  let work = 0

  const save = (c: StoredColumn) => {
    columns = [...columns.filter((x) => x.id !== c.id), c].sort(byPos)
    putColumn(tx, table, c)
  }
  const freeName = (name: string, path: string, self?: string) => {
    if (columns.some((c) => c.id !== self && c.name === name)) {
      fail.invalid([{ path, message: t.issues.nameTaken(name) }])
    }
  }
  const place = (after: string | null | undefined, moving: string | null, path: string): string => {
    const rest = columns.filter((c) => c.id !== moving)
    const at =
      after === undefined
        ? rest.length
        : after === null
          ? 0
          : rest.indexOf(columnOrFail(tx, nodeId, rest, after, path)) + 1
    return keysAt(rest, at, 1).join('')
  }

  /** Rewrites one column's values with `turn`, counting what each becomes. */
  const rewrite = (
    op: ColumnOp['op'],
    was: Column,
    become: Column | null,
    turn: (value: CellValue, from: Column, to: Column | null) => { value: CellValue | null; lost: boolean },
  ) => {
    const from = withRefs(tx, was, rows)
    const to = become && linkReader(tx, nodeId).for(become)
    const count = { filled: 0, rewritten: 0, lost: 0 }
    const samples: string[] = []
    let size = 0
    const seen = [from.id, ...columns.slice(0, 1).map((c) => c.id)]
    for (const r of rows) {
      const value = r.cells[from.id]
      if (value === undefined) {
        size += r.size
        continue
      }
      count.filled++
      const next = turn(value, from, to)
      const words = cellText(value, from)
      if (next.lost) {
        count.lost++
        if (samples.length < 3 && !samples.includes(words)) samples.push(words.slice(0, 40))
      } else if (to && cellText(next.value ?? undefined, to) !== words) count.rewritten++
      const before = only(r.cells, seen)
      if (r.cells === r.was) r.cells = { ...r.was }
      if (next.value === null) delete r.cells[from.id]
      else r.cells[from.id] = next.value
      if (next.lost || op === 'retype') {
        log.changed(before, only(r.cells, seen), [from], { to: [to ?? from], title: columns[0] })
      }
      const [had, has] = [sizeIn(value), sizeIn(next.value)]
      r.size += has - had
      size += r.size
      // Room for every value once: only the same long values going back and forth come to more.
      work += had + has
      if (work > 2 * room) fail.invalid([{ path: 'ops', message: t.issues.rewritesTooLong }])
      // Said as soon as it is certain: two-letter names each become an option id of thirty.
      if (size > room) fail.invalid([{ path: 'ops', message: t.issues.tooBig }])
    }
    effects.push({ column: from.name, op, ...count, samples })
  }

  for (const [n, op] of input.ops.entries()) {
    const path = `ops.${n}`
    if (op.op === 'add') {
      freeName(op.name, `${path}.name`)
      if (columns.length >= limits.columns) fail.invalid([{ path, message: t.issues.columnLimit }])
      save({ ...columnFrom(tx, table, op, path), pos: place(op.after, null, `${path}.after`) })
      log.structure(say('database', 'add', op.name, typeName(op.type)))
      continue
    }

    const column = columnOrFail(tx, nodeId, columns, op.column, `${path}.column`)
    tx.depend(dbColumnsTable, { node_id: nodeId, column_id: column.id })
    switch (op.op) {
      case 'rename':
        freeName(op.name, `${path}.name`, column.id)
        if (op.name === column.name) break
        save({ ...column, name: op.name })
        log.structure(say('database', 'rename', column.name, op.name))
        break
      case 'move':
        if (op.after === column.id || op.after === column.name) break
        save({ ...column, pos: place(op.after, column.id, `${path}.after`) })
        log.structure(say('database', 'move', column.name))
        break
      case 'retype': {
        const to = targetFor(tx, table, op, path)
        if (op.type === column.type && to.target === column.target) break
        const choice = op.type === 'select' || op.type === 'multi'
        if (op.options?.length && !choice) {
          fail.invalid([{ path: `${path}.options`, message: t.issues.optionsOnlyInChoice }])
        }
        const options =
          op.type === 'select' || op.type === 'multi' ? optionsFor(op, op.type, withRefs(tx, column, rows), rows) : []
        const { target: _, required, ...rest } = column
        const kept = required && canRequire(op.type) ? { required } : {}
        const next = { ...rest, type: op.type, options, ...to, ...kept }
        rewrite('retype', column, next, (value, from, to) => convertCell(value, from, to ?? from))
        save(next)
        log.structure(say('database', 'retype', column.name, typeName(column.type), typeName(op.type)))
        break
      }
      case 'set_required': {
        if (op.required && !canRequire(column.type)) {
          fail.invalid([{ path: `${path}.column`, message: t.issues.neverRequired }])
        }
        if (op.required === (column.required ?? false)) break
        const { required: _, ...rest } = column
        save(op.required ? { ...rest, required: true } : rest)
        log.structure(say('database', op.required ? 'require' : 'unrequire', column.name))
        break
      }
      case 'add_options':
      case 'set_options': {
        if (!isChoice(column)) fail.invalid([{ path: `${path}.column`, message: t.issues.optionsOnlyInChoice }])
        const options =
          op.op === 'add_options'
            ? withOptions(column.options, op.options, `${path}.options`)
            : replaceOptions(column, op.options, `${path}.options`)
        const next = { ...column, options }
        const left = new Set(options.map((o) => o.id))
        const gone = new Set(column.options.filter((o) => !left.has(o.id)).map((o) => o.id))
        if (gone.size > 0) {
          rewrite('set_options', column, null, (value) => {
            const ids = idsOf(value)
            const keep = ids.filter((id) => !gone.has(id))
            if (keep.length === ids.length) return { value, lost: false }
            return { value: column.type === 'multi' && keep.length ? keep : null, lost: true }
          })
        }
        if (JSON.stringify(options) === JSON.stringify(column.options)) break
        save(next)
        log.structure(say('database', 'options', column.name))
        break
      }
      case 'delete':
        if (columns.length === 1) fail.invalid([{ path, message: t.issues.lastColumn }])
        rewrite('delete', column, null, () => ({ value: null, lost: true }))
        columns = columns.filter((c) => c.id !== column.id)
        tx.del(dbColumnsTable, { node_id: nodeId, column_id: column.id })
        log.structure(say('database', 'remove', column.name))
        break
    }
  }

  const losing = effects.filter((e) => e.lost > 0)
  if (losing.length > 0 && !input.discard) {
    fail.invalid(losing.map((e) => ({ path: 'discard', message: t.issues.wouldLose(e.column, e.lost, e.samples) })))
  }
  for (const r of rows) if (r.cells !== r.was) putRow(tx, table, r)
  log.write(tx)
  return {
    nodeId,
    tableId: table.id,
    columns: linkColumns(columns, linksOf(tx, table, columns, [])).map(columnFacts),
    effects,
  }
}

export const columnFacts = (c: Column) => ({
  id: c.id,
  name: c.name,
  type: c.type,
  ...(isChoice(c) ? { options: c.options.map((o) => o.name) } : {}),
  ...(c.required ? { required: true } : {}),
  // null: deleted, or out of the reader's sight. The id of what it was is left out along with the title.
  ...(c.type === 'relation'
    ? {
        database: c.to ? { nodeId: c.to.node, title: c.to.database, table: c.to.table, tableId: c.target ?? '' } : null,
      }
    : {}),
  ...(c.inverseOf ? { readOnly: true, writeTo: c.inverseOf.name } : {}),
})

/** Whether these ops can take something out of the table as it is now. */
export const losesSomething = (view: ReadView, nodeId: NodeId, ops: readonly ColumnOp[]): boolean =>
  view.findNode(nodeId)?.kind === 'database' && ops.some(mayLose)
