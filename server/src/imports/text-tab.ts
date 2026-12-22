/** Rows of text as one worksheet: numbers and dates become ones when nothing about them would change. */
import { text } from '../core/text'
import { readDate } from '../kinds/database/model'
import { type CellJson, limits } from '../kinds/sheet/wire'
import { type BookTab, Unreadable } from './shape'

const day = 86_400_000

function cellOf(s: string): CellJson {
  const v = s.trim()
  if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/.test(v)) return { v: Number(v), t: 2 }
  const date = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(v) ? readDate(v) : null
  if (date) {
    const [mark, wide] = [v.includes('/') ? '/' : '-', /^\d{4}.\d\d.\d\d$/.test(v)]
    const pattern = ['yyyy', wide ? 'mm' : 'm', wide ? 'dd' : 'd'].join(mark)
    return { v: (Date.parse(`${date}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / day, t: 2, s: { n: { pattern } } }
  }
  // Anything else that reads like a number (0912345678, 1,200) stays the text it is.
  return { v: s, t: /^[-+]?[\d.,]+%?$/.test(v) ? 4 : 1 }
}

export function textTab(rows: readonly (readonly string[])[]): BookTab {
  const cells: [number, number, CellJson][] = []
  let width = 0
  for (const [r, row] of rows.entries()) {
    for (const [c, s] of row.entries()) {
      if (s === '') continue
      cells.push([r, c, cellOf(s.slice(0, 50_000))])
      width = Math.max(width, c + 1)
      if (cells.length > limits.cells) throw new Unreadable(text.imports.unreadable.tooManyCells(limits.cells))
    }
  }
  if (rows.length > limits.rows || width > limits.columns) {
    throw new Unreadable(text.imports.unreadable.sheetTooBig(text.sheet.firstTab, limits.rows, limits.columns))
  }
  if (cells.length === 0) throw new Unreadable(text.imports.unreadable.empty)
  return {
    name: text.sheet.firstTab,
    settings: {},
    rowCount: Math.min(limits.rows, Math.max(rows.length + 50, 100)),
    columnCount: Math.min(limits.columns, Math.max(width + 5, 20)),
    cells,
    merges: [],
    rowData: [],
    colData: [],
    notes: [],
    rules: [],
  }
}
