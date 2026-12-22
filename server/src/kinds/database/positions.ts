/**
 * Where rows and columns sit: base-36 keys compared as strings, as in core/positions.ts. Tables grow by
 * appending one row at a time for years, so keys at the end count upward: a letter that says how many
 * digits follow, then the number (a1 … az, b01 … bzz, c001 …). The ten-thousandth appended row has a
 * four-character key.
 */
import { between } from '../../core/positions'

const digits = '0123456789abcdefghijklmnopqrstuvwxyz'
const FIRST = 'a1'

/** A key after `last` (null: an empty list), for appending. */
export function keyAfter(last: string | null): string {
  const length = last === null ? 0 : digits.indexOf(last.charAt(0)) - 9
  if (last === null || length < 1) return FIRST
  const number = last.slice(1, 1 + length).padEnd(length, '0')
  const next = Number.parseInt(number, 36) + 1
  // Keys never end in 0 (core/positions.ts), so a number that would is skipped.
  const text = (next % 36 === 0 ? next + 1 : next).toString(36).padStart(length, '0')
  if (text.length === length) return last.charAt(0) + text
  return `${digits.charAt(length + 10)}${'0'.repeat(length)}1`
}

/** `n` keys in order between two neighbours, spread evenly; `after` null means the end of the list. */
export function keysBetween(before: string | null, after: string | null, n: number): string[] {
  if (n <= 0) return []
  if (after === null) {
    return keysAfter(before, n)
  }
  const mid = between(before, after)
  const left = Math.floor((n - 1) / 2)
  return [...keysBetween(before, mid, left), mid, ...keysBetween(mid, after, n - 1 - left)]
}

function keysAfter(last: string | null, n: number): string[] {
  const out: string[] = []
  let key = last
  for (let i = 0; i < n; i++) {
    key = keyAfter(key)
    out.push(key)
  }
  return out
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
