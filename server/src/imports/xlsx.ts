/**
 * An Excel file as ExcelJS reads it, after mending what ExcelJS 4.4 gets wrong (decision 15-6): comment
 * parts it only finds under fixed names, plain comments it reads as empty, and validation over a whole
 * column, which it unfolds into a million cells. Validations are read here instead.
 */
import ExcelJS from 'exceljs'
import type JSZip from 'jszip'
import { text } from '../core/text'
import type { Range } from '../kinds/sheet/wire'
import { Unreadable } from './shape'
import { attributes, openZip, partsLike, partText, unescapeXml } from './zip'

export type Validation = {
  readonly attrs: ReadonlyMap<string, string>
  readonly formula1: string
  readonly formula2: string
  readonly ranges: readonly Range[]
}

/** What the file's own XML says and ExcelJS does not. */
type SheetPart = {
  readonly validations: readonly Validation[]
  readonly conditional: number
  readonly filtered: boolean
  readonly locked: boolean
}

export type Book = {
  readonly sheets: readonly { readonly ws: ExcelJS.Worksheet; readonly part: SheetPart }[]
  /** The theme's colours by theme index. */
  readonly palette: readonly string[]
  readonly font: { readonly name: string | null; readonly size: number | null }
  /** Excel's own checkboxes are true and false in cells of a style that says so. */
  readonly checkboxes: boolean
  readonly has: { readonly [K in 'pictures' | 'charts' | 'pivots' | 'macros' | 'threads']: number }
}

/** ECMA-376 18.8.3: theme index 0 to 3 swaps light and dark against the order in the file. */
function paletteOf(theme: string): string[] {
  const scheme = /<a:clrScheme[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(theme)?.[1] ?? ''
  const colors = [...scheme.matchAll(/<a:\w+>\s*<a:(?:srgbClr val|sysClr[^>]*lastClr)="([0-9A-Fa-f]{6})"/g)].flatMap(
    (m) => (m[1] ? [m[1].toUpperCase()] : []),
  )
  const [dark1, light1, dark2, light2, ...rest] = colors
  return dark1 && light1 && dark2 && light2 ? [light1, dark1, light2, dark2, ...rest] : []
}

const lettersToIndex = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/** `A1:B2`, `A1`, `A:A` or `1:5`. */
export function rangeOf(ref: string): Range | null {
  const m = /^\$?([A-Z]{0,3})\$?(\d*)(?::\$?([A-Z]{0,3})\$?(\d*))?$/.exec(ref)
  if (!m || (!m[1] && !m[2])) return null
  const [, c0 = '', r0 = '', c1 = c0, r1 = r0] = m
  return {
    startRow: r0 ? Number(r0) - 1 : 0,
    endRow: r1 ? Number(r1) - 1 : 1_048_575,
    startColumn: c0 ? lettersToIndex(c0) : 0,
    endColumn: c1 ? lettersToIndex(c1) : 16_383,
  }
}

function validationsIn(xml: string): Validation[] {
  const found = xml.matchAll(
    /<(?:x14:)?dataValidation\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/(?:x14:)?dataValidation>)/g,
  )
  return [...found].map(([, tag = '', body = '']) => {
    const attrs = attributes(tag)
    const formula = (n: 1 | 2) => {
      const inner = new RegExp(`<(?:x14:)?formula${n}>([\\s\\S]*?)</(?:x14:)?formula${n}>`).exec(body)?.[1] ?? ''
      return unescapeXml(inner.replace(/<[^>]*>/g, ''))
    }
    const refs = attrs.get('sqref') ?? /<xm:sqref>([^<]*)<\/xm:sqref>/.exec(body)?.[1] ?? ''
    return {
      attrs,
      formula1: formula(1),
      formula2: formula(2),
      ranges: refs.split(/\s+/).flatMap((ref) => rangeOf(ref) ?? []),
    }
  })
}

const count = (s: string, pattern: RegExp) => s.match(pattern)?.length ?? 0

/** Reads what ExcelJS cannot from every worksheet, and takes it and all drawings out before ExcelJS sees them. */
async function prepare(zip: JSZip): Promise<Map<string, SheetPart>> {
  const parts = new Map<string, SheetPart>()
  for (const name of partsLike(zip, /^xl\/worksheets\/[^/]+\.xml$/)) {
    const xml = await partText(zip, name)
    parts.set(name, {
      validations: validationsIn(xml),
      conditional: count(xml, /<(?:x14:)?conditionalFormatting\b/g),
      filtered: /<autoFilter\b/.test(xml),
      locked: /<sheetProtection\b/.test(xml),
    })
    const plain = xml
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
  return parts
}

/** The worksheets' part names in the order of the tabs, as ExcelJS numbers them by relationship. */
async function partNames(zip: JSZip): Promise<Map<string, string>> {
  const targets = new Map(
    [...(await partText(zip, 'xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => {
      const a = attributes(tag)
      const target = a.get('Target') ?? ''
      return [a.get('Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`]
    }),
  )
  const sheets = [...(await partText(zip, 'xl/workbook.xml')).matchAll(/<sheet\b(?:[^>"]|"[^"]*")*>/g)]
  return new Map(
    sheets.map(([tag]) => {
      const a = attributes(tag)
      return [a.get('name') ?? '', targets.get(a.get('r:id') ?? '') ?? '']
    }),
  )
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
  const styles = await partText(zip, 'xl/styles.xml')
  const base = /<fonts\b[^>]*>\s*<font>([\s\S]*?)<\/font>/.exec(styles)?.[1] ?? ''
  const size = Number(/<sz val="([\d.]+)"/.exec(base)?.[1])
  const font = { name: /<name val="([^"]+)"/.exec(base)?.[1] ?? null, size: size > 0 ? size : null }
  const palette = paletteOf(await partText(zip, 'xl/theme/theme1.xml'))
  const names = await partNames(zip)
  const checkboxes = partsLike(zip, /^xl\/featurePropertyBag\//).length > 0
  const parts = await prepare(zip)
  zip.remove('xl/media')
  zip.remove('xl/drawings')
  zip.remove('xl/tables')

  const book = new ExcelJS.Workbook()
  try {
    await book.xlsx.load(await zip.generateAsync({ type: 'arraybuffer' }))
  } catch {
    throw new Unreadable(text.imports.unreadable.damaged)
  }
  const none: SheetPart = { validations: [], conditional: 0, filtered: false, locked: false }
  const sheets = book.worksheets.map((ws) => ({ ws, part: parts.get(names.get(ws.name) ?? '') ?? none }))
  if (sheets.length === 0) throw new Unreadable(text.imports.unreadable.empty)
  return { sheets, palette, font, checkboxes, has }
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
