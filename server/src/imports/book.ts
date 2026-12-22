/** An opened Excel file as worksheets the spreadsheet can store, or as rows for a table. */
import ExcelJS from 'exceljs'
import { text } from '../core/text'
import { a1, type CellJson, type JsonObject, limits, type Range } from '../kinds/sheet/wire'
import { type BookTab, type Losses, Unreadable, type Value } from './shape'
import type { Grid } from './table'
import { type Book, cellsIn, rowsIn, serialOf, type Validation } from './xlsx'

const { ValueType } = ExcelJS
const lose = text.imports.lost

/** Univer's enums, as numbers so nothing of Univer loads here. */
const horizontal: Record<string, number> = { left: 1, center: 2, right: 3, justify: 4, centerContinuous: 2 }
const vertical: Record<string, number> = { top: 1, middle: 2, bottom: 3 }
const borders: Record<string, number> = {
  thin: 1,
  hair: 2,
  dotted: 3,
  dashed: 4,
  dashDot: 5,
  dashDotDot: 6,
  double: 7,
  medium: 8,
  mediumDashed: 9,
  mediumDashDot: 10,
  mediumDashDotDot: 11,
  slantDashDot: 12,
  thick: 13,
}
const cellType = { string: 1, number: 2, boolean: 3, forcedText: 4 } as const

/** Excel's 56 fixed colours start at 8; the first eight repeat them. */
const indexed =
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(
    ' ',
  )

/** ECMA-376 18.8.19: tint moves the lightness toward black or white. */
function tinted(hex: string, tint: number): string {
  const channels = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  const [r = 0, g = 0, b = 0] = channels
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)]
  const was = (max + min) / 2
  const now = tint < 0 ? was * (1 + tint) : was * (1 - tint) + tint
  const spread = (l: number) => 1 - Math.abs(2 * l - 1)
  const scale = spread(was) === 0 ? 0 : spread(now) / spread(was)
  return channels
    .map((v) => Math.round(Math.min(1, Math.max(0, (v - was) * scale + now)) * 255))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

type FileColor = Partial<ExcelJS.Color> & { readonly tint?: number; readonly indexed?: number }

function colorOf(book: Book, c: FileColor | undefined): JsonObject | undefined {
  if (!c) return undefined
  const base =
    c.argb?.slice(-6) ??
    (c.theme !== undefined ? book.palette[c.theme] : undefined) ??
    (c.indexed !== undefined ? indexed[c.indexed < 8 ? c.indexed : c.indexed - 8] : undefined)
  if (!base || !/^[0-9A-F]{6}$/i.test(base)) return undefined
  return { rgb: `#${c.tint && !c.argb ? tinted(base, c.tint) : base.toUpperCase()}` }
}

const kept = (o: { readonly [k: string]: JsonObject[string] | undefined }): JsonObject =>
  Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])))
const some = (o: JsonObject): JsonObject | undefined => (Object.keys(o).length ? o : undefined)
const on = (v: unknown) => (v ? 1 : undefined)
const line = (v: unknown) => (v ? { s: 1 } : undefined)

function fontOf(book: Book, f: Partial<ExcelJS.Font> | undefined): JsonObject {
  if (!f) return {}
  return kept({
    ff: f.name && f.name !== book.font.name ? f.name : undefined,
    fs: f.size && f.size !== book.font.size ? f.size : undefined,
    bl: on(f.bold),
    it: on(f.italic),
    ul: line(f.underline && f.underline !== 'none'),
    st: line(f.strike),
    cl: colorOf(book, f.color),
    va: f.vertAlign === 'superscript' ? 3 : f.vertAlign === 'subscript' ? 2 : undefined,
  })
}

function styleOf(book: Book, cell: ExcelJS.Cell, where: string, lost: Losses): JsonObject | undefined {
  const { fill, alignment: a, border: b, numFmt } = cell
  let bg: JsonObject | undefined
  if (fill?.type === 'pattern' && fill.pattern === 'solid') bg = colorOf(book, fill.fgColor)
  else if (fill && !(fill.type === 'pattern' && (fill.pattern === 'none' || !fill.pattern))) {
    lost.add(lose.fill, where)
  }
  const side = (s: Partial<ExcelJS.Border> | undefined) => {
    const style = s?.style && borders[s.style]
    return style ? { s: style, cl: colorOf(book, s.color) ?? { rgb: '#000000' } } : undefined
  }
  const bd = b && some(kept({ t: side(b.top), r: side(b.right), b: side(b.bottom), l: side(b.left) }))
  return some(
    kept({
      ...fontOf(book, cell.font),
      bg,
      bd,
      ht: a?.horizontal && horizontal[a.horizontal],
      vt: a?.vertical && vertical[a.vertical],
      tb: a?.wrapText ? 3 : undefined,
      tr:
        a?.textRotation === 'vertical'
          ? { a: 0, v: 1 }
          : typeof a?.textRotation === 'number' && a.textRotation !== 0
            ? { a: -a.textRotation }
            : undefined,
      n: numFmt && numFmt !== 'General' ? { pattern: numFmt } : undefined,
    }),
  )
}

