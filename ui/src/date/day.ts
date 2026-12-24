/**
 * Days are `2026-04-01` and times `09:30`, the local calendar as written. Nothing here goes through UTC, so
 * no time zone can move a date to its neighbour, and plain string order is date order.
 */
const two = (n: number) => String(n).padStart(2, '0')

export const localDay = (now = new Date()) => `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`

/** The nearest of `value` within `min` and `max`; either may be missing. */
export const within = (value: string, min?: string, max?: string) =>
  min && value < min ? min : max && value > max ? max : value

export const halfHours: readonly string[] = Array.from(
  { length: 48 },
  (_, i) => `${two(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`,
)

export function parts(day: string) {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const date = Number(day.slice(8, 10))
  return { year, month, date, weekday: new Date(year, month - 1, date).getDay() }
}

/** A DateBar fills the days in between only for a span this long. A longer one shows just the days given. */
export const filledDays = 31

/** The days a strip shows: those in `values`, with the ones between them when they are close enough together. */
export function daysOf(values: readonly unknown[]): string[] {
  const given = [
    ...new Set(values.flatMap((v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? [v.slice(0, 10)] : []))),
  ].sort()
  const [first] = given
  const last = given.at(-1)
  if (!first || !last) return given
  const { year, month, date } = parts(first)
  const all: string[] = []
  for (let i = 0; i < filledDays; i++) {
    const day = localDay(new Date(year, month - 1, date + i))
    all.push(day)
    if (day === last) return all
  }
  return given
}
