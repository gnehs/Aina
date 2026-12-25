/** A date typed without its year, 4/1 or 4月1日, said in full. Anything else comes back as it was. */
export function inYear(typed: string, year: string | number): string {
  const words = typed.normalize('NFKC').trim()
  const m = /^\d{1,2}(?:([-/.])\d{1,2}(?!\d|[-/.])|月\d{1,2}日)/.exec(words)
  return m ? `${year}${m[1] ?? '年'}${words}` : typed
}

export const today = (): string => {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

const DAY_MS = 86_400_000

/** Days since 1970 of a stored date, whatever time it has. The time zone plays no part. */
export const dayNumber = (value: string): number => Math.round(Date.parse(`${value.slice(0, 10)}T00:00:00Z`) / DAY_MS)
export const dayOf = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10)

/** Dates are stored with a year of four digits, so there is a first and a last day. */
const [FIRST_DAY, LAST_DAY] = [dayNumber('0001-01-01'), dayNumber('9999-12-31')]
export const clampDay = (n: number) => Math.min(LAST_DAY, Math.max(FIRST_DAY, n))

/** The same time on another day. */
export const onDay = (value: string, day: string): string => day + value.slice(10)

/** The first day of the month `by` months after the one this day is in. */
export function monthFrom(day: string, by = 0): string {
  const [y = 1970, m = 1] = day.split('-').map(Number)
  const months = Math.min(9999 * 12 + 11, Math.max(12, y * 12 + (m - 1) + by))
  const two = String((months % 12) + 1).padStart(2, '0')
  return `${String(Math.floor(months / 12)).padStart(4, '0')}-${two}-01`
}

/** 1 for Monday to 7 for Sunday. 1970 began on a Thursday. */
export const weekdayOf = (n: number): number => ((((n + 3) % 7) + 7) % 7) + 1

/** The whole weeks, Monday first, that a month is drawn in. */
export function weeksOf(month: string): string[][] {
  const first = dayNumber(month)
  const start = first - weekdayOf(first) + 1
  const end = dayNumber(monthFrom(month, 1))
  const weeks: string[][] = []
  for (let day = start; day < (end > first ? end : first + 31); day += 7) {
    weeks.push(Array.from({ length: 7 }, (_, i) => dayOf(day + i)))
  }
  return weeks
}

/** As they are stored; `end` is null when there is none. */
export type Dates = { readonly start: string; readonly end: string | null }
/** Where a bar ends. An end before the start is a slip, and there is no drawing it: the bar says where it starts and no more. */
export const endDrawn = ({ start, end }: Dates): string | null =>
  end !== null && end.slice(0, 10) >= start.slice(0, 10) ? end : null

/**
 * The day a timeline opens on, with room for so many days before and after it: today, or where the first of the
 * rows begins when none of them would be on the screen then.
 */
export function opensOn(rows: readonly Dates[], now: number, before: number, after: number): number {
  const seen = (row: Dates) =>
    dayNumber(row.start) < now + Math.floor(after) && dayNumber(endDrawn(row) ?? row.start) >= now - Math.floor(before)
  const [first] = rows
  return !first || rows.some(seen) ? now : dayNumber(first.start)
}

/** Where a drag leaves the start and end of something. Neither end can pass the other. One that is not drawn stays as it is, unless it is the end that is set. */
export function dragDates(dates: Dates, part: 'whole' | 'start' | 'end', days: number): Dates {
  const { start, end } = dates
  const drawn = endDrawn(dates)
  const [from, to] = [dayNumber(start), drawn === null ? null : dayNumber(drawn)]
  const last = to ?? from
  const at = (value: string, n: number) => onDay(value, dayOf(clampDay(n)))
  if (part === 'start') return { start: at(start, Math.min(from + days, last)), end }
  if (part === 'end') return { start, end: at(end ?? start.slice(0, 10), Math.max(last + days, from)) }
  return { start: at(start, from + days), end: end === null || to === null ? end : at(end, to + days) }
}
