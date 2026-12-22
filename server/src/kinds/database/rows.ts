/** Writing rows: which column a value is for, what the value means there, and where the row goes. */
import type { WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { type NodeId, ulid } from '../../core/ids'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { loadColumns, loadRows, putColumn, putRow, type StoredColumn } from './load'
import {
  type Cells,
  type CellValue,
  type Column,
  limits,
  nextColor,
  type Option,
  optionNamed,
  readCell,
  splitNames,
  type TableRow,
  withCells,
} from './model'
import { byPos, keysAt } from './positions'
import { cellsOf, dbColumnsTable, dbRowsTable } from './tables'

export type RowWrite = {
  readonly rowId?: string | undefined
  readonly create?: boolean | undefined
  readonly after?: string | null | undefined
  readonly cells?: { readonly [column: string]: unknown } | undefined
}

/** By id, by exact name, then ignoring case and width. */
export function findColumn<C extends Column>(columns: readonly C[], ref: string): C | undefined {
  const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase()
  return (
    columns.find((c) => c.id === ref) ??
    columns.find((c) => c.name === ref) ??
    columns.find((c) => fold(c.name) === fold(ref))
  )
}

export function columnOrFail<C extends Column>(columns: readonly C[], ref: string, path: string): C {
  const names = columns.map((c) => c.name).join('、')
  return findColumn(columns, ref) ?? fail.invalid([{ path, message: text.database.issues.noColumn(ref, names) }])
}

/** Says what was wrong with a value and what would be right. */
export function readOrFail(raw: unknown, column: Column, path: string): CellValue | null {
  const r = readCell(raw, column)
  if (r.ok) return r.value
  const t = text.database.issues
  const message =
    r.reason === 'option'
      ? t.noOption(column.name, r.got, column.options.map((o) => o.name).join('、'))
      : r.reason === 'tooLong'
        ? t.tooLong(column.name)
        : t.badValue[column.type](column.name, r.got)
  return fail.invalid([{ path, message }])
}

export const newOptionId = () => `opt_${ulid()}`

export function withOptions(options: readonly Option[], names: readonly string[], path: string): readonly Option[] {
  const next = [...options]
  for (const name of names) {
    const trimmed = name.trim()
    if (trimmed === '' || next.some((o) => o.name === trimmed)) continue
    if (trimmed.length > limits.name || next.length >= limits.options) {
      fail.invalid([{ path, message: text.database.issues.optionLimit }])
    }
    next.push({ id: newOptionId(), name: trimmed, color: nextColor(next) })
  }
  return next
}

/**
 * Where rows go among the others. Reading every row's place is only needed when something is added or
 * moved, so a cell edit does not pay for it.
 */
function placer(tx: WriteTx, nodeId: NodeId) {
  let order: { id: string; pos: string }[] | null = null
  const all = () => {
    order ??= loadRows(tx, nodeId).map(({ id, pos }) => ({ id, pos }))
    return order
  }
  return {
    /** Positions for `ids` in a row after `anchor` (null: first; undefined: last). */
    place(ids: readonly string[], anchor: string | null | undefined, path: string): string[] {
      const moving = new Set(ids)
      const rest = all().filter((r) => !moving.has(r.id))
      const at = anchor === undefined ? rest.length : rest.findIndex((r) => r.id === anchor) + 1
      if (typeof anchor === 'string' && at === 0) {
        fail.invalid([{ path, message: text.database.issues.noRow(anchor) }])
      }
      const [first] = ids
      const now = all().findIndex((r) => r.id === first)
      // Already right there: a repeated request changes nothing.
      if (ids.length === 1 && now !== -1 && now === at && anchor !== undefined) return [all()[now]?.pos ?? '']
      const keys = keysAt(rest, at, ids.length)
      order = [...rest, ...ids.map((id, i) => ({ id, pos: keys[i] ?? '' }))].sort(byPos)
      return keys
    },
  }
}

export function writeRows(
  tx: WriteTx,
  nodeId: NodeId,
  input: { rows: readonly RowWrite[]; deletes: readonly string[]; addOptions: boolean },
) {
  const log = changeLog()
  const columns = loadColumns(tx, nodeId)
  const depended = new Set<string>()
  const widened = new Set<string>()

  const columnFor = (ref: string, path: string): StoredColumn => {
    const column = columnOrFail(columns, ref, path)
    if (!depended.has(column.id)) {
      depended.add(column.id)
      tx.depend(dbColumnsTable, { node_id: nodeId, column_id: column.id })
    }
    return column
  }
  /** Adds the options a value names that its column does not have yet. */
  const withMissingOptions = (column: StoredColumn, raw: unknown, path: string): StoredColumn => {
    if (!input.addOptions || (column.type !== 'select' && column.type !== 'multi')) return column
    if (typeof raw === 'string' && optionNamed(column.options, raw)) return column
    const names =
      typeof raw === 'string' ? (column.type === 'multi' ? splitNames(raw) : [raw]) : Array.isArray(raw) ? raw : []
    const missing = names.filter((n): n is string => typeof n === 'string' && !optionNamed(column.options, n))
    if (missing.length === 0) return column
    const next = { ...column, options: withOptions(column.options, missing, path) }
    columns[columns.indexOf(column)] = next
    widened.add(next.id)
    return next
  }
  const patchOf = (cells: RowWrite['cells'], path: string) => {
    const patch: Record<string, CellValue | null> = {}
    for (const [ref, raw] of Object.entries(cells ?? {})) {
      const at = `${path}.cells.${ref}`
      const column = withMissingOptions(columnFor(ref, at), raw, at)
      if (column.id in patch) fail.invalid([{ path: at, message: text.database.issues.sameColumnTwice(column.name) }])
      patch[column.id] = readOrFail(raw, column, at)
    }
    return patch
  }

  type Item = { id: string; before: TableRow | null; cells: Cells; places: boolean; after: RowWrite['after'] }
  const seen = new Set<string>()
  const items = input.rows.map((r, n): Item => {
    const path = `rows.${n}`
    const id = r.rowId ?? `row_${ulid()}`
    if (seen.has(id)) fail.invalid([{ path: `${path}.rowId`, message: text.database.issues.sameRowTwice(id) }])
    seen.add(id)
    const stored = r.rowId === undefined ? null : tx.get(dbRowsTable, { node_id: nodeId, row_id: id })
    if (!stored && r.rowId !== undefined && !r.create) {
      fail.invalid([{ path: `${path}.rowId`, message: text.database.issues.noRow(id) }])
    }
    const before = stored ? { id, pos: stored.pos, cells: cellsOf(stored) } : null
    const cells = withCells(before?.cells ?? {}, patchOf(r.cells, path))
    return { id, before, cells, places: !before || r.after !== undefined, after: r.after }
  })
  // Options first, so each row is checked against columns that already have what it uses.
  for (const c of columns) if (widened.has(c.id)) putColumn(tx, nodeId, c)

  const { place } = placer(tx, nodeId)
  for (let i = 0; i < items.length; ) {
    const head = items[i]
    if (!head) break
    // Rows given together for one place keep the order they were given in.
    let end = i + 1
    while (head.places && items[end]?.places && items[end]?.after === head.after) end++
    const run = items.slice(i, end)
    const keys = head.places
      ? place(
          run.map((r) => r.id),
          head.after,
          `rows.${i}.after`,
        )
      : [head.before?.pos ?? '']
    for (const [k, item] of run.entries()) {
      putRow(tx, nodeId, { id: item.id, pos: keys[k] ?? '', cells: item.cells })
      if (item.before) log.changed(item.before.cells, item.cells, columns)
      else log.added(item.cells, columns)
    }
    i = end
  }

  for (const [n, id] of input.deletes.entries()) {
    const row = tx.get(dbRowsTable, { node_id: nodeId, row_id: id })
    if (!row) return fail.invalid([{ path: `deletes.${n}`, message: text.database.issues.noRow(id) }])
    log.removed(cellsOf(row), columns)
    tx.del(dbRowsTable, { node_id: nodeId, row_id: id })
  }
  if (items.some((x) => JSON.stringify(x.cells).length > (x.before ? JSON.stringify(x.before.cells).length : 0))) {
    const stored = tx.list(dbRowsTable, { node_id: nodeId })
    const tooBig = stored.length > limits.rows || stored.reduce((sum, r) => sum + r.cells.length, 0) > limits.size
    if (tooBig) fail.invalid([{ path: 'rows', message: text.database.issues.tooBig }])
  }
  log.write(tx)
  return {
    nodeId,
    rows: items.map((x) => ({ rowId: x.id, created: x.before === null })),
    deleted: input.deletes.length,
  }
}
