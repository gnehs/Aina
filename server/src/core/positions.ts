/**
 * Fractional positions for drag ordering: a key strictly between two neighbours, so moving one item
 * writes one row. Keys are base-36 digit strings compared as plain strings and never end in '0'.
 */
const digits = '0123456789abcdefghijklmnopqrstuvwxyz'

export function between(before: string | null, after: string | null): string {
  const a = before ?? ''
  if (after !== null && a >= after) throw new Error(`between: "${a}" is not before "${after}"`)
  return midpoint(a, after)
}

/** Positions for n items appended in order after `last`. */
export function spread(last: string | null, n: number): string[] {
  const out: string[] = []
  let prev = last
  for (let i = 0; i < n; i++) {
    prev = between(prev, null)
    out.push(prev)
  }
  return out
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0
    while ((a.charAt(n) || '0') === b.charAt(n)) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = a ? digits.indexOf(a.charAt(0)) : 0
  const db = b !== null ? digits.indexOf(b.charAt(0)) : digits.length
  if (db - da > 1) return digits.charAt(Math.round((da + db) / 2))
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return digits.charAt(da) + midpoint(a.slice(1), null)
}
