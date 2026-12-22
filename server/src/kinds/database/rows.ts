/** Writing rows: which column a value is for, what the value means there, and where the row goes. */
import type { WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import { type NodeId, ulid } from '../../core/ids'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { loadColumns, putColumn, putRow, type StoredColumn } from './load'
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
import { byPos, keysBetween } from './positions'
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
  const folded = fold(ref)
  return (
    columns.find((c) => c.id === ref) ??
    columns.find((c) => c.name === ref) ??
    columns.find((c) => fold(c.name) === folded)
  )
}

export function columnOrFail<C extends Column>(columns: readonly C[], ref: string, path: string): C {
  const column = findColumn(columns, ref)
  if (column) return column
  const names = columns.map((c) => c.name).join('、')
  return fail.invalid([{ path, message: text.database.issues.noColumn(ref, names) }])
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

/** One row's place, or with no `pos` the edge: before the first row and after the last one. */
class Place {
  before: Place = this
  after: Place = this
  constructor(readonly pos: string | null) {}
}

/**
 * Where rows go among the others: the rows as a linked list, so putting a thousand of them each
 * somewhere else walks the table once. Reading every row's place is only needed when something is
 * added or moved, so a cell edit does not pay for it.
 */
function placer(tx: WriteTx, nodeId: NodeId) {
  const places = new Map<string, Place>()
  let edge: Place | null = null
  const link = (id: string, pos: string, before: Place) => {
    const place = new Place(pos)
    place.before = before
    place.after = before.after
    before.after.before = place
    before.after = place
    places.set(id, place)
    return place
  }
  const load = (): Place => {
    if (edge) return edge
    edge = new Place(null)
    const rows = tx.list(dbRowsTable, { node_id: nodeId }).map((r) => ({ id: r.row_id, pos: r.pos }))
    for (const r of rows.sort(byPos)) link(r.id, r.pos, edge.before)
    return edge
  }
  return {
    /** Positions for `ids` in a row after `anchor` (null: first; undefined: last). */
    place(ids: readonly string[], anchor: string | null | undefined, path: string): readonly string[] {
      const start = load()
      const find = () => (anchor === undefined ? start.before : anchor === null ? start : places.get(anchor))
      const [only] = ids.length === 1 ? ids : []
      const now = only === undefined ? undefined : places.get(only)
      // Already right there: a repeated request changes nothing.
      if (now?.pos && anchor !== undefined && now.before === find()) return [now.pos]
      for (const id of ids) {
        const old = places.get(id)
        if (!old) continue
        old.before.after = old.after
        old.after.before = old.before
        places.delete(id)
      }
      let at = find() ?? fail.invalid([{ path, message: text.database.issues.noRow(anchor ?? '') }])
      const { pos } = at
      // An undo can bring back a place that was given out again meanwhile: go behind all rows sharing it.
      while (pos !== null && at.after.pos !== null && at.after.pos <= pos) at = at.after
      const keys = keysBetween(pos, at.after.pos, ids.length)
      for (const [i, id] of ids.entries()) at = link(id, keys[i] ?? '', at)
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

  const named = new Map<string, number>()
  const columnFor = (ref: string, path: string): StoredColumn => {
    const at = named.get(ref)
    const column = (at === undefined ? undefined : columns[at]) ?? columnOrFail(columns, ref, path)
    named.set(ref, at ?? columns.indexOf(column))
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

  type Item = {
    id: string
    before: TableRow | null
    cells: Cells
    /** Characters stored for this row until now and from now on. */
    size: { was: number; is: number }
    places: boolean
    after: RowWrite['after']
  }
  let touched = 0
  /** Every character of a row whose content changes goes out of the search index and into it again. */
  const touch = (characters: number, path: string) => {
    touched += characters
    if (touched > limits.write) fail.invalid([{ path, message: text.database.issues.tooMuchAtOnce }])
  }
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
    const now = JSON.stringify(cells)
    const size = { was: stored?.cells.length ?? 0, is: now.length }
    if (now !== stored?.cells) touch(size.was + size.is, path)
    return { id, before, cells, size, places: !before || r.after !== undefined, after: r.after }
  })
  const added = items.filter((x) => !x.before).length
  if (added > 0 && tx.countOf(dbRowsTable, nodeId) + added - input.deletes.length > limits.rows) {
    fail.invalid([{ path: 'rows', message: text.database.issues.tooBig }])
  }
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
    touch(row.cells.length, `deletes.${n}`)
    log.removed(cellsOf(row), columns)
    tx.del(dbRowsTable, { node_id: nodeId, row_id: id })
  }
  if (items.some((x) => x.size.is > x.size.was)) {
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
