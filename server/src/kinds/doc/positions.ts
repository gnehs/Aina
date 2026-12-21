/**
 * Where blocks sit in a document: base-36 keys compared as strings, the same scheme as the tree
 * (core/positions.ts), so inserting a paragraph writes that one row and nothing else moves.
 */
import { between } from '../../core/positions'

const digits = '0123456789abcdefghijklmnopqrstuvwxyz'

/**
 * The shortest key after `a` with nothing above it. Raising the first digit that can be raised keeps
 * keys short when someone types paragraph after paragraph at the end; `between(a, null)` halves the
 * remaining room each time and grows a character every few paragraphs.
 */
export function keyAfter(a: string | null): string {
  if (a === null) return between(null, null)
  for (let i = 0; i < a.length; i++) {
    const d = digits.indexOf(a.charAt(i))
    if (d < digits.length - 1) return a.slice(0, i) + digits.charAt(d + 1)
  }
  return `${a}1`
}

/**
 * `n` keys in order strictly between `a` and `b`, spread evenly so a long paste or a 2000-paragraph
 * import gets keys a few characters long. With `b` null the last key is the end itself.
 */
export function keysBetween(a: string | null, b: string | null, n: number): string[] {
  if (n <= 0) return []
  if (b === null) {
    const end = a === null ? between(null, null) : keyAfter(a)
    return [...keysBetween(a, end, n - 1), end]
  }
  const mid = between(a, b)
  const left = Math.floor((n - 1) / 2)
  return [...keysBetween(a, mid, left), mid, ...keysBetween(mid, b, n - 1 - left)]
}
