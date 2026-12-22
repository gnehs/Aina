/**
 * What an editor sends when Univer changes a sheet, shared by the browser editor and the server's own
 * headless Univer (agent writes and the equivalence tests). This file imports nothing, so the browser
 * bundles it without pulling in server code.
 *
 * Univer reports a change as a mutation whose params are often a patch (set-range-values carries only
 * the style keys that changed). Instead of re-implementing Univer's merge rules, the editor reads back,
 * right after each mutation, the full state of what that mutation can touch: its *scope*. The server
 * computes the same scope from the params and accepts exactly that readback, so a client can only
 * write where the mutation itself points.
 */

export type Json = null | boolean | number | string | Json[] | { readonly [k: string]: Json }
export type JsonObject = { readonly [k: string]: Json }
export type Range = { startRow: number; endRow: number; startColumn: number; endColumn: number }

/** A cell as stored: Univer's ICellData with the style resolved to an object and empty fields dropped. */
export type CellJson = JsonObject

export type Scope = {
  /** The tab the mutation is about. */
  readonly tab: string
  readonly cells?: readonly (readonly [tab: string, row: number, col: number])[]
  /** Every non-empty cell, row and column record of `tab` (a sheet inserted with content). */
  readonly whole?: true
  readonly rows?: readonly number[]
  readonly cols?: readonly number[]
  readonly merges?: true
  readonly settings?: true
  readonly order?: true
}

/** A captured mutation plus its readback. Positions are as they are right after the mutation ran. */
export type WireMutation = {
  readonly id: string
  readonly params: JsonObject
  readonly cells?: readonly (readonly [tab: string, row: number, col: number, cell: CellJson | null])[]
  readonly rows?: readonly (readonly [row: number, data: JsonObject | null])[]
  readonly cols?: readonly (readonly [col: number, data: JsonObject | null])[]
  readonly merges?: readonly Range[]
  readonly tab?: { readonly name: string; readonly settings: JsonObject }
  readonly order?: readonly string[]
}

/** How the editor reads Univer's state back. Implemented over Univer in the browser and on the server. */
export type SheetPort = {
  cell(tab: string, row: number, col: number): CellJson | null
  /** Every non-empty cell of a tab. */
  cells(tab: string): (readonly [row: number, col: number, cell: CellJson])[]
  rowData(tab: string, row: number): JsonObject | null
  colData(tab: string, col: number): JsonObject | null
  rowCount(tab: string): number
  colCount(tab: string): number
  merges(tab: string): Range[]
  settings(tab: string): { name: string; settings: JsonObject } | null
  order(): string[]
}

/**
 * How large a sheet and one request may be (decision 15-9 has the measurements behind them). Past
 * them the server refuses with an explanation; without them one request could name 10^15 rows.
 */
export const limits = {
  rows: 100_000,
  columns: 2_000,
  tabs: 100,
  /** Stored cells over all tabs of one sheet. */
  cells: 200_000,
  mergesPerTab: 5_000,
  rulesPerTab: 500,
  notesPerTab: 5_000,
  /** Cells one request may read back; formatting a whole 5000 × 20 sheet at once fits. */
  touchedCells: 120_000,
  mutations: 500,
  formulaLength: 8_192,
  /** Cells one read_sheet may return. */
  readCells: 50_000,
} as const

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Thrown while reading a scope out of params that name no real place, or too many of them. */
const badScope = Symbol('bad scope')
const bad = (): never => {
  throw badScope
}

const index = (v: unknown, max: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max ? v : bad()
const objectOf = (v: unknown): Record<string, unknown> => (isObject(v) ? v : bad())
const listOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : bad())
/** Keys of a sparse matrix level: plain decimal positions only, so `__proto__` or `01` names nothing. */
const keysOf = (v: unknown, max: number): number[] =>
  Object.keys(objectOf(v)).map((k) => (String(Number(k)) === k ? index(Number(k), max) : bad()))

