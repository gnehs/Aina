import { a1 } from './wire'

/** A zero-based, inclusive rectangle. */
export type Rect = { readonly r0: number; readonly c0: number; readonly r1: number; readonly c1: number }

export function columnIndex(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

const cellRef = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/

/** Parses `B3` or `B3:D10` (either corner order). Returns null when it is not A1 notation. */
export function parseRange(text: string): Rect | null {
  const parts = text.trim().split(':')
  if (parts.length < 1 || parts.length > 2) return null
  const cells = parts.map((p) => cellRef.exec(p.trim()))
  if (cells.some((m) => !m)) return null
  const [a, b = a] = cells.map((m) => ({ r: Number(m?.[2]) - 1, c: columnIndex(m?.[1] ?? 'A') }))
  if (!a || !b || a.r < 0 || b.r < 0) return null
  return { r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) }
}

export const rectA1 = (r: Rect) =>
  r.r0 === r.r1 && r.c0 === r.c1 ? a1(r.r0, r.c0) : `${a1(r.r0, r.c0)}:${a1(r.r1, r.c1)}`

/** Where a row number (`5`) or a column letter (`C`) points, for structure edits. */
export function parseLine(text: string): { axis: 'row'; at: number } | { axis: 'col'; at: number } | null {
  const t = text.trim()
  if (/^\d{1,7}$/.test(t) && Number(t) >= 1) return { axis: 'row', at: Number(t) - 1 }
  if (/^[A-Za-z]{1,3}$/.test(t)) return { axis: 'col', at: columnIndex(t) }
  return null
}
