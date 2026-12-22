import { z } from 'zod'
import type { ReadView } from '../../actions/define'
import type { NodeId } from '../../core/ids'
import { nodesTable } from '../../core/nodes'
import { type AnyTable, defineTable, eraseTable, type RowOf, type RuleReader } from '../../core/table'
import { text } from '../../core/text'
import { type Axis, decode, type Runs } from './layout'
import { limits } from './wire'

const nodeOf = (row: { node_id: string }) => row.node_id as NodeId
const id = z.number().int().min(1)
const base = { node_id: z.string(), tab_id: z.string() }

const tabColumns = { ...base, name: z.string(), pos: z.string(), settings: z.string() }
type TabRow = RowOf<typeof tabColumns>

/** One worksheet. `settings` is JSON: freeze, tab colour, gridlines, default sizes (wire.settingsKeys). */
export const tabsTable = defineTable({
  name: '_aina_sheet_tabs',
  key: ['node_id', 'tab_id'],
  columns: tabColumns,
  node: nodeOf,
  rules: [tabLeavesNothing, tabNamesDiffer, someTabShows],
})

const layoutColumns = { ...base, axis: z.enum(['row', 'col']), ids: z.string() }
type LayoutRow = RowOf<typeof layoutColumns>

/**
 * One axis of one tab: the ids in display order. Every A1 address is resolved through this row, so a
 * write by position depends on it, and inserting or deleting rows changes it (decision 15-9).
 */
export const layoutTable = defineTable({
  name: '_aina_sheet_layout',
  key: ['node_id', 'tab_id', 'axis'],
  columns: layoutColumns,
  node: nodeOf,
  rules: [layoutIsSound, noStrandedContent, mergesFit, validationsFit],
})

/** One cell, the version unit of a sheet (decision 03). Formula cells keep the formula, not its result. */
export const cellsTable = defineTable({
  name: '_aina_sheet_cells',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, cell: z.string() },
  node: nodeOf,
  rules: [onLayout],
})

/** A merged range, keyed by its top-left ids. Inserting inside it grows it without a write. */
export const mergesTable = defineTable({
  name: '_aina_sheet_merges',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, end_row_id: id, end_col_id: id },
  node: nodeOf,
  rules: [mergesFit],
})

/** Row height or column width and hidden state, by id. */
export const dimsTable = defineTable({
  name: '_aina_sheet_dims',
  key: ['node_id', 'tab_id', 'axis', 'id'],
  columns: { ...base, axis: z.enum(['row', 'col']), id, data: z.string() },
  node: nodeOf,
})

export const notesTable = defineTable({
  name: '_aina_sheet_notes',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, note: z.string() },
  node: nodeOf,
  rules: [onLayout],
})

/** Data validation (dropdowns, checkboxes). The rule's ranges are stored as id spans. */
export const validationsTable = defineTable({
  name: '_aina_sheet_validations',
  key: ['node_id', 'tab_id', 'rule_id'],
  columns: { ...base, rule_id: z.string(), rule: z.string() },
  node: nodeOf,
  rules: [validationsFit],
})

/** Formula results. Derived: no version, no log, no undo (decision 15-9 「公式重算的值」). */
export const calcTable = defineTable({
  name: '_aina_sheet_calc',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, value: z.string() },
  node: nodeOf,
  derived: true,
})

/** Which version of the node `calcTable` was computed from; older than changedAt means recompute. */
export const calcStateTable = defineTable({
  name: '_aina_sheet_calc_state',
  key: ['node_id'],
  columns: { node_id: z.string(), rev: z.number().int().min(0) },
  node: nodeOf,
  derived: true,
})

/**
 * The first id an axis has never used. Outside the layout row because undo puts back whole rows: an id
 * handed out twice would give a new row the height or hidden state left on the old one.
 */
export const idsTable = defineTable({
  name: '_aina_sheet_ids',
  key: ['node_id', 'tab_id', 'axis'],
  columns: { ...base, axis: z.enum(['row', 'col']), next: id },
  node: nodeOf,
  derived: true,
})

