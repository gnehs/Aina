import { columnIndex } from './a1'
import type { CellJson } from './wire'

/** One place a formula names, by zero-based position. An axis is null when it takes the whole of it (`A:A`). */
export type Ref = {
  /** The tab's name as written, or null for the formula's own tab. */
  readonly tab: string | null
  readonly rows: readonly [number, number] | null
  readonly cols: readonly [number, number] | null
}

/** Univer writes the workbook's id in front in some places (a dropdown's source); there is only one. */
const tabName = String.raw`(?:'(?:\[[^\]]*\])?((?:[^']|'')+)'|(?:\[[^\]]*\])?([^\s'"!+\-*/^&=<>(),;:{}%#@[\]]+))!`
const cell = String.raw`\$?([A-Za-z]{1,3})\$?(\d{1,7})`
const place = String.raw`(?:${cell}(?::${cell})?|\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})|\$?(\d{1,7}):\$?(\d{1,7}))`
/** Not inside a longer name (`Q1_total`, `LOG10(`), and not the tail of one. */
const reference = new RegExp(String.raw`(?<![\p{L}\p{N}_.$!'\]])(?:${tabName})?${place}(?![\p{L}\p{N}_.(!])`, 'gu')

const span = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const

/** The cells and ranges a formula names. Text in quotes is not a reference; `INDIRECT("A5")` names nothing. */
export function refsOf(formula: string): Ref[] {
  const out: Ref[] = []
  for (const m of formula.replace(/"(?:[^"]|"")*"/g, '""').matchAll(reference)) {
    const [, quoted, plain, c0, r0, c1 = c0, r1 = r0, ca, cb, ra, rb] = m
    const tab = quoted?.replaceAll("''", "'") ?? plain ?? null
    if (c0 && c1) {
      out.push({ tab, rows: span(Number(r0) - 1, Number(r1) - 1), cols: span(columnIndex(c0), columnIndex(c1)) })
    } else if (ca && cb) out.push({ tab, rows: null, cols: span(columnIndex(ca), columnIndex(cb)) })
    else if (ra && rb) out.push({ tab, rows: span(Number(ra) - 1, Number(rb) - 1), cols: null })
  }
  return out
}

/** The formula of a cell, or null. A cell filled from another holds only the shared formula's id. */
export const formulaOf = (cell: CellJson | null): string | null => (typeof cell?.f === 'string' ? cell.f : null)
export const sharedOf = (cell: CellJson | null): string | null =>
  typeof cell?.f !== 'string' && typeof cell?.si === 'string' ? cell.si : null

export type Order = { readonly rows: readonly number[]; readonly cols: readonly number[] }

/**
 * Whether a reference written for the order `was` would point at other cells in `now`: one of its ends
 * holds another row or column. Lines moving about inside a range do not change what it covers.
 */
export function moves(ref: Ref, was: Order, now: Order): boolean {
  const shifted = (at: readonly [number, number] | null, a: readonly number[], b: readonly number[]) =>
    at?.some((p) => a[p] !== b[p]) ?? false
  return shifted(ref.rows, was.rows, now.rows) || shifted(ref.cols, was.cols, now.cols)
}
