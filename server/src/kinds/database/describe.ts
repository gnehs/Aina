/** What a write says in the history: which row and cell went from what to what, in the table's own words. */
import type { WriteTx } from '../../actions/define'
import type { DatabaseCellChange, TableChange } from '../../core/change'
import { type Line, type Saying, say } from '../../core/saying'
import { type Cells, type CellValue, type Column, cellText, idsOf, sameValue } from './model'

const MAX_SHOWN = 50
const clip = (s: Line): Line => (typeof s === 'string' && s.length > 200 ? `${s.slice(0, 199)}…` : s)

/** Everyone in the project reads the history, so what a relation points at is counted there and not named. */
const said = (value: CellValue | undefined, column: Column): Line =>
  value !== undefined && column.type === 'relation'
    ? say('database', 'linked', idsOf(value).length)
    : value !== undefined && column.type === 'file' && !column.refs
      ? say('database', 'files', idsOf(value).length)
      : cellText(value, column)

/** `table`: what the table is called. */
export function changeLog(table: string) {
  const structure: Line[] = []
  const cells: DatabaseCellChange[] = []
  const added: Line[] = []
  const removed: Line[] = []
  const counts = { cells: 0, added: 0, removed: 0 }
  /** Rows go by what is in the table's first column. */
  const label = (row: Cells, title: Column | undefined) => (title ? clip(said(row[title.id], title)) : '')
  return {
    structure: (what: Saying) => structure.push(what),
    added(row: Cells, columns: readonly Column[]) {
      if (counts.added++ < MAX_SHOWN) added.push(label(row, columns[0]))
    },
    removed(row: Cells, columns: readonly Column[]) {
      if (counts.removed++ < MAX_SHOWN) removed.push(label(row, columns[0]))
    },
    /** `to`: the same columns as the write leaves them, when it changes those too. */
    changed(
      before: Cells,
      after: Cells,
      columns: readonly Column[],
      { to = columns, title = columns[0] }: { to?: readonly Column[]; title?: Column | undefined } = {},
    ) {
      for (const [i, column] of columns.entries()) {
        const next = to[i] ?? column
        if (sameValue(before[column.id], after[column.id]) && column.type === next.type) continue
        if (counts.cells++ >= MAX_SHOWN) continue
        cells.push({
          row: label(before, title) || label(after, title),
          column: column.name,
          before: clip(said(before[column.id], column)),
          after: clip(said(after[column.id], next)),
        })
      }
    },
    said: (): TableChange => ({
      table,
      structure,
      cells,
      cellCount: counts.cells,
      added,
      addedCount: counts.added,
      removed,
      removedCount: counts.removed,
    }),
    write(tx: WriteTx) {
      tx.detail({ change: 'database', ...this.said() })
    },
  }
}
export type ChangeLog = ReturnType<typeof changeLog>

/** One write that went to several tables: what it did to the list of them, then to each. */
export function writeAll(tx: WriteTx, structure: readonly Line[], tables: readonly ChangeLog[]): void {
  const said = tables.map((log) => log.said())
  tx.detail({ change: 'database_tables', structure, tables: said.slice(0, MAX_SHOWN), tableCount: said.length })
}