export const sheetTables: readonly AnyTable[] = [
  eraseTable(tabsTable),
  eraseTable(layoutTable),
  eraseTable(cellsTable),
  eraseTable(mergesTable),
  eraseTable(dimsTable),
  eraseTable(notesTable),
  eraseTable(validationsTable),
]
export const derivedSheetTables: readonly AnyTable[] = [
  eraseTable(calcTable),
  eraseTable(calcStateTable),
  eraseTable(idsTable),
]

/** The first id never used on an axis. */
export const nextId = (read: Pick<ReadView, 'get'>, at: { node_id: string; tab_id: string; axis: Axis }): number =>
  read.get(idsTable, at)?.next ?? 1

export const idsOf = (row: { ids: string }): number[] => decode(JSON.parse(row.ids) as Runs)

export type IdRange = [startRow: number, endRow: number, startCol: number, endCol: number]
export const rangesOf = (row: { rule: string }): IdRange[] =>
  (JSON.parse(row.rule) as { ranges?: IdRange[] }).ranges ?? []

type Tab = { readonly node_id: string; readonly tab_id: string }
type Change<R> = { readonly before: R | null; readonly after: R | null }

/** What the rules below read of a tab, worked out once per write however many rows it changed. */
const memo = new WeakMap<RuleReader, Map<string, unknown>>()
function once<T>(read: RuleReader, key: string, compute: () => T): T {
  const known = memo.get(read) ?? new Map<string, unknown>()
  memo.set(read, known)
  if (!known.has(key)) known.set(key, compute())
  return known.get(key) as T
}

/** Position by id. Empty when the tab has no such axis. */
const positionsOf = (read: RuleReader, { node_id, tab_id }: Tab, axis: Axis): ReadonlyMap<number, number> =>
  once(read, `${axis}\u0000${node_id}\u0000${tab_id}`, () => {
    const row = read.get(layoutTable, { node_id, tab_id, axis })
    return new Map((row ? idsOf(row) : []).map((i, at) => [i, at]))
  })

function layoutIsSound({ after }: Change<LayoutRow>): string | null {
  if (!after) return null
  const ids = idsOf(after)
  const max = after.axis === 'row' ? limits.rows : limits.columns
  if (ids.length > max) return text.sheet.tooLarge
  return ids.length > 0 && new Set(ids).size === ids.length ? null : text.sheet.brokenLayout
}

function onLayout({ after }: Change<Tab & { row_id: number; col_id: number }>, read: RuleReader): string | null {
  if (!after) return null
  return positionsOf(read, after, 'row').has(after.row_id) && positionsOf(read, after, 'col').has(after.col_id)
    ? null
    : text.sheet.strandedContent
}

/** Every merge covers at least two cells, runs top to bottom and left to right, and none overlaps another. */
function mergesFit({ before, after }: Change<Tab>, read: RuleReader): string | null {
  const at = after ?? before
  if (!at) return null
  return once(read, `merges\u0000${at.node_id}\u0000${at.tab_id}`, () => {
    const merges = read.list(mergesTable, { node_id: at.node_id, tab_id: at.tab_id })
    if (merges.length > limits.mergesPerTab) return text.sheet.tooLarge
    const rows = positionsOf(read, at, 'row')
    const cols = positionsOf(read, at, 'col')
    const rects: [r0: number, r1: number, c0: number, c1: number][] = []
    for (const m of merges) {
      const [r0, r1] = [rows.get(m.row_id), rows.get(m.end_row_id)]
      const [c0, c1] = [cols.get(m.col_id), cols.get(m.end_col_id)]
      if (r0 === undefined || r1 === undefined || c0 === undefined || c1 === undefined)
        return text.sheet.strandedContent
      if (r1 < r0 || c1 < c0 || (r0 === r1 && c0 === c1)) return text.sheet.brokenMerges
      rects.push([r0, r1, c0, c1])
    }
    // Top to bottom, so each is compared only with the ones still open at its first row.
    rects.sort((a, b) => a[0] - b[0])
    let open: typeof rects = []
    for (const r of rects) {
      open = open.filter((o) => o[1] >= r[0])
      if (open.some((o) => o[2] <= r[3] && r[2] <= o[3])) return text.sheet.brokenMerges
      open.push(r)
    }
    return null
  })
}