type Span = readonly [first: number, last: number]
function spanOf(first: unknown, last: unknown, max: number): Span {
  const s = [index(first, max), index(last, max)] as const
  return s[1] >= s[0] ? s : bad()
}
const rowsOf = (range: unknown): Span => {
  const r = objectOf(range)
  return spanOf(r.startRow, r.endRow, limits.rows)
}
const colsOf = (range: unknown): Span => {
  const r = objectOf(range)
  return spanOf(r.startColumn, r.endColumn, limits.columns)
}

const isInverted = (range: unknown): boolean => {
  const r = objectOf(range)
  return Number(r.endRow) < Number(r.startRow) || Number(r.endColumn) < Number(r.startColumn)
}

/** Positions from many spans, refused as soon as they add up to more than one request may touch. */
function positions(spans: readonly Span[]): number[] {
  const out: number[] = []
  for (const [a, b] of spans) {
    if (out.length + b - a + 1 > limits.touchedCells) bad()
    for (let i = a; i <= b; i++) out.push(i)
  }
  return [...new Set(out)]
}

type CellAt = readonly [tab: string, row: number, col: number]
function cellsIn(ranges: readonly (readonly [tab: string, range: unknown])[]): CellAt[] {
  const out: CellAt[] = []
  for (const [tab, range] of ranges) {
    const [r0, r1] = rowsOf(range)
    const [c0, c1] = colsOf(range)
    if (out.length + (r1 - r0 + 1) * (c1 - c0 + 1) > limits.touchedCells) bad()
    for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) out.push([tab, row, col])
  }
  return ranges.length > 1 ? distinct(out) : out
}

