import { z } from 'zod'
import type { ReadView, WriteTx } from '../../actions/define'
import { fail } from '../../core/errors'
import type { NodeId } from '../../core/ids'
import { spread } from '../../core/positions'
import { text } from '../../core/text'
import { splitCell, stableJson } from './cell'
import { type Axis, encode, freshIds } from './layout'
import {
  calcStateTable,
  calcTable,
  cellsTable,
  dimsTable,
  idsOf,
  idsTable,
  layoutTable,
  mergesTable,
  nextId,
  notesTable,
  tabsTable,
  validationsTable,
} from './tables'
import type { CellJson, JsonObject, Range } from './wire'

/** Univer's defaults for a new worksheet. */
export const defaultSize = { rows: 1000, cols: 20 }

/** What a fresh sheet node holds: one empty tab. Registered as the sheet kind's node initializer. */
export function initSheet(tx: WriteTx, nodeId: NodeId): void {
  const at = { node_id: nodeId, tab_id: 'sheet1' }
  tx.put(tabsTable, { ...at, name: text.sheet.firstTab, pos: 'm', settings: '{}' })
  putLayout(tx, { ...at, axis: 'row' }, freshIds(1, defaultSize.rows))
  putLayout(tx, { ...at, axis: 'col' }, freshIds(1, defaultSize.cols))
}

/** Writes an axis and moves its first unused id past every id in it. */
export function putLayout(
  tx: WriteTx,
  at: { node_id: string; tab_id: string; axis: Axis },
  ids: readonly number[],
): void {
  tx.put(layoutTable, { ...at, ids: JSON.stringify(encode(ids)) })
  const past = ids.reduce((max, i) => Math.max(max, i), 0) + 1
  if (past > nextId(tx, at)) tx.put(idsTable, { ...at, next: past })
}

/** An id used in the restore point is used, even where the project was since rewound to before it was. */
export function carryIds(past: ReadView, nodeId: NodeId) {
  const then = past.list(idsTable, { node_id: nodeId })
  return (tx: WriteTx) => {
    for (const row of then) if (row.next > nextId(tx, row)) tx.put(idsTable, row)
  }
}

/** One tab as read: its ids in display order and its content by position. */
export type TabModel = {
  readonly id: string
  readonly name: string
  readonly settings: JsonObject
  readonly rows: readonly number[]
  readonly cols: readonly number[]
  /** Stored cells by `row,col` position; formula cells carry their last computed value when known. */
  readonly cells: Map<string, CellJson>
  readonly merges: Range[]
  readonly rowData: Record<number, JsonObject>
  readonly colData: Record<number, JsonObject>
  readonly notes: { row: number; col: number; note: JsonObject }[]
  readonly rules: JsonObject[]
}

export type SheetModel = {
  readonly nodeId: NodeId
  readonly tabs: TabModel[]
  /** Whether the computed values are as new as the content (calc_state ≥ changedAt). */
  readonly calcFresh: boolean
  /** The version the stored computed values belong to; 0 when there are none. */
  readonly calcRev: number
  readonly changedAt: number
}

const positionIndex = (ids: readonly number[]) => new Map(ids.map((id, i) => [id, i]))

/**
 * Reads a whole sheet node through the view and lays it out by position. Content on an id the layout
 * no longer has (only possible through damaged data; the layout's rule prevents it) is left out.
 */
