/**
 * Whether `now` (ms) is at or past `at`, an ISO time or ms. A time that does not parse counts as past,
 * so a broken expiry ends access instead of granting it forever (`NaN <= now` is false).
 */
export function isPast(at: string | number, now: number): boolean {
  const t = typeof at === 'number' ? at : Date.parse(at)
  return !(now < t)
}

/** An ISO time a person or caller supplied, checked before it is stored. */
export function isValidTime(at: string): boolean {
  return !Number.isNaN(Date.parse(at))
}
