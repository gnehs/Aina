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
