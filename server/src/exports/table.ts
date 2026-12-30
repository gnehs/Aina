/** Tables as a workbook with real dates, numbers and booleans, or one as CSV. */
import type { Writable } from 'node:stream'
import ExcelJS from 'exceljs'
import { text } from '../core/text'
import { type Losses, losses } from '../imports/shape'
import { type CellValue, type Column, cellText, idsOf, namedValue, refOf } from '../kinds/database/model'
import { BOM, csvLine } from './csv'
import { type TableHead, xmlSafe } from './shape'

type Cells = Readonly<Record<string, CellValue>>
const t = text.exports.lost

/** How several options are written in one cell; the importer splits on the same mark. */
const nameList = (value: CellValue, column: Column) => (namedValue(value, column) as string[]).join('、')

/** Excel counts days from 1899-12-30 and wrongly calls 1900 a leap year, so earlier dates cannot be kept as dates. */
const excelFrom = '1900-03-01'

function dateOf(value: string): Date | null {
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0] = value.split(/[-T:]/).map(Number)
  return value < excelFrom ? null : new Date(Date.UTC(y, mo - 1, d, h, mi))
}

/** Names Excel accepts: 31 characters, none of `[]:*?/\`, no apostrophe at either end, unique whatever the case. */
export function tabNames(names: readonly string[]): string[] {
  const taken = new Set<string>(['history'])
  const clip = (s: string, n: number) => {
    const cut = s.slice(0, n)
    return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
  }
  return names.map((name) => {
    const bare = name.replace(/[[\]:*?/\\]|\p{Cc}/gu, '_').replace(/^'+|'+$/g, '')
    const base = clip(bare.toWellFormed(), 31).replace(/'+$/, '') || text.exports.unnamedTab
    let free = base
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${clip(base, 31 - ` (${n})`.length)} (${n})`
    taken.add(free.toLowerCase())
    return free
  })
}

/** One worksheet to a table. */
export async function writeTableXlsx(out: Writable, tables: readonly TableHead[], rows: readonly Cells[]) {
  const lost = losses()
  // Streamed: 50,000 rows of 100 columns would not fit in memory as a whole workbook.
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true })
  const tabs = tabNames(tables.map((t) => t.name))
  let from = 0
  for (const [i, head] of tables.entries()) {
    if (tabs[i] !== head.name) lost.add(t.tabRenamed, head.name)
    const ws = book.addWorksheet(tabs[i], { views: [{ state: 'frozen', ySplit: 1 }] })
    writeSheet(ws, head, rows, from, tables.length > 1 ? `${head.name} ` : '', lost)
    ws.commit()
    from += head.rows
  }
  await book.commit()
  return lost.list()
}

/** `from`: where this table's rows start among all of them. `place` goes before every place something is lost at. */
function writeSheet(
  ws: ExcelJS.Worksheet,
  head: TableHead,
  rows: readonly Cells[],
  from: number,
  place: string,
  lost: Losses,
): void {
  const { columns, widths } = head
  ws.columns = columns.map((c) => ({
    width: widths[c.id] ? Math.max(4, ((widths[c.id] ?? 0) - 5) / 7) : c.type === 'text' ? 28 : 16,
  }))
  const words = (s: string, where: string) => {
    const safe = xmlSafe(s)
    if (safe !== s) lost.add(t.controlChars, where)
    return safe.slice(0, 32_767)
  }
  const titles = ws.addRow(columns.map((c) => words(c.name, `${place}${c.name}`)))
  titles.font = { bold: true }
  titles.commit()
  for (let i = 0; i < head.rows; i++) {
    const cells = rows[from + i] ?? {}
    const row = ws.addRow([])
    for (const [j, column] of columns.entries()) {
      const value = cells[column.id]
      if (value === undefined) {
        if (column.type === 'bool') row.getCell(j + 1).value = false
        continue
      }
      const cell = row.getCell(j + 1)
      const where = `${place}${column.name} ${i + 2}`
      switch (column.type) {
        case 'number':
        case 'bool':
          cell.value = value as number | boolean
          break
        case 'date': {
          const date = dateOf(String(value))
          if (date) {
            cell.value = date
            cell.numFmt = String(value).includes('T') ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd'
          } else {
            cell.value = cellText(value, column)
            lost.add(t.oldDate, where)
          }
          break
        }
        case 'url': {
          const url = words(String(value), where)
          cell.value = url.length <= 2000 ? { text: url, hyperlink: url } : url
          break
        }
        case 'select':
          cell.value = words(String(namedValue(value, column)), where)
          break
        case 'relation':
        case 'file': {
          cell.value = words(cellText(value, column), where)
          if (idsOf(value).some((id) => /[,，、;；\n]/.test(refOf(column, id)?.name ?? ''))) {
            lost.add(t.separatorInOption, where)
          }
          break
        }
        case 'multi':
          cell.value = words(nameList(value, column), where)
          if (idsOf(value).some((id) => /[,，、;；\n]/.test(String(namedValue(id, { ...column, type: 'select' }))))) {
            lost.add(t.separatorInOption, where)
          }
          break
        default:
          cell.value = words(String(value), where)
      }
    }
    row.commit()
  }
}

export async function writeTableCsv(out: Writable, columns: readonly Column[], rows: readonly Cells[]) {
  const lost = losses()
  out.write(BOM)
  out.write(csvLine(columns.map((c) => c.name)))
  for (const cells of rows) {
    out.write(
      csvLine(
        columns.map((column) => {
          const value = cells[column.id]
          if (value === undefined) return column.type === 'bool' ? false : null
          if (column.type === 'number' || column.type === 'bool') return value as number | boolean
          if (column.type === 'multi') return nameList(value, column)
          return cellText(value, column)
        }),
      ),
    )
  }
  return lost.list()
}
