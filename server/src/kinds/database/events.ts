/**
 * Which rows of a table stand on a calendar, and on what days (decision 68). Pure, and it takes nothing
 * but the model, because both sides run it: the server reads every calendar with it, and the web app
 * works out the table someone is changing from the rows it holds.
 */
import { type Cells, type Column, cellText, filterRows, slotColumn, slotsOf, typeSpecs, type View } from './model'

/** Whole days as `2026-04-01`. `from` is the first one in it, `to` the first one after it. */
export type DayRange = { readonly from: string; readonly to: string }

/** One date column of one row. */
export type RowEvent = {
  readonly rowId: string
  /** The date column's id. */
  readonly column: string
  /** What the row is called, by its first column. Empty where that is. */
  readonly title: string
  /** As stored: a day, or a day with a time. */
  readonly start: string
  /** Its last day is part of it. */
  readonly end?: string
  /** The column that `end` is in. */
  readonly endColumn?: string
  /** The date column's name, where the table is on calendars by more than one, which `title` would not tell apart. */
  readonly label?: string
}

type Shown = Pick<View, 'id' | 'type' | 'config'>

/** As much of a name as a calendar has room for. */
const TITLE = 200

/** Whether it lays rows out by date, so that they go on the calendar. */
export const isDated = ({ type }: Pick<View, 'type'>) => slotsOf[type].includes('date')

/** The views that put rows on the calendar, with the columns they do it by. */
export const datedViews = (views: readonly Shown[], columns: readonly Column[]) =>
  views.filter(isDated).flatMap((view) => {
    const date = slotColumn('date', view.config, columns)
    if (!date) return []
    const end = slotsOf[view.type].includes('end') ? slotColumn('end', view.config, columns) : undefined
    return [{ view, date, end }]
  })

/** Where a stored date ends: a whole day outlasts every time on it. */
const until = (date: string) => (date.length === 10 ? `${date}T~` : date)
const dayIn = (date: string) => date.slice(0, 10)

/**
 * By the day, as a timeline draws it: an end on the day of the start is one, or whoever moves the start would
 * not know to move the end. One on an earlier day is a slip.
 */
const ends = (start: string, end: string) => dayIn(end) >= dayIn(start)

const words: Column = { id: '', name: '', type: 'text', options: [] }
const inWords = (a: string, b: string) => typeSpecs.text.compare(a, b, words)
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** By start, a whole day before the times on it, then by name, then by what tells two apart. */
export const byStart = (a: RowEvent, b: RowEvent): number =>
  order(a.start, b.start) || inWords(a.title, b.title) || order(a.rowId, b.rowId) || order(a.column, b.column)

/**
 * The events of one table that touch the range, in order. A row is there when the filters of any view
 * by that date column let it through, and lasts as long as the latest end among those that do.
 * `columns` are all the table's, its title first; those of links come with what their ids stand for.
 */
export function eventsOf(
  rows: readonly { readonly id: string; readonly cells: Cells }[],
  columns: readonly Column[],
  views: readonly Shown[],
  { from, to }: DayRange,
): RowEvent[] {
  const [name] = columns
  if (!name) return []
  const dated = datedViews(views, columns)
  const several = new Set(dated.map((d) => d.date.id)).size > 1
  type Found = { cells: Cells; rowId: string; date: Column; start: string; last?: { column: string; value: string } }
  const found = new Map<string, Found>()
  for (const { view, date, end } of dated) {
    for (const row of filterRows(rows, columns, view.config.filters, view.config.match)) {
      const start = row.cells[date.id]
      if (typeof start !== 'string') continue
      const key = `${row.id} ${date.id}`
      const event: Found = found.get(key) ?? { cells: row.cells, rowId: row.id, date, start }
      found.set(key, event)
      if (!end || end.id === date.id) continue
      const value = row.cells[end.id]
      if (typeof value !== 'string' || !ends(start, value)) continue
      if (!event.last || until(value) > until(event.last.value)) event.last = { column: end.id, value }
    }
  }
  return [...found.values()]
    .filter((e) => dayIn(e.start) < to && dayIn(e.last?.value ?? e.start) >= from)
    .map(
      ({ cells, rowId, date, start, last }): RowEvent => ({
        rowId,
        column: date.id,
        title: cellText(cells[name.id], name).slice(0, TITLE),
        start,
        ...(last && { end: last.value, endColumn: last.column }),
        ...(several ? { label: date.name } : {}),
      }),
    )
    .sort(byStart)
}
