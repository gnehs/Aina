/** What a write says in the history: which row and cell went from what to what, in the table's own words. */
import type { WriteTx } from '../../actions/define'
import type { DatabaseCellChange } from '../../core/change'
import { type Cells, type Column, cellText, sameValue } from './model'

const MAX_SHOWN = 50
const clip = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s)

export function changeLog() {
  const structure: string[] = []
  const cells: DatabaseCellChange[] = []
  const added: string[] = []
  const removed: string[] = []
  const counts = { cells: 0, added: 0, removed: 0 }
  /** Rows go by what is in the table's first column. */
  const label = (row: Cells, title: Column | undefined) => (title ? clip(cellText(row[title.id], title)) : '')
  return {
    structure: (what: string) => structure.push(what),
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
          before: clip(cellText(before[column.id], column)),
          after: clip(cellText(after[column.id], next)),
        })
      }
    },
    write(tx: WriteTx) {
      tx.detail({
        change: 'database',
        structure,
        cells,
        cellCount: counts.cells,
        added,
        addedCount: counts.added,
        removed,
        removedCount: counts.removed,
      })
    },
  }
}
export type ChangeLog = ReturnType<typeof changeLog>