/** A move onto an overlapping range names some cells twice. */
function distinct(cells: readonly CellAt[]): CellAt[] {
  const seen = new Set<string>()
  return cells.filter(([t, r, c]) => {
    const k = `${t}\u0000${r}\u0000${c}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function matrixCells(tab: string, matrix: unknown): CellAt[] {
  if (matrix === undefined || matrix === null) return []
  const out: CellAt[] = []
  for (const row of keysOf(matrix, limits.rows)) {
    const cols = objectOf(matrix)[row]
    if (cols === null || cols === undefined) continue
    for (const col of keysOf(cols, limits.columns)) out.push([tab, row, col])
    if (out.length > limits.touchedCells) bad()
  }
  return out
}

const tabOf = (p: JsonObject) => str(p.subUnitId) || str(p.sheetId)

/**
 * The kinds of mutation the server stores, and what each can touch. `structure` changes the row or
 * column order; `note` and `validation` carry their whole content in the params; `ignore` leaves no
 * stored state (popups, filter marks). Anything not listed is refused by the server.
 */
export const mutationKinds = {
  'sheet.mutation.set-range-values': 'cells',
  'sheet.mutation.move-range': 'cells',
  'sheet.mutation.reorder-range': 'cells',
  'sheet.mutation.set.numfmt': 'cells',
  'sheet.mutation.remove.numfmt': 'cells',
  'sheet.mutation.insert-row': 'structure',
  'sheet.mutation.insert-col': 'structure',
  'sheet.mutation.remove-rows': 'structure',
  'sheet.mutation.remove-col': 'structure',
  'sheet.mutation.move-rows': 'structure',
  'sheet.mutation.move-columns': 'structure',
  'sheet.mutation.set-worksheet-row-count': 'structure',
  'sheet.mutation.set-worksheet-column-count': 'structure',
  'sheet.mutation.add-worksheet-merge': 'merges',
  'sheet.mutation.remove-worksheet-merge': 'merges',
  'sheet.mutation.set-worksheet-row-height': 'dims',
  'sheet.mutation.set-worksheet-row-is-auto-height': 'dims',
  'sheet.mutation.set-worksheet-row-auto-height': 'dims',
  'sheet.mutation.set-worksheet-col-width': 'dims',
  'sheet.mutation.set-row-hidden': 'dims',
  'sheet.mutation.set-row-visible': 'dims',
  'sheet.mutation.set-col-hidden': 'dims',
  'sheet.mutation.set-col-visible': 'dims',
  'sheet.mutation.set-row-data': 'dims',
  'sheet.mutation.set-col-data': 'dims',
  'sheet.mutation.set-frozen': 'settings',
  'sheet.mutation.set-tab-color': 'settings',
  'sheet.mutation.set-worksheet-hidden': 'settings',
  'sheet.mutation.toggle-gridlines': 'settings',
  'sheet.mutation.set-gridlines-color': 'settings',
  'sheet.mutation.set-worksheet-default-style': 'settings',
  'sheet.mutation.set-worksheet-name': 'settings',
  'sheet.mutation.insert-sheet': 'tabs',
  'sheet.mutation.remove-sheet': 'tabs',
  'sheet.mutation.set-worksheet-order': 'tabs',
  'sheet.mutation.update-note': 'note',
  'sheet.mutation.remove-note': 'note',
  'sheet.mutation.update-note-position': 'note',
  'data-validation.mutation.addRule': 'validation',
  'data-validation.mutation.removeRule': 'validation',
  'data-validation.mutation.updateRule': 'validation',
  'sheet.mutation.toggle-note-popup': 'ignore',
  'sheet.mutation.mark-dirty-filter-change': 'ignore',
  'sheet.mutation.empty': 'ignore',
  'sheet.mutation.copy-worksheet-end': 'ignore',
  'sheet.mutation.set-worksheet-permission-points': 'ignore',
  'sheet.mutation.set-workbook-calculation-settings': 'ignore',
} as const satisfies Record<string, MutationKind>

export type MutationKind =
  'cells' | 'structure' | 'merges' | 'dims' | 'settings' | 'tabs' | 'note' | 'validation' | 'ignore'
export type KnownMutation = keyof typeof mutationKinds

export function kindOf(id: string): MutationKind | null {
  return Object.hasOwn(mutationKinds, id) ? mutationKinds[id as KnownMutation] : null
}

/**
 * What a mutation can touch, from its params alone; null when they name no real place or more than one
 * request may touch. The server calls this too, to check a readback.
 */
export function scopeOf(id: string, p: JsonObject): Scope | null {
  try {
    return paramScope(id, p)
  } catch (e) {
    if (e === badScope) return null
    throw e
  }
}

function paramScope(id: string, p: JsonObject): Scope {
  const tab = tabOf(p)
  switch (id) {
    case 'sheet.mutation.set-range-values':
      return { tab, cells: matrixCells(tab, p.cellValue) }
    case 'sheet.mutation.move-range': {
      const from = str(objectOf(p.from).subUnitId)
      const to = str(objectOf(p.to).subUnitId)
      // Deleting cells with nothing beyond them moves a range that ends before it starts: nothing moves.
      if (isInverted(p.fromRange) && isInverted(p.toRange)) return { tab: from, cells: [] }
      return {
        tab: from,
        cells: cellsIn([
          [from, p.fromRange],
          [to, p.toRange],
        ]),
      }
    }
    case 'sheet.mutation.reorder-range':
      return { tab, cells: cellsIn([[tab, p.range]]) }
    case 'sheet.mutation.set.numfmt':
      return {
        tab,
        cells: cellsIn(
          Object.values(objectOf(p.values)).flatMap((v) => listOf(objectOf(v).ranges).map((r) => [tab, r] as const)),
        ),
      }
    case 'sheet.mutation.remove.numfmt':
      return { tab, cells: cellsIn(listOf(p.ranges).map((r) => [tab, r] as const)) }
    case 'sheet.mutation.insert-row':
      return { tab, rows: positions([rowsOf(p.range)]), cells: matrixCells(tab, p.cellValue), settings: true }
    case 'sheet.mutation.insert-col':
      return { tab, cols: positions([colsOf(p.range)]), cells: matrixCells(tab, p.cellValue), settings: true }
    case 'sheet.mutation.remove-rows':
    case 'sheet.mutation.remove-col':
    case 'sheet.mutation.move-rows':
    case 'sheet.mutation.move-columns':
    case 'sheet.mutation.set-worksheet-row-count':
    case 'sheet.mutation.set-worksheet-column-count':
      return { tab, merges: true, settings: true }
    case 'sheet.mutation.add-worksheet-merge':
    case 'sheet.mutation.remove-worksheet-merge':
      return { tab, merges: true }
    case 'sheet.mutation.set-worksheet-row-height':
    case 'sheet.mutation.set-worksheet-row-is-auto-height':
    case 'sheet.mutation.set-row-hidden':
    case 'sheet.mutation.set-row-visible':
      return { tab, rows: positions(listOf(p.ranges).map(rowsOf)) }
    case 'sheet.mutation.set-worksheet-row-auto-height':
      return { tab, rows: positions(listOf(p.rowsAutoHeightInfo).map((i) => spanAt(objectOf(i).row, limits.rows))) }
    case 'sheet.mutation.set-row-data':
      return { tab, rows: keysOf(p.rowData, limits.rows) }
    case 'sheet.mutation.set-worksheet-col-width':
    case 'sheet.mutation.set-col-hidden':
    case 'sheet.mutation.set-col-visible':
      return { tab, cols: positions(listOf(p.ranges).map(colsOf)) }
    case 'sheet.mutation.set-col-data':
      return { tab, cols: keysOf(p.columnData, limits.columns) }
    case 'sheet.mutation.insert-sheet':
      return { tab: str(objectOf(p.sheet).id), whole: true, merges: true, settings: true, order: true }
    case 'sheet.mutation.remove-sheet':
    case 'sheet.mutation.set-worksheet-order':
      return { tab, order: true }
    default:
      return kindOf(id) === 'settings' ? { tab, settings: true } : { tab }
  }
}
const spanAt = (v: unknown, max: number): Span => spanOf(v, v, max)

const count = (n: number) => Array.from({ length: n }, (_, i) => i)

/** Drops null, undefined and empty-object fields, so equal cells serialize to equal strings. */
export function compact(value: unknown): Json | undefined {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) return value.map((v) => compact(v) ?? null)
  if (typeof value === 'object') {
    const out: Record<string, Json> = {}
    for (const k of Object.keys(value).sort()) {
      const v = compact((value as Record<string, unknown>)[k])
      if (v !== undefined) out[k] = v
    }
    return Object.keys(out).length ? out : undefined
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return undefined
  return value as Json
}

/** A cell for storage: compacted, and null when nothing is left. */
export function normalizeCell(raw: unknown): CellJson | null {
  const c = compact(raw)
  return isObject(c) ? (c as CellJson) : null
}

/** The formula engine's own bookkeeping. Names for ranges and tables are content Aina has no place for. */
const isEngineWork = (id: string) => id.startsWith('formula.') && !/defined-name$|super-table/.test(id)

/**
 * The mutation with its scope read back, or null when it leaves nothing to store: local-only work
 * (Univer marks the formula engine's results and per-client bookkeeping `onlyLocal`), formula and
 * document mutations, and the ignore list. Unknown ids are passed on so the server refuses them.
 */
export function capture(id: string, params: unknown, onlyLocal: boolean, port: SheetPort): WireMutation | null {
  if (onlyLocal || isEngineWork(id) || id.startsWith('doc.') || kindOf(id) === 'ignore') return null
  // Params keep their nulls: a cleared cell is `{ v: null }`, and the scope is read from the keys.
  const p = JSON.parse(JSON.stringify(params ?? {})) as Json
  if (!isObject(p)) return { id, params: {} }
  const scope = scopeOf(id, p)
  // Sent without a readback, which the server refuses with an explanation.
  if (!scope) return { id, params: p }
  const tab = scope.tab
  const tabs = new Map<string, boolean>()
  const exists = (t: string) => {
    const known = tabs.get(t)
    if (known !== undefined) return known
    const e = port.settings(t) !== null
    tabs.set(t, e)
    return e
  }
  const known = exists(tab)
  const out: {
    -readonly [K in keyof WireMutation]: WireMutation[K]
  } = { id, params: p }
  if (scope.cells?.length)
    out.cells = scope.cells.map(([t, r, c]) => [t, r, c, exists(t) ? port.cell(t, r, c) : null] as const)
  if (scope.whole && known) out.cells = port.cells(tab).map(([r, c, cell]) => [tab, r, c, cell] as const)
  const rows = scope.whole && known ? count(port.rowCount(tab)) : (scope.rows ?? [])
  const cols = scope.whole && known ? count(port.colCount(tab)) : (scope.cols ?? [])
  if (known && rows.length)
    out.rows = rows.flatMap((r) => {
      const d = port.rowData(tab, r)
      return scope.whole && d === null ? [] : [[r, d] as const]
    })
  if (known && cols.length)
    out.cols = cols.flatMap((c) => {
      const d = port.colData(tab, c)
      return scope.whole && d === null ? [] : [[c, d] as const]
    })
  if (scope.merges && known) out.merges = port.merges(tab)
  if (scope.settings && known) {
    const s = port.settings(tab)
    if (s) out.tab = s
  }
  if (scope.order) out.order = port.order()
  return out
}

/**
 * Worksheet fields that are neither cells nor layout: what a tab's `settings` holds. Scroll position
 * and zoom are left out: they are each person's view, not the sheet.
 */
export const settingsKeys = [
  'type',
  'tabColor',
  'hidden',
  'freeze',
  'defaultColumnWidth',
  'defaultRowHeight',
  'defaultStyle',
  'rowHeader',
  'columnHeader',
  'showGridlines',
  'gridlinesColor',
  'rightToLeft',
] as const

export function settingsOf(worksheet: Record<string, unknown>): JsonObject {
  const out: Record<string, unknown> = {}
  for (const k of settingsKeys) out[k] = worksheet[k]
  return (compact(out) ?? {}) as JsonObject
}

/** Column letters for a zero-based index: 0 → A, 26 → AA. */
export function columnName(col: number): string {
  let s = ''
  for (let x = col + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s
  return s
}

export const a1 = (row: number, col: number) => `${columnName(col)}${row + 1}`

/** The few Univer model methods the port reads, typed structurally so this file needs no import. */
type UniverWorksheet = {
  getName(): string
  getConfig(): object
  getCellRaw(row: number, col: number): unknown
  getCellMatrix(): {
    forValue(cb: (row: number, col: number, value: unknown) => boolean | undefined): unknown
  }
  getRowCount(): number
  getColumnCount(): number
  getMergeData(): readonly Range[]
}
type UniverWorkbook = {
  // biome-ignore lint/suspicious/noConfusingVoidType: Univer's Nullable<T> includes void.
  getSheetBySheetId(id: string): UniverWorksheet | null | undefined | void
  getStyles(): { getStyleByCell(cell: never): unknown }
  getSheetOrders(): readonly string[]
}

/** Reads a Univer workbook model (Workbook from @univerjs/core) the way capture() needs it. */
export function portOf(workbook: UniverWorkbook): SheetPort {
  const sheet = (tab: string) => workbook.getSheetBySheetId(tab) ?? null
  const resolve = (raw: unknown): CellJson | null => {
    if (!isObject(raw)) return null
    const style = workbook.getStyles().getStyleByCell(raw as never)
    return normalizeCell({ ...raw, s: style ?? undefined })
  }
  const config = (tab: string) => (sheet(tab)?.getConfig() ?? {}) as Record<string, unknown>
  const record = (data: unknown, i: number): JsonObject | null => {
    const v = isObject(data) ? compact(data[i]) : undefined
    return isObject(v) ? (v as JsonObject) : null
  }
  return {
    cell: (tab, row, col) => resolve(sheet(tab)?.getCellRaw(row, col)),
    cells(tab) {
      const out: [number, number, CellJson][] = []
      sheet(tab)
        ?.getCellMatrix()
        .forValue((row, col, value) => {
          const cell = resolve(value)
          if (cell) out.push([row, col, cell])
        })
      return out
    },
    rowData: (tab, row) => record(config(tab).rowData, row),
    colData: (tab, col) => record(config(tab).columnData, col),
    rowCount: (tab) => sheet(tab)?.getRowCount() ?? 0,
    colCount: (tab) => sheet(tab)?.getColumnCount() ?? 0,
    merges: (tab) =>
      (sheet(tab)?.getMergeData() ?? []).map((r) => ({
        startRow: r.startRow,
        endRow: r.endRow,
        startColumn: r.startColumn,
        endColumn: r.endColumn,
      })),
    settings(tab) {
      const ws = sheet(tab)
      return ws ? { name: ws.getName(), settings: settingsOf(ws.getConfig() as Record<string, unknown>) } : null
    },
    order: () => [...workbook.getSheetOrders()],
  }
}
