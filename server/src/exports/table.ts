/** A database as a workbook with real dates, numbers and booleans, or as CSV. */
import ExcelJS from 'exceljs'
import { text } from '../core/text'
import { losses } from '../imports/shape'
import { type CellValue, type Column, cellText, idsOf, namedValue, refOf } from '../kinds/database/model'
import { BOM, csvLine } from './csv'
import { tabNames } from './formula'
import { xmlSafe } from './shape'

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

export async function writeTableXlsx(
  out: string,
  title: string,
  columns: readonly Column[],
  widths: Readonly<Record<string, number>>,
  rows: readonly Cells[],
) {
  const lost = losses()
  // Streamed: 50,000 rows of 100 columns would not fit in memory as a whole workbook.
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: out, useStyles: true })
  const ws = book.addWorksheet(tabNames([title])[0], { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = columns.map((c) => ({
    width: widths[c.id] ? Math.max(4, ((widths[c.id] ?? 0) - 5) / 7) : c.type === 'text' ? 28 : 16,
  }))
  const words = (s: string, where: string) => {
    const safe = xmlSafe(s)
    if (safe !== s) lost.add(t.controlChars, where)
    return safe.slice(0, 32_767)
  }
  const head = ws.addRow(columns.map((c) => words(c.name, c.name)))
  head.font = { bold: true }
  head.commit()
  for (const [i, cells] of rows.entries()) {
    const row = ws.addRow([])
    for (const [j, column] of columns.entries()) {
      const value = cells[column.id]
      if (value === undefined) {
        if (column.type === 'bool') row.getCell(j + 1).value = false
        continue
      }
      const cell = row.getCell(j + 1)
      const where = `${column.name} ${i + 2}`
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
  ws.commit()
  await book.commit()
  return lost.list()
}

export async function writeTableCsv(out: string, columns: readonly Column[], rows: readonly Cells[]) {
  const lost = losses()
  const file = Bun.file(out).writer()
  file.write(BOM)
  file.write(csvLine(columns.map((c) => c.name)))
  for (const [i, cells] of rows.entries()) {
    file.write(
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
    if (i % 1000 === 0) await file.flush()
  }
  await file.end()
  return lost.list()
}
