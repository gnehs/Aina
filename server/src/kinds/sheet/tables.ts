import { z } from 'zod'
import type { ReadView } from '../../actions/define'
import type { NodeId } from '../../core/ids'
import { type AnyTable, defineTable, eraseTable, type RowOf, type RuleReader } from '../../core/table'
import { text } from '../../core/text'
import { type Axis, decode, type Runs } from './layout'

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
  rules: [tabLeavesNothing],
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
  rules: [noStrandedContent],
})

/** One cell, the version unit of a sheet (decision 03). Formula cells keep the formula, not its result. */
export const cellsTable = defineTable({
  name: '_aina_sheet_cells',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, cell: z.string() },
  node: nodeOf,
})

/** A merged range, keyed by its top-left ids. Inserting inside it grows it without a write. */
export const mergesTable = defineTable({
  name: '_aina_sheet_merges',
  key: ['node_id', 'tab_id', 'row_id', 'col_id'],
  columns: { ...base, row_id: id, col_id: id, end_row_id: id, end_col_id: id },
  node: nodeOf,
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
})

/** Data validation (dropdowns, checkboxes). The rule's ranges are stored as id spans. */
export const validationsTable = defineTable({
  name: '_aina_sheet_validations',
  key: ['node_id', 'tab_id', 'rule_id'],
  columns: { ...base, rule_id: z.string(), rule: z.string() },
  node: nodeOf,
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
  const gone = new Set(dropped)
  if (!after) {
    if (read.list(cellsTable, where).length || read.list(notesTable, where).length) return text.sheet.strandedContent
    return read.list(mergesTable, where).length ? text.sheet.strandedContent : null
  }
  for (const i of dropped) {
    if (read.list(cellsTable, { ...where, ...at(i) }).length) return text.sheet.strandedContent
    if (read.list(notesTable, { ...where, ...at(i) }).length) return text.sheet.strandedContent
  }
  for (const m of read.list(mergesTable, where)) {
    const ends = axis === 'row' ? [m.row_id, m.end_row_id] : [m.col_id, m.end_col_id]
    if (ends.some((e) => gone.has(e))) return text.sheet.strandedContent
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
