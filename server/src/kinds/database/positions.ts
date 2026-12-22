/**
 * Where rows and columns sit: base-36 keys compared as strings, as in core/positions.ts. Rows are put
 * at the end, on top, or after the same row for years, so keys count: a head says how many digits
 * follow, then comes a number. From the first key a1 on, up is a2 … az, b01 … bzz, c001 …, and down is
 * 9z … 91, 8zz … 801, 7zzz …. Between two neighbours with no number left, a key goes under the first
 * of them and counts there: a1a1, a1a2 …. So the key of the ten-thousandth row put in one place has a
 * few characters more than its neighbour's, not thousands.
 */
import { between } from '../../core/positions'

const digits = '0123456789abcdefghijklmnopqrstuvwxyz'
const FIRST = 'a1'
const MIDDLE = digits.indexOf('a')

const lengthAfter = (head: number) => (head >= MIDDLE ? head - MIDDLE + 1 : MIDDLE - head)

/** A key as the numbers it is made of. One made another way may lack digits at the end; they count as 0. */
function partsOf(key: string): string[] {
  const parts: string[] = []
  for (let at = 0; at < key.length; ) {
    const end = at + 1 + lengthAfter(digits.indexOf(key.charAt(at)))
    parts.push(key.slice(at, end))
    at = end
  }
  return parts
}

/** The number after or before this one, or null past the last there is. */
function step(part: string, by: 1 | -1): string | null {
  const head = digits.indexOf(part.charAt(0))
  const number = [...part.slice(1).padEnd(lengthAfter(head), '0')].map((d) => digits.indexOf(d))
  const [last, first] = by === 1 ? [35, 0] : [0, 35]
  let i = number.length - 1
  while (number[i] === last) number[i--] = first
  const digit = number[i]
  if (digit !== undefined) {
    number[i] = digit + by
    const next = digits.charAt(head) + number.map((d) => digits.charAt(d)).join('')
    // Keys never end in 0 (core/positions.ts), so a number that would is skipped.
    return next.endsWith('0') ? step(next, by) : next
  }
  const beyond = digits.charAt(head + by)
  if (beyond === '') return null
  const length = lengthAfter(head + by)
  return beyond + (by === 1 ? '1'.padStart(length, '0') : 'z'.repeat(length))
}

/** A key between two neighbours, as short as counting on from either of them makes it. */
function keyBetween(before: string | null, after: string | null): string {
  if (before === null && after === null) return FIRST
  const fits = (key: string) => (before === null || key > before) && (after === null || key < after)
  // Counting on inside what both start with leaves the space between them.
  let shared = 0
  while (before !== null && after !== null && before.charAt(shared) === after.charAt(shared)) shared++
  for (const [neighbour, by] of [
    [before, 1],
    [after, -1],
  ] as const) {
    let outer = ''
    for (const part of partsOf(neighbour ?? '')) {
      const next = outer.length + part.length <= shared ? null : step(part, by)
      if (next !== null && fits(outer + next)) return outer + next
      outer += part
    }
  }
  const under = (before ?? '') + FIRST
  return fits(under) ? under : between(before, after)
}

/** `n` keys in order between two neighbours; `after` null means the end of the list. */
export function keysBetween(before: string | null, after: string | null, n: number): string[] {
  const keys: string[] = []
  for (let i = 0; i < n; i++) keys.push(keyBetween(keys.at(-1) ?? before, after))
  return keys
}

/**
 * `n` keys that put new items at index `at` of `rest`, which is in order. An undo can bring back a key
 * that was given out again meanwhile; the next key that is really larger is the neighbour then.
 */
export function keysAt(rest: readonly { readonly pos: string }[], at: number, n: number): string[] {
  const before = rest[at - 1]?.pos ?? null
  const next = rest.slice(at).find((r) => before === null || r.pos > before)
  return keysBetween(before, next?.pos ?? null, n)
}

export const byPos = (a: { pos: string; id: string }, b: { pos: string; id: string }) =>
  a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