export function loadSheet(view: ReadView, nodeId: NodeId, opts: { calc?: boolean } = {}): SheetModel {
  if (view.node(nodeId).kind !== 'sheet') fail.invalid([{ path: 'nodeId', message: text.sheet.notSheet }])
  const changedAt = view.changedAt(nodeId)
  const where = { node_id: nodeId }
  const state = view.get(calcStateTable, { node_id: nodeId })
  const calcFresh = state !== null && state.rev >= changedAt
  const calc = new Map<string, CellJson>()
  if (opts.calc !== false) {
    for (const c of view.list(calcTable, where))
      calc.set(`${c.tab_id}\u0000${c.row_id}\u0000${c.col_id}`, JSON.parse(c.value))
  }
  const layouts = new Map(view.list(layoutTable, where).map((l) => [`${l.tab_id}\u0000${l.axis}`, idsOf(l)]))
  const byTab = <T extends { tab_id: string }>(rows: T[]) => {
    const m = new Map<string, T[]>()
    for (const r of rows) {
      const list = m.get(r.tab_id)
      if (list) list.push(r)
      else m.set(r.tab_id, [r])
    }
    return m
  }
  const cellRows = byTab(view.list(cellsTable, where))
  const merges = byTab(view.list(mergesTable, where))
  const dims = byTab(view.list(dimsTable, where))
  const notes = byTab(view.list(notesTable, where))
  const rules = byTab(view.list(validationsTable, where))

  const tabs = view
    .list(tabsTable, where)
    .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.tab_id < b.tab_id ? -1 : 1))
    .map((t): TabModel => {
      const rows = layouts.get(`${t.tab_id}\u0000row`) ?? []
      const cols = layouts.get(`${t.tab_id}\u0000col`) ?? []
      const rp = positionIndex(rows)
      const cp = positionIndex(cols)
      const cells = new Map<string, CellJson>()
      for (const c of cellRows.get(t.tab_id) ?? []) {
        const r = rp.get(c.row_id)
        const k = cp.get(c.col_id)
        if (r === undefined || k === undefined) continue
        const cell = JSON.parse(c.cell) as CellJson
        const value = calc.get(`${t.tab_id}\u0000${c.row_id}\u0000${c.col_id}`)
        cells.set(
          `${r},${k}`,
          value && (typeof cell.f === 'string' || typeof cell.si === 'string') ? { ...cell, ...value } : cell,
        )
      }
      const span = (ids: [number, number, number, number]): Range | null => {
        const [r0, r1, c0, c1] = [rp.get(ids[0]), rp.get(ids[1]), cp.get(ids[2]), cp.get(ids[3])]
        return r0 === undefined || r1 === undefined || c0 === undefined || c1 === undefined
          ? null
          : { startRow: r0, endRow: r1, startColumn: c0, endColumn: c1 }
      }
      const rowData: Record<number, JsonObject> = {}
      const colData: Record<number, JsonObject> = {}
      for (const d of dims.get(t.tab_id) ?? []) {
        const p = (d.axis === 'row' ? rp : cp).get(d.id)
        if (p !== undefined) (d.axis === 'row' ? rowData : colData)[p] = JSON.parse(d.data)
      }
      return {
        id: t.tab_id,
        name: t.name,
        settings: JSON.parse(t.settings) as JsonObject,
        rows,
        cols,
        cells,
        merges: (merges.get(t.tab_id) ?? []).flatMap(
          (m) => span([m.row_id, m.end_row_id, m.col_id, m.end_col_id]) ?? [],
        ),
        rowData,
        colData,
        notes: (notes.get(t.tab_id) ?? []).flatMap((n) => {
          const row = rp.get(n.row_id)
          const col = cp.get(n.col_id)
          return row === undefined || col === undefined ? [] : [{ row, col, note: JSON.parse(n.note) as JsonObject }]
        }),
        rules: (rules.get(t.tab_id) ?? []).map((r) => {
          const rule = JSON.parse(r.rule) as JsonObject & { ranges?: [number, number, number, number][] }
          return { ...rule, ranges: (rule.ranges ?? []).flatMap((ids) => span(ids) ?? []) }
        }),
      }
    })
  return { nodeId, tabs, calcFresh, calcRev: state?.rev ?? 0, changedAt }
}

const place = z.number().int().min(0)
const RangesSchema = z.array(z.object({ startRow: place, endRow: place, startColumn: place, endColumn: place }))

/**
 * Writes a whole new sheet as `loadSheet` would read it back. Every tab's ids must be fresh ones from 1,
 * and a formula cell's value goes to the computed values.
 */