/** Every validation names cells that exist. */
function validationsFit({ before, after }: Change<Tab>, read: RuleReader): string | null {
  const at = after ?? before
  if (!at) return null
  return once(read, `rules\u0000${at.node_id}\u0000${at.tab_id}`, () => {
    const rows = positionsOf(read, at, 'row')
    const cols = positionsOf(read, at, 'col')
    const inOrder = (index: ReadonlyMap<number, number>, a: number, b: number) => {
      const [x, y] = [index.get(a), index.get(b)]
      return x !== undefined && y !== undefined && x <= y
    }
    const fits = read.list(validationsTable, { node_id: at.node_id, tab_id: at.tab_id }).every((v) => {
      const ranges = rangesOf(v)
      return ranges.length > 0 && ranges.every(([r0, r1, c0, c1]) => inOrder(rows, r0, r1) && inOrder(cols, c0, c1))
    })
    return fits ? null : text.sheet.strandedContent
  })
}

/**
 * Content may only sit on ids the layout still has. Deleting rows deletes their cells in the same
 * write, so this holds; it fails when an undo puts back a layout without rows someone has written
 * into since (decision 15-9's undoGuard). The undo then lists those cells as a conflict.
 */
function noStrandedContent(change: { before: LayoutRow | null; after: LayoutRow | null }, read: RuleReader) {
  const { before, after } = change
  if (!before) return null
  const kept = new Set(after ? idsOf(after) : [])
  const dropped = idsOf(before).filter((i) => !kept.has(i))
  if (dropped.length === 0) return null
  const where = { node_id: before.node_id, tab_id: before.tab_id }
  const axis = before.axis as Axis
  const at = (i: number) => (axis === 'row' ? { row_id: i } : { col_id: i })
  if (!after) {
    if (read.list(cellsTable, where).length || read.list(notesTable, where).length) return text.sheet.strandedContent
    return read.list(mergesTable, where).length || read.list(validationsTable, where).length
      ? text.sheet.strandedContent
      : null
  }
  for (const i of dropped) {
    if (read.list(cellsTable, { ...where, ...at(i) }).length) return text.sheet.strandedContent
    if (read.list(notesTable, { ...where, ...at(i) }).length) return text.sheet.strandedContent
  }
  return null
}

/** A tab row goes only together with its layout, so no cells are left without a sheet to show them. */
function tabLeavesNothing({ before, after }: { before: TabRow | null; after: TabRow | null }, read: RuleReader) {
  if (after !== null || before === null) return null
  return read.list(layoutTable, { node_id: before.node_id, tab_id: before.tab_id }).length
    ? text.sheet.strandedContent
    : null
}

/** Formulas name a tab, so two with one name would make every reference to it ambiguous. */
function tabNamesDiffer({ after }: Change<TabRow>, read: RuleReader): string | null {
  if (!after) return null
  const same = read.list(tabsTable, { node_id: after.node_id, name: after.name })
  return same.length > 1 ? text.sheet.tabNameTaken(after.name) : null
}

/** A sheet that still exists shows at least one tab, however many people delete or hide one at once. */
function someTabShows({ before, after }: Change<TabRow>, read: RuleReader): string | null {
  const node_id = (after ?? before)?.node_id
  if (!node_id) return null
  const tabs = read.list(tabsTable, { node_id })
  if (tabs.some((t) => (JSON.parse(t.settings) as { hidden?: unknown }).hidden !== 1)) return null
  return tabs.length === 0 && read.get(nodesTable, { id: node_id }) === null ? null : text.sheet.lastTab
}
