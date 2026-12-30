/**
 * An Excel file as ExcelJS reads it, after mending what ExcelJS 4.4 gets wrong (decision 15-6): comment
 * parts it only finds under fixed names, plain comments it reads as empty, and validation over a whole
 * column, which it unfolds into a million cells. What a table has no use for is taken out first.
 */
import ExcelJS from 'exceljs'
import type JSZip from 'jszip'
import { text } from '../core/text'
import { Unreadable } from './shape'
import { attributes, openZip, partsLike, partText } from './zip'

export type Book = {
  readonly sheets: readonly ExcelJS.Worksheet[]
  readonly has: { readonly [K in 'pictures' | 'charts' | 'pivots' | 'macros' | 'threads']: number }
}

/** Takes all drawings and rules out of every worksheet before ExcelJS sees them, and moves comments where it looks. */
async function prepare(zip: JSZip): Promise<void> {
  for (const name of partsLike(zip, /^xl\/worksheets\/[^/]+\.xml$/)) {
    const plain = (await partText(zip, name))
      .replace(/<dataValidations\b[\s\S]*?<\/dataValidations>/g, '')
      .replace(/<conditionalFormatting\b[\s\S]*?<\/conditionalFormatting>/g, '')
      .replace(/<extLst\b[\s\S]*?<\/extLst>/g, '')
      .replace(/<drawing\b[^>]*\/>/g, '')
      .replace(/<tableParts\b[\s\S]*?<\/tableParts>/g, '')
    zip.file(name, plain)
  }

  let comments = 0
  for (const name of partsLike(zip, /^xl\/worksheets\/_rels\/.*\.rels$/)) {
    let xml = await partText(zip, name)
    const moves: { from: string; to: string }[] = []
    xml = xml.replace(/<Relationship\b[^>]*>/g, (tag) => {
      const attrs = attributes(tag)
      const [type = '', target = ''] = [attrs.get('Type'), attrs.get('Target')]
      if (/\/hyperlink$/.test(type)) return tag
      if (!/\/comments$/.test(type)) return ''
      const from = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\.\//, '')}`
      const to = `xl/comments9${String(comments++).padStart(4, '0')}.xml`
      moves.push({ from, to })
      return tag.replace(/Target="[^"]*"/, `Target="../${to.slice(3)}"`)
    })
    for (const { from, to } of moves) {
      const body = await partText(zip, from)
      zip.remove(from)
      zip.file(to, body.replace(/<text>\s*(<t\b[^>]*>[\s\S]*?<\/t>)\s*<\/text>/g, '<text><r>$1</r></text>'))
    }
    zip.file(name, xml)
  }
}

export async function openBook(bytes: Uint8Array): Promise<Book> {
  const zip = await openZip(bytes)
  if (!zip.file('xl/workbook.xml')) {
    throw new Unreadable(zip.file('xl/workbook.bin') ? text.imports.unreadable.xlsb : text.imports.unreadable.damaged)
  }
  const has = {
    pictures: partsLike(zip, /^xl\/media\//).length,
    charts: partsLike(zip, /^xl\/charts\/chart[^/]*\.xml$/).length,
    pivots: partsLike(zip, /^xl\/pivotTables\/[^/]+\.xml$/).length,
    macros: partsLike(zip, /^xl\/vbaProject\.bin$/).length,
    threads: partsLike(zip, /^xl\/threadedComments\/[^/]+\.xml$/).length,
  }
  await prepare(zip)
  zip.remove('xl/media')
  zip.remove('xl/drawings')
  zip.remove('xl/tables')

  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(await zip.generateAsync({ type: 'arraybuffer' }))
  } catch {
    throw new Unreadable(text.imports.unreadable.damaged)
  }
  if (book.worksheets.length === 0) throw new Unreadable(text.imports.unreadable.empty)
  return { sheets: book.worksheets, has }
}

const epoch = Date.UTC(1899, 11, 30)
export const serialOf = (d: Date) => (d.getTime() - epoch) / 86_400_000

/** The cells a row really has. ExcelJS leaves out cells with a style and no value unless it may invent all the others. */
export function cellsIn(row: ExcelJS.Row): ExcelJS.Cell[] {
  const cells: (ExcelJS.Cell | undefined)[] = Reflect.get(row, '_cells')
  return cells.filter((c) => c !== undefined)
}

/** The rows a worksheet really has, without the ones in between. */
export function rowsIn(ws: ExcelJS.Worksheet): ExcelJS.Row[] {
  const rows: (ExcelJS.Row | undefined)[] = Reflect.get(ws, '_rows')
  return rows.filter((r) => r !== undefined)
}
