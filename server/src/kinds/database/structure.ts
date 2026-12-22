/** Changing the columns, and what that does to the values already in them. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { type NodeId, ulid } from '../../core/ids'
import { z } from '../../core/schema'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { ensureInit, type LoadedRow, loadColumns, loadRows, putColumn, putRow, type StoredColumn } from './load'
import {
  type CellValue,
  type Column,
  cellText,
  columnTypes,
  convertCell,
  idsOf,
  limits,
  nextColor,
  type Option,
  optionColors,
  optionNamed,
  splitNames,
  withCells,
} from './model'
import { byPos, keysAt } from './positions'
import { columnOrFail, newOptionId, withOptions } from './rows'
import { dbColumnsTable } from './tables'

const ColumnRef = z.string().min(1).max(limits.name)
const Name = z.string().trim().min(1).max(limits.name)
const OptionName = z.string().trim().min(1).max(limits.name)
/** Null: first. Left out: last. */
const After = ColumnRef.nullable().optional()

export const ColumnOpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('add'),
    name: Name,
    type: z.enum(columnTypes),
    options: z.array(OptionName).max(limits.options).optional(),
    after: After,
  }),
  z.strictObject({ op: z.literal('rename'), column: ColumnRef, name: Name }),
  z.strictObject({
    op: z.literal('retype'),
    column: ColumnRef,
    type: z.enum(columnTypes),
    options: z.array(OptionName).max(limits.options).optional(),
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

const isChoice = (c: Column) => c.type === 'select' || c.type === 'multi'

/** The options a column turned into select or multi starts with: the ones asked for, then the values it holds. */
function optionsFor(
  op: { options?: string[] | undefined },
  to: 'select' | 'multi',
  from: Column,
  rows: readonly LoadedRow[],
) {
  const asked = withOptions(isChoice(from) ? from.options : [], op.options ?? [], 'options')
  if (isChoice(from)) return asked
  const next = [...asked]
  for (const r of rows) {
    const value = r.cells[from.id]
    if (value === undefined) continue
    const words = cellText(value, from)
    for (const name of to === 'multi' ? splitNames(words) : [words.trim()]) {
      const fits = name.length <= limits.name && next.length < limits.options
      if (fits && !optionNamed(next, name)) next.push({ id: newOptionId(), name, color: nextColor(next) })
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
      const names = column.options.map((o) => o.name).join('、')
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

export function changeSchema(tx: WriteTx, nodeId: NodeId, input: { ops: readonly ColumnOp[]; discard: boolean }) {
  ensureInit(tx, nodeId)
  const t = text.database
  const log = changeLog()
  const effects: Effect[] = []
  let columns = loadColumns(tx, nodeId)
  let rows: LoadedRow[] | null = null
  const allRows = () => {
    rows ??= loadRows(tx, nodeId)
    return rows
  }

  const save = (c: StoredColumn) => {
    columns = [...columns.filter((x) => x.id !== c.id), c].sort(byPos)
    putColumn(tx, nodeId, c)
  }
  const freeName = (name: string, path: string, self?: string) => {
    if (columns.some((c) => c.id !== self && c.name === name)) {
      fail.invalid([{ path, message: t.issues.nameTaken(name) }])
    }
  }
  const place = (after: string | null | undefined, moving: string | null, path: string): string => {
    const rest = columns.filter((c) => c.id !== moving)
    const at =
      after === undefined ? rest.length : after === null ? 0 : rest.indexOf(columnOrFail(rest, after, path)) + 1
    return keysAt(rest, at, 1).join('')
  }

  /** Rewrites one column's values with `turn`, counting what each becomes. */
  const rewrite = (
    op: ColumnOp['op'],
    from: Column,
    to: Column | null,
    turn: (value: CellValue) => { value: CellValue | null; lost: boolean },
  ) => {
    const count = { filled: 0, rewritten: 0, lost: 0 }
    const samples: string[] = []
    rows = allRows().map((r) => {
      const value = r.cells[from.id]
      if (value === undefined) return r
      count.filled++
      const next = turn(value)
      const was = cellText(value, from)
      if (next.lost) {
        count.lost++
        if (samples.length < 3 && !samples.includes(was)) samples.push(was.slice(0, 40))
      } else if (to && cellText(next.value ?? undefined, to) !== was) count.rewritten++
      const cells = withCells(r.cells, { [from.id]: next.value })
      putRow(tx, nodeId, { ...r, cells })
      if (next.lost || op === 'retype') log.changed(r.cells, cells, [from], { to: [to ?? from], title: columns[0] })
      return { ...r, cells }
    })
    effects.push({ column: from.name, op, ...count, samples })
  }

  for (const [n, op] of input.ops.entries()) {
    const path = `ops.${n}`
    if (op.op === 'add') {
      freeName(op.name, `${path}.name`)
      if (columns.length >= limits.columns) fail.invalid([{ path, message: t.issues.columnLimit }])
      const choice = op.type === 'select' || op.type === 'multi'
      if (op.options?.length && !choice)
        fail.invalid([{ path: `${path}.options`, message: t.issues.optionsOnlyInChoice }])
      save({
        id: `col_${ulid()}`,
        name: op.name,
        type: op.type,
        options: withOptions([], op.options ?? [], `${path}.options`),
        pos: place(op.after, null, `${path}.after`),
      })
      log.structure(t.describe.add(op.name, t.types[op.type]))
      continue
    }

    const column = columnOrFail(columns, op.column, `${path}.column`)
    tx.depend(dbColumnsTable, { node_id: nodeId, column_id: column.id })
    switch (op.op) {
      case 'rename':
        freeName(op.name, `${path}.name`, column.id)
        if (op.name === column.name) break
        save({ ...column, name: op.name })
        log.structure(t.describe.rename(column.name, op.name))
        break
      case 'move':
        if (op.after === column.id || op.after === column.name) break
        save({ ...column, pos: place(op.after, column.id, `${path}.after`) })
        log.structure(t.describe.move(column.name))
        break
      case 'retype': {
        if (op.type === column.type) break
        const choice = op.type === 'select' || op.type === 'multi'
        if (op.options?.length && !choice) {
          fail.invalid([{ path: `${path}.options`, message: t.issues.optionsOnlyInChoice }])
        }
        const options = op.type === 'select' || op.type === 'multi' ? optionsFor(op, op.type, column, allRows()) : []
        const next = { ...column, type: op.type, options }
        rewrite('retype', column, next, (value) => convertCell(value, column, next))
        save(next)
        log.structure(t.describe.retype(column.name, t.types[column.type], t.types[op.type]))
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
        log.structure(t.describe.options(column.name))
        break
      }
      case 'delete':
        if (columns.length === 1) fail.invalid([{ path, message: t.issues.lastColumn }])
        rewrite('delete', column, null, () => ({ value: null, lost: true }))
        columns = columns.filter((c) => c.id !== column.id)
        tx.del(dbColumnsTable, { node_id: nodeId, column_id: column.id })
        log.structure(t.describe.remove(column.name))
        break
    }
  }

  const losing = effects.filter((e) => e.lost > 0)
  if (losing.length > 0 && !input.discard) {
    fail.invalid(losing.map((e) => ({ path: 'discard', message: t.issues.wouldLose(e.column, e.lost, e.samples) })))
  }
  log.write(tx)
  return { nodeId, columns: columns.map(columnFacts), effects }
}

export const columnFacts = (c: Column) => ({
  id: c.id,
  name: c.name,
  type: c.type,
  ...(isChoice(c) ? { options: c.options.map((o) => o.name) } : {}),
})

/** Whether these ops can take something out of the table as it is now. */
export function losesSomething(view: ReadView, nodeId: NodeId, ops: readonly ColumnOp[]): boolean {
  return view.findNode(nodeId)?.kind === 'database' && ops.some(mayLose)
}