type Run = { readonly text: string; readonly style: JsonObject; readonly link?: string }

/** Rich text the way Univer keeps it: line breaks are paragraph marks, and the stream ends in one. */
function richText(id: string, runs: readonly Run[]): JsonObject {
  let stream = ''
  const textRuns: JsonObject[] = []
  const customRanges: JsonObject[] = []
  for (const [i, r] of runs.entries()) {
    const st = stream.length
    stream += r.text.replace(/\r\n?|\n/g, '\r')
    if (stream.length === st) continue
    textRuns.push({ st, ed: stream.length, ts: r.style })
    if (r.link) {
      const range = { startIndex: st, endIndex: stream.length - 1 }
      customRanges.push({ rangeId: `${id}-${i}`, rangeType: 0, ...range, properties: { url: r.link } })
    }
  }
  const paragraphs = [...stream.matchAll(/\r/g)].map((m) => ({ startIndex: m.index, paragraphId: `${id}-${m.index}` }))
  paragraphs.push({ startIndex: stream.length, paragraphId: `${id}-end` })
  return { id, documentStyle: {}, body: { dataStream: `${stream}\r\n`, textRuns, paragraphs, customRanges } }
}

const safeLink = (url: string) => (/^(?:https?:\/\/|mailto:)/i.test(url) && url.length <= 2000 ? url : null)

/** Excel marks functions newer than 2007 with prefixes nobody types. */
const plainFormula = (f: string) => f.replace(/_xlfn\.|_xlws\.|_xludf\./g, '')

function literal(v: string | number | boolean): CellJson {
  if (typeof v === 'number') return { v, t: cellType.number }
  if (typeof v === 'boolean') return { v: v ? 1 : 0, t: cellType.boolean }
  // Digits kept as text in the file (a phone number) stay text here.
  return { v, t: /^[-+]?[\d.,]+%?$/.test(v.trim()) ? cellType.forcedText : cellType.string }
}

type Result = { readonly value: string | number | boolean | null; readonly error: boolean }

function resultOf(r: unknown): Result {
  if (r instanceof Date) return { value: serialOf(r), error: false }
  if (typeof r === 'string' || typeof r === 'number' || typeof r === 'boolean') return { value: r, error: false }
  if (typeof r === 'object' && r !== null && 'error' in r) return { value: String(r.error), error: true }
  return { value: null, error: false }
}

function contentOf(book: Book, cell: ExcelJS.Cell, id: string, where: string, lost: Losses): CellJson | null {
  const v = cell.value
  switch (cell.type) {
    case ValueType.Null:
    case ValueType.Merge:
      return null
    case ValueType.Formula: {
      const { value } = resultOf(cell.result)
      const formula = plainFormula(cell.formula ?? '')
      if (formula.length + 1 > limits.formulaLength || /\[\d+\]/.test(formula)) {
        lost.add(lose.formulaOutside, where)
        return value === null ? null : literal(value)
      }
      // The cells an array formula spills into have no formula of their own; the formula fills them again.
      return formula
        ? { f: `=${formula}`, ...(value === null ? {} : literal(value)) }
        : value === null
          ? null
          : literal(value)
    }
    case ValueType.Hyperlink: {
      if (typeof v !== 'object' || v === null || !('hyperlink' in v)) return null
      const shown: unknown = v.text
      const words =
        typeof shown === 'object' && shown !== null && 'richText' in shown && Array.isArray(shown.richText)
          ? shown.richText.map((r) => String(r.text)).join('')
          : String(shown ?? '')
      const link = safeLink(String(v.hyperlink ?? ''))
      if (!link) lost.add(lose.link, where)
      if (!link || words === '') return words === '' ? null : literal(words)
      return { ...literal(words), p: richText(id, [{ text: words, style: fontOf(book, cell.font), link }]) }
    }
    case ValueType.RichText: {
      if (typeof v !== 'object' || v === null || !('richText' in v)) return null
      const runs = v.richText.map((r) => ({
        text: r.text,
        style: { ...fontOf(book, cell.font), ...fontOf(book, r.font) },
      }))
      const words = runs.map((r) => r.text).join('')
      return words === '' ? null : { ...literal(words), p: richText(id, runs) }
    }
    default: {
      const { value } = resultOf(v)
      return value === null || value === '' ? null : literal(value)
    }
  }
}

