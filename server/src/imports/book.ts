/** A worksheet of an opened Excel file as the rows of a table. */
import ExcelJS from 'exceljs'
import { text } from '../core/text'
import { columnName, type Losses, Unreadable, type Value, worksheetLimits } from './shape'
import type { Grid } from './table'
import { type Book, cellsIn, rowsIn, serialOf } from './xlsx'

const { ValueType } = ExcelJS
const lose = text.imports.lost

type Result = { readonly value: string | number | boolean | null; readonly error: boolean }

function resultOf(r: unknown): Result {
  if (r instanceof Date) return { value: serialOf(r), error: false }
  if (typeof r === 'string' || typeof r === 'number' || typeof r === 'boolean') return { value: r, error: false }
  if (typeof r === 'object' && r !== null && 'error' in r) return { value: String(r.error), error: true }
  return { value: null, error: false }
}

export function partsLost({ has }: Book, lost: Losses) {
  if (has.pictures) lost.add(lose.pictures, undefined, has.pictures)
  if (has.charts) lost.add(lose.charts, undefined, has.charts)
  if (has.pivots) lost.add(lose.pivots, undefined, has.pivots)
  if (has.macros) lost.add(lose.macros)
  if (has.threads) lost.add(lose.threads, undefined, has.threads)
}

const two = (n: number) => String(n).padStart(2, '0')

/** A moment on the wall clock, to the minute. One without a day is a time and stays text. */
function dateValue(d: Date): Value {
  if (Number.isNaN(d.getTime())) return null
  const m = new Date(Math.round(d.getTime() / 60_000) * 60_000)
  const time = `${two(m.getUTCHours())}:${two(m.getUTCMinutes())}`
  if (serialOf(m) < 1) return time
  const day = `${String(m.getUTCFullYear()).padStart(4, '0')}-${two(m.getUTCMonth() + 1)}-${two(m.getUTCDate())}`
  return { date: time === '00:00' ? day : `${day}T${time}` }
}

function gridValue(cell: ExcelJS.Cell, where: () => string, lost: Losses): Value {
  if (cell.type === ValueType.Merge || cell.type === ValueType.Null) return null
  if (cell.type === ValueType.Formula) {
    const r: unknown = cell.result
    if (r === undefined || r === null) return { uncomputed: true }
    if (r instanceof Date) return dateValue(r)
    const { value, error } = resultOf(r)
    return error ? { error: String(value) } : value
  }
  const v = cell.value
  if (v instanceof Date) return dateValue(v)
  if (typeof v !== 'object' || v === null) return v ?? null
  if ('error' in v) return { error: String(v.error) }
  if ('hyperlink' in v) {
    if (v.hyperlink !== cell.text) lost.add(lose.linkAddress, where())
    return cell.text
  }
  return cell.text
}

/** One worksheet's values. What a table has no place for is said to be left behind. */
export function toGrid(ws: ExcelJS.Worksheet, lost: Losses): Grid {
  const grid: Value[][] = []
  let notes = 0
  let cells = 0
  for (const row of rowsIn(ws)) {
    const values: Value[] = []
    for (const cell of cellsIn(row)) {
      const c = Number(cell.col) - 1
      const value = gridValue(cell, () => `${columnName(c)}${row.number}`, lost)
      if (cell.type !== ValueType.Merge && cell.note) notes++
      if (value === null || value === '') continue
      const { rows, columns } = worksheetLimits
      if (row.number > rows || c >= columns || ++cells > worksheetLimits.cells) {
        throw new Unreadable(text.imports.unreadable.sheetTooBig(ws.name, rows, columns))
      }
      while (values.length < c) values.push(null)
      values[c] = value
    }
    while (grid.length < row.number - 1) grid.push([])
    grid[row.number - 1] = values
  }
  if (notes) lost.add(lose.notes, undefined, notes)
  const merged = ws.model.merges?.length ?? 0
  if (merged) lost.add(lose.merged, undefined, merged)
  return grid
}