export function putSheet(tx: WriteTx, nodeId: NodeId, tabs: readonly TabModel[], calculated: boolean): void {
  const places = spread(null, null, tabs.length)
  for (const [i, t] of tabs.entries()) {
    const at = { node_id: nodeId, tab_id: t.id }
    const [row, col] = [(r: number) => t.rows[r] ?? 0, (c: number) => t.cols[c] ?? 0]
    const span = (r: Range) => [row(r.startRow), row(r.endRow), col(r.startColumn), col(r.endColumn)] as const
    tx.put(tabsTable, { ...at, name: t.name, pos: places[i] ?? '', settings: stableJson(t.settings) })
    putLayout(tx, { ...at, axis: 'row' }, t.rows)
    putLayout(tx, { ...at, axis: 'col' }, t.cols)
    for (const [k, cell] of t.cells) {
      const [r, c] = k.split(',').map(Number) as [number, number]
      const key = { ...at, row_id: row(r), col_id: col(c) }
      const { tracked, calc } = splitCell(cell)
      if (tracked) tx.put(cellsTable, { ...key, cell: stableJson(tracked) })
      if (calc) tx.put(calcTable, { ...key, value: stableJson(calc) })
    }
    for (const m of t.merges) {
      const [row_id, end_row_id, col_id, end_col_id] = span(m)
      tx.put(mergesTable, { ...at, row_id, col_id, end_row_id, end_col_id })
    }
    for (const [axis, data, id] of [
      ['row', t.rowData, row],
      ['col', t.colData, col],
    ] as const) {
      for (const [p, d] of Object.entries(data))
        tx.put(dimsTable, { ...at, axis, id: id(Number(p)), data: stableJson(d) })
    }
    for (const n of t.notes)
      tx.put(notesTable, { ...at, row_id: row(n.row), col_id: col(n.col), note: stableJson(n.note) })
    for (const { ranges, ...rule } of t.rules) {
      const spans = RangesSchema.parse(ranges).map(span)
      tx.put(validationsTable, { ...at, rule_id: String(rule.uid), rule: stableJson({ ...rule, ranges: spans }) })
    }
  }
  if (calculated) tx.put(calcStateTable, { node_id: nodeId, rev: tx.rev })
}

/** The workbook as Univer loads it (IWorkbookData), built from the model. */
export function toWorkbook(model: Pick<SheetModel, 'nodeId' | 'tabs'>) {
  const sheets: Record<string, JsonObject> = {}
  const notes: Record<string, Record<number, Record<number, JsonObject>>> = {}
  const rules: Record<string, JsonObject[]> = {}
  for (const t of model.tabs) {
    const cellData: Record<number, Record<number, CellJson>> = {}
    for (const [k, cell] of t.cells) {
      const [r, c] = k.split(',').map(Number) as [number, number]
      let row = cellData[r]
      if (!row) cellData[r] = row = {}
      row[c] = cell
    }
    sheets[t.id] = {
      ...t.settings,
      id: t.id,
      name: t.name,
      rowCount: t.rows.length,
      columnCount: t.cols.length,
      cellData,
      mergeData: t.merges,
      rowData: t.rowData,
      columnData: t.colData,
    }
    for (const n of t.notes) {
      const byRow = notes[t.id] ?? {}
      notes[t.id] = byRow
      byRow[n.row] = { ...byRow[n.row], [n.col]: { ...n.note, row: n.row, col: n.col } }
    }
    rules[t.id] = t.rules
  }
  return {
    id: model.nodeId,
    name: '',
    locale: 'zhTW',
    styles: {},
    sheetOrder: model.tabs.map((t) => t.id),
    sheets,
    resources: [
      { name: 'SHEET_NOTE_PLUGIN', data: JSON.stringify(notes) },
      { name: 'SHEET_DATA_VALIDATION_PLUGIN', data: JSON.stringify(rules) },
    ],
  }
}

export type WorkbookJson = ReturnType<typeof toWorkbook>

/** Stored calc rows for computed values, compared before writing so an unchanged value costs nothing. */
export function writeCalc(
  tx: WriteTx,
  nodeId: NodeId,
  values: readonly (readonly [tab: string, rowId: number, colId: number, value: CellJson | null])[],
) {
  for (const [tab, row_id, col_id, value] of values) {
    const key = { node_id: nodeId, tab_id: tab, row_id, col_id }
    const existing = tx.get(calcTable, key)
    if (value === null) {
      if (existing) tx.del(calcTable, key)
      continue
    }
    const json = stableJson(value)
    if (existing?.value !== json) tx.put(calcTable, { ...key, value: json })
  }
}
