/** The rows of a table on a month, by one date column. */
import { useMemo } from 'react'
import type { Column, TableRow } from '../../../../../server/src/kinds/database/model'
import { type LaidProps, titleOf, Undated } from './laid'
import { Month } from './Month'
import type { CalendarItem } from './month-layout'

export function RowMonth({
  rows,
  columns,
  column,
  editable,
  compact,
  onOpen,
  onDate,
  onAdd,
  still = false,
  memory,
}: LaidProps & {
  column: Column
  onDate: (rowId: string, from: string, to: string) => void
  onAdd: (day: string) => void
  /** Where it was left, written as it changes, for one that may be drawn anew at any moment. */
  memory?: { month?: string; picked?: string } | undefined
}) {
  const movable = editable && !still
  const [items, undated] = useMemo(() => {
    const dated: CalendarItem[] = []
    const none: TableRow[] = []
    for (const row of rows) {
      const value = row.cells[column.id]
      if (typeof value === 'string') dated.push({ id: row.id, title: titleOf(row, columns), start: value, movable })
      else none.push(row)
    }
    return [dated, none] as const
  }, [rows, columns, column.id, movable])
  return (
    <Month
      items={items}
      compact={compact}
      onOpen={onOpen}
      onMove={(id, to, from) => onDate(id, from.start, to.start)}
      onAdd={editable ? onAdd : undefined}
      memory={memory}
      tools={<Undated rows={undated} columns={columns} onOpen={onOpen} />}
    />
  )
}
