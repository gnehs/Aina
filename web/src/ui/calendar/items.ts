/**
 * What is on the calendar on screen, decided here and nowhere else (decision 68). It is put together from
 * what `calendar.events` answered, from the tables this tab has opened, and from dates that were dragged
 * before their table could be opened. It takes sources of any number of projects.
 */
import { byStart, type DayRange, eventsOf, type RowEvent } from '../../../../server/src/kinds/database/events'
import {
  type Column,
  type OptionColor,
  optionColors,
  type TableRow,
  type View,
} from '../../../../server/src/kinds/database/model'
import type { NodeId, ProjectId } from '../../domain'
import { type Dates, dayNumber, dayOf, endDrawn, monthFrom, weeksOf } from '../kinds/database/dates'

/** A table that is on the calendar. */
export type Source = {
  readonly projectId: ProjectId
  readonly nodeId: NodeId
  readonly tableId: string
  /** The database's title. */
  readonly title: string
  /** The table's name. */
  readonly table: string
  /** The views that put it there. */
  readonly views: readonly {
    readonly id: string
    readonly dateColumn: string
    readonly endColumn?: string | undefined
  }[]
}

/** One date column of one row. */
export type Item = RowEvent & { readonly id: string; readonly source: Source }

/** One project's part of an answer of `calendar.events`. */
export type Answered = {
  readonly projectId: ProjectId
  readonly sources: readonly Omit<Source, 'projectId'>[]
  readonly events: readonly (RowEvent & { readonly tableId: string })[]
}

/** A table as this tab holds it, with what the person changed and has not saved yet. */
export type Opened = {
  readonly columns: readonly Column[]
  readonly views: readonly View[]
  readonly rows: readonly TableRow[]
}

export const itemId = (tableId: string, rowId: string, column: string) => `${tableId} ${rowId} ${column}`

/**
 * The items in the range, in order. A table that is opened says for itself what it has: the answer's
 * events of it are not looked at. `held` is where dragged items stay until their table takes the change.
 */
export function itemsOf(
  projects: readonly Answered[],
  opened: ReadonlyMap<string, Opened>,
  held: ReadonlyMap<string, { readonly to: Dates }>,
  range: DayRange,
): Item[] {
  return projects
    .flatMap(({ projectId, sources, events }) =>
      sources.flatMap((found) => {
        const source: Source = { ...found, projectId }
        const table = opened.get(source.tableId)
        const rows = table
          ? eventsOf(table.rows, table.columns, table.views, range)
          : events.filter((e) => e.tableId === source.tableId)
        return rows.map((event): Item => {
          const id = itemId(source.tableId, event.rowId, event.column)
          const to = held.get(id)?.to
          const { end: _, ...rest } = event
          const end = to ? to.end : (event.end ?? null)
          return { ...rest, ...(to && { start: to.start }), ...(end !== null && { end }), id, source }
        })
      }),
    )
    .sort(byStart)
}

/** Gray is what has no color. */
const colors = optionColors.filter((c) => c !== 'gray')
const colorAt = (i: number) => colors[i % colors.length] as OptionColor

/** A color for each thing told apart: a database on a project's calendar, a project on that of all. */
export type Group<K> = { readonly key: K; readonly title: string; readonly color: OptionColor }

/** The databases that are on the calendar, in the order of the tree; those the tree does not have go last. */
export function databasesOf(
  sources: readonly Pick<Source, 'nodeId' | 'title'>[],
  nodes: readonly { readonly id: NodeId; readonly parentId: NodeId | null }[],
): Group<NodeId>[] {
  const under = Map.groupBy(nodes, (n) => n.parentId)
  const inTree: NodeId[] = []
  const walk = (parent: NodeId | null) => {
    for (const n of under.get(parent) ?? []) {
      inTree.push(n.id)
      walk(n.id)
    }
  }
  walk(null)
  const at = (id: NodeId) => {
    const i = inTree.indexOf(id)
    return i < 0 ? inTree.length : i
  }
  const titles = new Map(sources.map((s) => [s.nodeId, s.title]))
  return [...titles]
    .sort(([a], [b]) => at(a) - at(b) || (a < b ? -1 : 1))
    .map(([key, title], i) => ({ key, title, color: colorAt(i) }))
}

/**
 * The projects that have something to put on a calendar, in the order they were made, which their ids are
 * in. What is turned off is among them, and the order of the sidebar is not looked at, so no color moves
 * when either changes.
 */
export function projectGroups(
  sources: readonly Pick<Source, 'projectId'>[],
  names: ReadonlyMap<ProjectId, string>,
): Group<ProjectId>[] {
  return [...new Set(sources.map((s) => s.projectId))]
    .sort()
    .map((key, i) => ({ key, title: names.get(key) ?? '', color: colorAt(i) }))
}

export const LONGEST_DAYS = 400
export const MORE_DAYS = 30

const after = (day: string, days: number) => dayOf(dayNumber(day) + days)

/** Every cell a month is drawn with. */
export function monthCells(month: string): DayRange {
  const weeks = weeksOf(month)
  return { from: weeks[0]?.[0] as string, to: after(weeks.at(-1)?.[6] as string, 1) }
}
/** Those, and the ones of the month before and after it, so turning a page shows at once. */
export const monthRange = (month: string): DayRange => ({
  from: monthCells(monthFrom(month, -1)).from,
  to: monthCells(monthFrom(month, 1)).to,
})

/** How far a list has been opened: days before today, and days from today on. */
export type Span = { readonly back: number; readonly ahead: number }
export const firstSpan: Span = { back: 0, ahead: MORE_DAYS }

export function widen({ back, ahead }: Span, which: keyof Span): Span {
  const days = Math.min(MORE_DAYS, LONGEST_DAYS - back - ahead)
  return which === 'back' ? { back: back + days, ahead } : { back, ahead: ahead + days }
}
export const isWidest = ({ back, ahead }: Span) => back + ahead >= LONGEST_DAYS

export const listRange = (today: string, { back, ahead }: Span): DayRange => ({
  from: after(today, -back),
  to: after(today, ahead),
})

export type ListDay = {
  readonly day: string
  /** `until`: the last day of what lasts past the day it starts on. */
  readonly entries: readonly { readonly item: Item; readonly until: string | null }[]
}

/**
 * The list's days, those with nothing left out, each item once: on the day it starts. One that started before
 * the list does is on today while it goes on, and on the first day otherwise.
 */
export function daysOf(items: readonly Item[], { from, to }: DayRange, today: string): ListDay[] {
  const days = new Map<string, { item: Item; until: string | null }[]>()
  for (const item of items) {
    const start = item.start.slice(0, 10)
    const last = endDrawn({ start: item.start, end: item.end ?? null })?.slice(0, 10) ?? start
    if (start >= to || last < from) continue
    const day = start >= from ? start : last >= today ? today : from
    const entries = days.get(day) ?? []
    days.set(day, entries)
    entries.push({ item, until: last > start ? last : null })
  }
  return [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, entries]) => ({ day, entries }))
}
