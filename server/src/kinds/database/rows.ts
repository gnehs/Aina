/** Writing rows: which column a value is for, what the value means there, and where the row goes. */
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { text } from '../../core/text'
import { changeLog } from './describe'
import { newOptionId, newRowId } from './ids'
import { linkReader, linksOf } from './links'
import {
  countRows,
  type DbTable,
  findRow,
  findTable,
  listRows,
  loadColumns,
  putColumn,
  putRow,
  rowsExtent,
  type StoredColumn,
} from './load'
import {
  type Cells,
  type CellValue,
  type Column,
  idIn,
  idsOf,
  isLink,
  isLinkValue,
  limits,
  nextColor,
  type Option,
  optionNamed,
  type Read,
  readCell,
  refOf,
  refsNamed,
  searchText,
  splitNames,
  type TableRow,
  weightOf,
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

export function columnOrFail<C extends Column>(
  view: ReadView,
  nodeId: NodeId,
  columns: readonly C[],
  ref: string,
  path: string,
): C {
  const column = findColumn(columns, ref)
  if (column) {
    if (ref !== column.id) view.depend(dbColumnsTable, { node_id: nodeId, column_id: column.id })
    return column
  }
  const names = text.joins.list(columns.map((c) => c.name))
  return fail.invalid([{ path, message: text.database.issues.noColumn(ref, names) }])
}

/** Says what was wrong with a value and what would be right. */
export function readOrFail(raw: unknown, column: Column, path: string): CellValue | null {
  const r = readCell(raw, column)
  if (r.ok) return r.value
  return fail.invalid([{ path, message: unread(r, column) }])
}

function unread(r: Extract<Read, { ok: false }>, column: Column): string {
  const t = text.database.issues
  const got = text.joins.list(r.got)
  switch (r.reason) {
    case 'option':
      return t.noOption(column.name, got, text.joins.list(column.options.map((o) => o.name)))
    case 'tooLong':
      return isLink(column) ? t.tooManyLinks(column.name) : t.tooLong(column.name)
    case 'unseen':
      return t.noTarget(column.name)
    case 'none':
      return column.type === 'file' ? t.noFile(column.name, got) : t.noLinked(column.name, column.to?.label ?? '', got)
    case 'many': {
      const ids = refsNamed(column, got).map((x) => x.id)
      return column.type === 'file'
        ? t.manyFiles(column.name, got, ids)
        : t.manyLinked(column.name, column.to?.label ?? '', got, ids)
    }
    case 'format':
      return t.badValue[column.type](column.name, got)
  }
}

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
 * somewhere else walks the table once. Reading every row's place is only needed when something is put
 * next to another row, so neither a cell edit nor a new row at the end pays for it. `last`: the last
 * place taken.
 */
function placer(tx: WriteTx, table: DbTable, last: () => string | null) {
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
    const rows = listRows(tx, table).map((r) => ({ id: r.row_id, pos: r.pos }))
    for (const r of rows.sort(byPos)) link(r.id, r.pos, edge.before)
    return edge
  }
  return {
    /** Positions for `ids` in a row after `anchor` (null: first; undefined: last). */
    place(ids: readonly string[], anchor: string | null | undefined, path: string): readonly string[] {
      // Only rows that are new come without an anchor, so none of them has a place to leave.
      if (anchor === undefined && !edge) return keysBetween(last(), null, ids.length)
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
  table: DbTable,
  input: {
    rows: readonly RowWrite[]
    deletes: readonly string[]
    addOptions: boolean
    /** Takes lists of row and file ids as they are, whether or not there is anything by those ids. */
    exactLinks?: boolean
    /** Where `rows` and `deletes` are in what the caller sent, for saying what was wrong. */
    path?: string
  },
) {
  const { nodeId } = table
  const at = input.path ?? ''
  const log = changeLog(table.name)
  const columns = loadColumns(tx, table)
  const depended = new Set<string>()
  const widened = new Set<string>()

  const notHere = (ref: string, path: string) => {
    const other = findColumn(linksOf(tx, table, columns, []).inverse, ref)
    if (other?.inverseOf) {
      const message = text.database.issues.writeOtherSide(other.name, other.to?.label ?? '', other.inverseOf.name)
      fail.invalid([{ path, message }])
    }
    return columnOrFail(tx, nodeId, columns, ref, path)
  }
  const named = new Map<string, number>()
  const columnFor = (ref: string, path: string): StoredColumn => {
    const at = named.get(ref)
    const column = (at === undefined ? undefined : columns[at]) ?? findColumn(columns, ref) ?? notHere(ref, path)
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
  const links = linkReader(tx, nodeId)
  const readLinks = (raw: unknown, stored: StoredColumn, had: CellValue | undefined, at: string): CellValue | null => {
    if (input.exactLinks && (raw === null || isLinkValue(raw, stored))) return raw
    const column = links.for(stored, raw)
    if (column.to === null) fail.invalid([{ path: at, message: text.database.issues.noTarget(column.name) }])
    const value = idsOf(readOrFail(raw, column, at) ?? [])
    const names = (Array.isArray(raw) ? raw : [raw]).filter((n) => typeof n === 'string' && idIn(n) === null)
    if (value.length && names.length && column.target) dependOnTitles(column.target, value)
    // The writer was not shown these, so leaving them out was no decision to take them away.
    const seen = had === undefined ? stored : links.for(stored, [...idsOf(had)])
    const unseen = idsOf(had ?? []).filter((id) => !refOf(seen, id))
    const ids = [...new Set([...value, ...unseen])]
    if (ids.length > limits.links) fail.invalid([{ path: at, message: text.database.issues.tooManyLinks(column.name) }])
    return ids.length ? ids : null
  }
  /** A name meant whatever row had it when the caller looked. */
  const dependOnTitles = (tableId: string, ids: readonly string[]) => {
    const target = findTable(tx, tableId)
    if (!target) return
    const [title] = loadColumns(tx, target)
    if (title) tx.depend(dbColumnsTable, { node_id: target.nodeId, column_id: title.id })
    for (const row_id of ids) tx.depend(dbRowsTable, { node_id: target.nodeId, row_id })
  }
  const patchOf = (cells: RowWrite['cells'], before: Cells, path: string) => {
    const patch: Record<string, CellValue | null> = {}
    for (const [ref, raw] of Object.entries(cells ?? {})) {
      const at = `${path}.cells.${ref}`
      const column = withMissingOptions(columnFor(ref, at), raw, at)
      if (column.id in patch) fail.invalid([{ path: at, message: text.database.issues.sameColumnTwice(column.name) }])
      patch[column.id] = isLink(column) ? readLinks(raw, column, before[column.id], at) : readOrFail(raw, column, at)
    }
    return patch
  }

  type Item = {
    id: string
    before: TableRow | null
    cells: Cells
    bytes: number
    places: boolean
    after: RowWrite['after']
  }
  let [touched, growth] = [0, 0]
  /** All of a row's text goes out of the search index and in again when any of it changes. */
  const touch = (before: Cells, after: Cells, path: string) => {
    const [was, is] = [searchText(before), searchText(after)]
    if (was !== is) touched += was.length + is.length
    if (touched > limits.write) fail.invalid([{ path, message: text.database.issues.tooMuchAtOnce }])
  }
  const seen = new Set<string>()
  const items = input.rows.map((r, n): Item => {
    const path = `${at}rows.${n}`
    const id = r.rowId ?? newRowId()
    if (seen.has(id)) fail.invalid([{ path: `${path}.rowId`, message: text.database.issues.sameRowTwice(id) }])
    seen.add(id)
    const stored = r.rowId === undefined ? null : findRow(tx, table, id)
    // Taken: a row of this database already goes by that id, in another table.
    const taken = !stored && tx.get(dbRowsTable, { node_id: nodeId, row_id: id }) !== null
    if (!stored && r.rowId !== undefined && (!r.create || taken)) {
      fail.invalid([{ path: `${path}.rowId`, message: text.database.issues.noRow(id) }])
    }
    const before = stored ? { id, pos: stored.pos, cells: cellsOf(stored) } : null
    const cells = withCells(before?.cells ?? {}, patchOf(r.cells, before?.cells ?? {}, path))
    touch(before?.cells ?? {}, cells, path)
    const json = JSON.stringify(cells)
    growth += json.length - (stored?.cells.length ?? 0)
    return {
      id,
      before,
      cells,
      bytes: Buffer.byteLength(json),
      places: !before || r.after !== undefined,
      after: r.after,
    }
  })
  const added = items.filter((x) => !x.before).length
  if (added > 0 && countRows(tx, table) + added - input.deletes.length > limits.rows) {
    fail.invalid([{ path: `${at}rows`, message: text.database.issues.tooBig }])
  }
  // Options first, so each row is checked against columns that already have what it uses.
  for (const c of columns) if (widened.has(c.id)) putColumn(tx, table, c)

  // From here on what is written is added to it, and what that replaces stays in, so it is never too little.
  const extent = growth > 0 || added > 0 ? rowsExtent(tx, table) : null
  const { place } = placer(tx, table, () => extent?.last ?? null)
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
          `${at}rows.${i}.after`,
        )
      : [head.before?.pos ?? '']
    for (const [k, item] of run.entries()) {
      const pos = keys[k] ?? ''
      growth += pos.length - (item.before?.pos.length ?? 0)
      putRow(tx, table, { id: item.id, pos, cells: item.cells })
      if (extent) {
        if (extent.last === null || pos > extent.last) extent.last = pos
        extent.bytes += item.bytes + pos.length
      }
      if (item.before) log.changed(item.before.cells, item.cells, columns)
      else log.added(item.cells, columns)
    }
    i = end
  }

  for (const [n, id] of input.deletes.entries()) {
    const row = findRow(tx, table, id)
    if (!row) return fail.invalid([{ path: `${at}deletes.${n}`, message: text.database.issues.noRow(id) }])
    touch(cellsOf(row), {}, `${at}deletes.${n}`)
    log.removed(cellsOf(row), columns)
    tx.del(dbRowsTable, { node_id: nodeId, row_id: id })
  }
  // Moving rows can make their places longer, and nothing else.
  if (growth > 0 && (extent ?? rowsExtent(tx, table)).bytes > limits.size) {
    const rows = listRows(tx, table)
    // Counting is for the few tables that come near: with their column ids, that many cells are longer than this.
    if (rows.reduce((sum, r) => sum + r.cells.length + r.pos.length, 0) > limits.size) {
      let [cells, size] = [0, 0]
      for (const row of rows) {
        const weight = weightOf(row)
        cells += weight.cells
        size += weight.size
      }
      if (cells > limits.cells || size > limits.size) {
        fail.invalid([{ path: `${at}rows`, message: text.database.issues.tooBig }])
      }
    }
  }
  return {
    log,
    nodeId,
    tableId: table.id,
    rows: items.map((x) => ({ rowId: x.id, created: x.before === null })),
    deleted: input.deletes.length,
  }
}
