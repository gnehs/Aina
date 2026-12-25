/** What a month is drawn from, and where each thing goes in it. It knows nothing of where an item comes from. */
import type { OptionColor } from '../../../../../server/src/kinds/database/model'
import { type Dates, dayNumber, endDrawn } from './dates'

export type CalendarItem = {
  /** Unlike every other in the same month; not necessarily the id of a row. */
  readonly id: string
  readonly title: string
  /** As it is stored: a day, or a day and a time. No time zone. */
  readonly start: string
  /** The last day it is on. One before the start is not drawn. */
  readonly end?: string | undefined
  readonly color?: OptionColor | undefined
  /** Where it is from, for whoever cannot see its color. */
  readonly from?: string | undefined
  /** Whether it can be dragged, or moved by key, to another day. */
  readonly movable: boolean
}

/** The first and last day an item is on, as stored. */
export const spanOf = ({ start, end }: CalendarItem | Dates): readonly [string, string] => [
  start,
  endDrawn({ start, end: end ?? null }) ?? start,
]

/** Whether something that lasts from `start` to `end` is on any day of a month. */
export const touches = ([start, end]: readonly [string, string], month: string) =>
  start.slice(0, 7) <= month.slice(0, 7) && end.slice(0, 7) >= month.slice(0, 7)

/** One week's piece of an item, on the day where that piece begins. */
export type Segment = {
  readonly item: CalendarItem
  /** How many days of this week it covers. */
  readonly days: number
  /** It began before this piece, or goes on after it. */
  readonly before: boolean
  readonly after: boolean
  /** The first piece of the item that is on the screen: the one a keyboard and a screen reader meet. */
  readonly lead: boolean
}

export type DayLayout = {
  readonly day: string
  /** Everything on this day, what lasts longer than a day first and then by time, shown or not. */
  readonly all: readonly CalendarItem[]
  /** From the top, a layer each: what begins here, or null where the layer is taken from an earlier day or empty. */
  readonly slots: readonly (Segment | null)[]
  /** How many of `all` there was no room for. */
  readonly more: number
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Each day of `weeks`, with `room` layers to a day. A day that overflows gives its last layer to saying so. */
export function layoutMonth(
  weeks: readonly (readonly string[])[],
  items: readonly CalendarItem[],
  room: number,
): DayLayout[][] {
  const spans = items.map((item) => {
    const [from, to] = spanOf(item)
    return { item, from: dayNumber(from), to: dayNumber(to), time: item.start.slice(11) }
  })
  const long = (s: { from: number; to: number }) => (s.to > s.from ? 1 : 0)
  spans.sort((a, b) => long(b) - long(a) || (long(a) ? a.from - b.from || b.to - a.to : 0) || compare(a.time, b.time))
  const seen = new Set<string>()
  return weeks.map((week) => {
    const monday = dayNumber(week[0] as string)
    const taken: boolean[][] = week.map(() => [])
    /** The first layer of each day with nothing in it. */
    const free = week.map(() => 0)
    const placed = spans
      .filter((s) => s.from < monday + week.length && s.to >= monday)
      .map((s) => {
        const first = Math.max(0, s.from - monday)
        const last = Math.min(week.length - 1, s.to - monday)
        const covered = taken.slice(first, last + 1)
        let layer = Math.max(...free.slice(first, last + 1))
        while (covered.some((day) => day[layer])) layer++
        covered.forEach((day, i) => {
          day[layer] = true
          let next = free[first + i] as number
          while (day[next]) next++
          free[first + i] = next
        })
        return { ...s, first, last, layer, hidden: false }
      })
    // A piece is shown whole or not at all, and a day that hides one loses a layer, which can hide another.
    const crowded = week.map(() => false)
    for (let again = true; again; ) {
      again = false
      for (const p of placed) {
        if (p.hidden) continue
        for (let c = p.first; c <= p.last; c++) p.hidden ||= p.layer >= (crowded[c] ? room - 1 : room)
        if (!p.hidden) continue
        again = true
        crowded.fill(true, p.first, p.last + 1)
      }
    }
    const days = week.map((day, c) => {
      const here = placed.filter((p) => p.first <= c && c <= p.last).sort((a, b) => a.layer - b.layer)
      return { day, here, slots: [] as (Segment | null)[] }
    })
    for (const p of placed) {
      if (p.hidden) continue
      for (let c = p.first; c <= p.last; c++) {
        const slots = days[c]?.slots as (Segment | null)[]
        while (slots.length <= p.layer) slots.push(null)
      }
      const slots = days[p.first]?.slots as (Segment | null)[]
      slots[p.layer] = {
        item: p.item,
        days: p.last - p.first + 1,
        before: p.from < monday,
        after: p.to >= monday + week.length,
        lead: !seen.has(p.item.id),
      }
      seen.add(p.item.id)
    }
    return days.map(({ day, here, slots }) => ({
      day,
      all: here.map((p) => p.item),
      slots,
      more: here.filter((p) => p.hidden).length,
    }))
  })
}

/** Everything on one day, in the order a month has it, whichever month that is. */
export const itemsOn = (day: string, items: readonly CalendarItem[]): readonly CalendarItem[] =>
  layoutMonth([[day]], items, 1)[0]?.[0]?.all ?? []

/** Where to look when `month` has nothing: the nearest day that has. */
export function nearestTo(items: readonly CalendarItem[], month: string): string | null {
  const from = dayNumber(month)
  const here = month.slice(0, 7)
  let best: string | null = null
  for (const item of items) {
    const [start, end] = spanOf(item)
    if (touches([start, end], month)) return null
    const day = (end.slice(0, 7) < here ? end : start).slice(0, 10)
    if (best === null || Math.abs(dayNumber(day) - from) < Math.abs(dayNumber(best) - from)) best = day
  }
  return best
}