const operators = new Set(
  'between notBetween equal notEqual greaterThan lessThan greaterThanOrEqual lessThanOrEqual'.split(' '),
)
const errorStyles: Record<string, number> = { information: 0, stop: 1, warning: 2 }
const comparable = new Set(['whole', 'decimal', 'textLength', 'custom'])

/** One of Excel's rules as Univer writes it, or null for a kind Aina does not have. */
function ruleOf(v: Validation, uid: string, ranges: readonly Range[]): JsonObject | null {
  const type = v.attrs.get('type') ?? 'none'
  const base = kept({
    uid,
    ranges: ranges.map((r) => ({ ...r })),
    allowBlank: v.attrs.get('allowBlank') === '1',
    showErrorMessage: v.attrs.get('showErrorMessage') === '1',
    errorStyle: v.attrs.get('showErrorMessage') === '1' ? errorStyles[v.attrs.get('errorStyle') ?? 'stop'] : 2,
    error: v.attrs.get('error')?.slice(0, 1000),
  })
  if (type === 'list') {
    const listed = /^"([\s\S]*)"$/.exec(v.formula1)?.[1]?.replaceAll('""', '"')
    if (listed === undefined)
      return v.formula1 ? { ...base, type: 'list', formula1: `=${plainFormula(v.formula1)}` } : null
    const values = listed.split(',').map((s) => s.trim())
    if (values.length === 2 && values.join().toUpperCase() === 'TRUE,FALSE') return { ...base, type: 'checkbox' }
    return { ...base, type: 'list', formula1: JSON.stringify(values.filter(Boolean)) }
  }
  if (!comparable.has(type) || !v.formula1) return null
  const operator = v.attrs.get('operator') ?? 'between'
  if (!operators.has(operator)) return null
  const formula = (s: string) => (type === 'custom' || !/^-?[\d.]+$/.test(s) ? `=${plainFormula(s)}` : s)
  return kept({
    ...base,
    type,
    operator: type === 'custom' ? undefined : operator,
    formula1: formula(v.formula1),
    formula2: v.formula2 ? formula(v.formula2) : undefined,
  })
}

const toPx = (points: number) => Math.min(5000, Math.round((points * 4) / 3))
const charsToPx = (chars: number) => Math.min(5000, Math.round(chars * 7 + 5))

const covers = (r: Range, row: number, col: number) =>
  row >= r.startRow && row <= r.endRow && col >= r.startColumn && col <= r.endColumn

/** Runs of cells in one column, so a checkbox style on a hundred rows is one range. */
function columnRuns(cells: readonly (readonly [row: number, col: number])[]): Range[] {
  const out: Range[] = []
  for (const [row, col] of cells.toSorted((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const last = out.at(-1)
    if (last && last.startColumn === col && last.endRow === row - 1) last.endRow = row
    else out.push({ startRow: row, endRow: row, startColumn: col, endColumn: col })
  }
  return out
}

export function toTabs(book: Book, lost: Losses): BookTab[] {
  let total = 0
  if (book.sheets.length > limits.tabs) throw new Unreadable(text.imports.unreadable.tooManyTabs(limits.tabs))
  const tabs = book.sheets.map(({ ws, part }, n): BookTab => {
    const cells: [number, number, CellJson][] = []
    const notes: { row: number; col: number; note: string }[] = []
    const rowData: [number, JsonObject][] = []
    const ticked: [number, number][] = []
    let [rows, cols] = [0, 0]
    for (const row of rowsIn(ws)) {
      const r = row.number - 1
      const dim = kept({ h: row.height ? toPx(row.height) : undefined, hd: on(row.hidden) })
      if (some(dim)) rowData.push([r, { ...dim, ...(row.height ? { ia: 0 } : {}) }])
      for (const cell of cellsIn(row)) {
        const c = Number(cell.col) - 1
        const at = a1(r, c)
        const where = `${ws.name}!${at}`
        const content = contentOf(book, cell, `c${n}-${at}`, where, lost)
        const s = styleOf(book, cell, where, lost)
        if (content || s) {
          cells.push([r, c, { ...content, ...(s ? { s } : {}) }])
          ;[rows, cols] = [Math.max(rows, r + 1), Math.max(cols, c + 1)]
          if (++total > limits.cells) throw new Unreadable(text.imports.unreadable.tooManyCells(limits.cells))
        }
        if (cell.type === ValueType.Boolean) ticked.push([r, c])
        // A merged cell answers for its first one, comment included.
        const note = cell.type === ValueType.Merge ? undefined : cell.note
        if (note) {
          const words = typeof note === 'string' ? note : (note.texts ?? []).map((x) => x.text).join('')
          if (words.trim()) notes.push({ row: r, col: c, note: words.slice(0, 20_000) })
        }
      }
    }
    const merges = (ws.model.merges ?? []).flatMap((ref) => {
      const [from, to] = ref.split(':')
      const [first, last] = [from ? ws.getCell(from) : null, to ? ws.getCell(to) : null]
      if (!first || !last || first === last) return []
      const range = {
        startRow: Number(first.row) - 1,
        endRow: Number(last.row) - 1,
        startColumn: Number(first.col) - 1,
        endColumn: Number(last.col) - 1,
      }
      ;[rows, cols] = [Math.max(rows, range.endRow + 1), Math.max(cols, range.endColumn + 1)]
      return [range]
    })
    if (rows > limits.rows || cols > limits.columns) {
      throw new Unreadable(text.imports.unreadable.sheetTooBig(ws.name, limits.rows, limits.columns))
    }
    if (merges.length > limits.mergesPerTab || notes.length > limits.notesPerTab) {
      throw new Unreadable(text.imports.unreadable.sheetTooFull(ws.name))
    }
    // Room to go on typing, as a new sheet has. A rule may reach into it, but not past the end.
    const rowCount = Math.min(limits.rows, Math.max(rows + 50, 100))
    const columnCount = Math.min(limits.columns, Math.max(cols + 5, 20))

    const colData: [number, JsonObject][] = []
    for (let c = 0; c < Math.min(ws.columnCount, columnCount); c++) {
      const column = ws.getColumn(c + 1)
      const data = kept({ w: column.width ? charsToPx(column.width) : undefined, hd: on(column.hidden) })
      if (some(data)) colData.push([c, data])
    }

    const rules: JsonObject[] = []
    const ruled: Range[] = []
    for (const v of part.validations) {
      const ranges = v.ranges.flatMap((r) =>
        r.startRow < rowCount && r.startColumn < columnCount
          ? [{ ...r, endRow: Math.min(r.endRow, rowCount - 1), endColumn: Math.min(r.endColumn, columnCount - 1) }]
          : [],
      )
      if (ranges.length === 0) continue
      const rule = rules.length < limits.rulesPerTab - 1 ? ruleOf(v, `rule-${rules.length + 1}`, ranges) : null
      if (rule) rules.push(rule)
      else lost.add(lose.validation, ws.name)
      ruled.push(...ranges)
    }
    if (book.checkboxes) {
      const ranges = columnRuns(ticked.filter(([r, c]) => !ruled.some((x) => covers(x, r, c))))
      if (ranges.length) rules.push({ uid: 'checkboxes', type: 'checkbox', allowBlank: true, ranges: [...ranges] })
    }

    if (part.conditional) lost.add(lose.conditional, ws.name, part.conditional)
    if (part.filtered) lost.add(lose.filter, ws.name)
    if (part.locked) lost.add(lose.protection, ws.name)

    const view = ws.views?.[0]
    const freeze =
      view?.state === 'frozen'
        ? {
            xSplit: view.xSplit ?? 0,
            ySplit: view.ySplit ?? 0,
            startRow: view.ySplit || -1,
            startColumn: view.xSplit || -1,
          }
        : undefined
    const { name, size } = book.font
    return {
      name: ws.name,
      settings: kept({
        hidden: ws.state === 'visible' || !ws.state ? undefined : 1,
        tabColor: colorOf(book, ws.properties?.tabColor)?.rgb,
        freeze: freeze && freeze.xSplit <= columnCount && freeze.ySplit <= rowCount ? freeze : undefined,
        showGridlines: view?.showGridLines === false ? 0 : undefined,
        defaultRowHeight: ws.properties?.defaultRowHeight ? toPx(ws.properties.defaultRowHeight) : undefined,
        defaultColumnWidth: ws.properties?.defaultColWidth ? charsToPx(ws.properties.defaultColWidth) : undefined,
        defaultStyle: some(kept({ ff: name ?? undefined, fs: size ?? undefined })),
      }),
      rowCount,
      columnCount,
      cells,
      merges,
      rowData: rowData.filter(([r]) => r < rowCount),
      colData,
      notes,
      rules,
    }
  })
  partsLost(book, lost)
  return tabs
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

/** One worksheet's values. What only a spreadsheet has is said to be left behind. */
export function toGrid({ ws }: Book['sheets'][number], lost: Losses): Grid {
  const grid: Value[][] = []
  let notes = 0
  let cells = 0
  for (const row of rowsIn(ws)) {
    const values: Value[] = []
    for (const cell of cellsIn(row)) {
      const c = Number(cell.col) - 1
      const value = gridValue(cell, () => a1(row.number - 1, c), lost)
      if (cell.type !== ValueType.Merge && cell.note) notes++
      if (value === null || value === '') continue
      if (row.number > limits.rows || c >= limits.columns || ++cells > 5_000_000) {
        throw new Unreadable(text.imports.unreadable.sheetTooBig(ws.name, limits.rows, limits.columns))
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
