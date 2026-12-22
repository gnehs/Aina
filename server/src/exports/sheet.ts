/**
 * A sheet as an Excel workbook, or one of its tabs as CSV: the other way round from imports/book.ts,
 * so what was brought in comes out as it was.
 */
import ExcelJS from 'exceljs'
import { text } from '../core/text'
import { type Losses, losses } from '../imports/shape'
import { a1, type CellJson, columnName, type JsonObject, type Range } from '../kinds/sheet/wire'
import { BOM, csvLine } from './csv'
import { fileFormula, renameTabs, shiftFormula, tabNames } from './formula'
import { type SheetCell, type SheetTab, xmlSafe } from './shape'

const t = text.exports.lost

const horizontal = [undefined, 'left', 'center', 'right', 'justify', 'justify', 'distributed'] as const
const vertical = [undefined, 'top', 'middle', 'bottom'] as const
const borderStyles = [
  undefined,
  'thin',
  'hair',
  'dotted',
  'dashed',
  'dashDot',
  'dashDotDot',
  'double',
  'medium',
  'mediumDashed',
  'mediumDashDot',
  'mediumDashDotDot',
  'slantDashDot',
  'thick',
] as const

/** Excel's own limit on the characters of one cell. */
const maxCell = 32_767

type Obj = { readonly [k: string]: unknown }
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {})
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

/** `#RGB`, `#RRGGBB` or `rgb(r, g, b)`, as Univer writes colours, to the ARGB a file holds. */
export function argbOf(color: unknown): { argb: string } | undefined {
  const s = str(obj(color).rgb) ?? str(color)
  if (!s) return undefined
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim())?.[1]
  if (hex) return { argb: `FF${(hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex).toUpperCase()}` }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s)
  if (!rgb) return undefined
  const two = (n: string) => Math.min(255, Number(n)).toString(16).padStart(2, '0')
  return { argb: `FF${two(rgb[1] ?? '0')}${two(rgb[2] ?? '0')}${two(rgb[3] ?? '0')}`.toUpperCase() }
}

function fontOf(style: Obj): Partial<ExcelJS.Font> | undefined {
  const color = argbOf(style.cl)
  const font: Partial<ExcelJS.Font> = {
    ...(str(style.ff) ? { name: xmlSafe(String(style.ff)) } : {}),
    ...(num(style.fs) ? { size: Number(style.fs) } : {}),
    ...(style.bl ? { bold: true } : {}),
    ...(style.it ? { italic: true } : {}),
    ...(obj(style.ul).s ? { underline: true } : {}),
    ...(obj(style.st).s ? { strike: true } : {}),
    ...(color ? { color } : {}),
    ...(style.va === 3 ? { vertAlign: 'superscript' } : style.va === 2 ? { vertAlign: 'subscript' } : {}),
  }
  return Object.keys(font).length ? font : undefined
}

function styled(cell: ExcelJS.Cell, style: Obj, base: Obj) {
  const font = fontOf({ ...base, ...style })
  if (font) cell.font = font
  const bg = argbOf(style.bg)
  if (bg) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: bg }
  const border: Record<string, unknown> = {}
  for (const [key, side] of [
    ['t', 'top'],
    ['r', 'right'],
    ['b', 'bottom'],
    ['l', 'left'],
  ] as const) {
    const line = obj(obj(style.bd)[key])
    const kind = borderStyles[num(line.s) ?? 0]
    if (kind) border[side] = { style: kind, color: argbOf(line.cl) ?? { argb: 'FF000000' } }
  }
  if (Object.keys(border).length) cell.border = border as Partial<ExcelJS.Borders>
  const tr = obj(style.tr)
  const rotation = tr.v ? 'vertical' : num(tr.a) ? Math.max(-90, Math.min(90, -Number(tr.a))) : undefined
  const alignment = {
    ...(horizontal[num(style.ht) ?? 0] ? { horizontal: horizontal[num(style.ht) ?? 0] } : {}),
    ...(vertical[num(style.vt) ?? 0] ? { vertical: vertical[num(style.vt) ?? 0] } : {}),
    ...(style.tb === 3 ? { wrapText: true } : {}),
    ...(rotation === undefined ? {} : { textRotation: rotation }),
  }
  if (Object.keys(alignment).length) cell.alignment = alignment as Partial<ExcelJS.Alignment>
  const pattern = str(obj(style.n).pattern)
  if (pattern && pattern !== 'General') cell.numFmt = xmlSafe(pattern)
}

function words(value: unknown, where: string, lost: Losses): string {
  const s = xmlSafe(String(value))
  if (s !== String(value)) lost.add(t.controlChars, where)
  if (s.length <= maxCell) return s
  lost.add(t.longText, where)
  return s.slice(0, maxCell)
}

const errorValue = /^#(?:NAME\?|VALUE!|REF!|DIV\/0!|N\/A|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA|ERROR!)$/

/** What a cell holds that is not a formula: a number, a boolean or text. */
function plain(cell: CellJson, where: string, lost: Losses): string | number | boolean | null {
  const { v, t: type } = cell
  if (v === undefined || v === null) return null
  if (type === 3) return v === true || v === 1 || v === '1' || String(v).toUpperCase() === 'TRUE'
  if (type === 2 && Number.isFinite(Number(v))) return Number(v)
  if (type === 1 || type === 4 || typeof v === 'string') return words(v, where, lost)
  return typeof v === 'number' || typeof v === 'boolean' ? v : words(JSON.stringify(v), where, lost)
}

type Link = { readonly url: string; readonly from: number; readonly to: number }

/** Univer's rich text as runs of one style each, and the links over it. */
function richOf(p: unknown): { stream: string; runs: { text: string; style: Obj }[]; links: Link[] } | null {
  const body = obj(obj(p).body)
  if (typeof body.dataStream !== 'string') return null
  const stream = body.dataStream.replace(/\r\n$/, '')
  const runs: { text: string; style: Obj }[] = []
  let at = 0
  const push = (end: number, style: Obj) => {
    if (end > at) runs.push({ text: stream.slice(at, end).replaceAll('\r', '\n'), style })
    at = Math.max(at, end)
  }
  const given = (Array.isArray(body.textRuns) ? body.textRuns.map(obj) : []).sort((a, b) => Number(a.st) - Number(b.st))
  for (const r of given) {
    push(Math.min(Number(r.st), stream.length), {})
    push(Math.min(Number(r.ed), stream.length), obj(r.ts))
  }
  push(stream.length, {})
  const links = (Array.isArray(body.customRanges) ? body.customRanges.map(obj) : []).flatMap((r): Link[] => {
    const url = str(obj(r.properties).url)
    return url ? [{ url, from: Number(r.startIndex), to: Number(r.endIndex) + 1 }] : []
  })
  return { stream: stream.replaceAll('\r', '\n'), runs, links }
}

const safeLink = (url: string) => /^(?:https?:\/\/|mailto:)/i.test(url) && url.length <= 2000

function put(target: ExcelJS.Cell, cell: CellJson, where: string, formula: string | null, lost: Losses) {
  if (formula !== null) {
    const value = plain(cell, where, lost)
    const result =
      typeof value === 'string' && errorValue.test(value) ? { error: value as ExcelJS.CellErrorValue['error'] } : value
    target.value = { formula, ...(result === null ? {} : { result }) } as ExcelJS.CellFormulaValue
    return
  }
  const rich = cell.p === undefined ? null : richOf(cell.p)
  if (!rich) {
    target.value = plain(cell, where, lost)
    return
  }
  const all = words(rich.stream, where, lost)
  const [link, ...more] = rich.links.filter((l) => safeLink(l.url))
  if (link) {
    // A file's hyperlink is the whole cell's.
    if (more.length || link.from > 0 || link.to < rich.stream.length) lost.add(t.partLink, where)
    target.value = { text: all, hyperlink: xmlSafe(link.url) }
    return
  }
  if (rich.runs.every((r) => !fontOf(r.style))) {
    target.value = all
    return
  }
  const base = obj(cell.s)
  target.value = {
    richText: rich.runs.map((r) => {
      const font = fontOf({ ...base, ...r.style })
      return { text: xmlSafe(r.text), ...(font ? { font } : {}) }
    }),
  }
}

/** Each cell's formula as the file spells it. A cell filled from another gets that formula moved to it. */
function formulasOf(cells: readonly SheetCell[], names: ReadonlyMap<string, string>) {
  const masters = new Map<string, readonly [row: number, col: number, formula: string]>()
  for (const [tab, row, col, c] of cells) {
    if (typeof c.f === 'string' && typeof c.si === 'string') masters.set(`${tab} ${c.si}`, [row, col, c.f])
  }
  return ([tab, row, col, c]: SheetCell): string | null => {
    let f = typeof c.f === 'string' ? c.f : null
    if (f === null && typeof c.si === 'string') {
      const master = masters.get(`${tab} ${c.si}`)
      if (master) f = shiftFormula(master[2], row - master[0], col - master[1])
    }
    return f === null ? null : fileFormula(renameTabs(xmlSafe(f.replace(/^=/, '')), names))
  }
}

const pxToPoints = (px: number) => (px * 3) / 4
const pxToChars = (px: number) => Math.max(0, (px - 5) / 7)

const rangeRef = (r: Range) => `${columnName(r.startColumn)}${r.startRow + 1}:${columnName(r.endColumn)}${r.endRow + 1}`

const covers = (r: Range, row: number, col: number) =>
  row >= r.startRow && row <= r.endRow && col >= r.startColumn && col <= r.endColumn

/** Univer keeps a typed list as a JSON array or comma separated. */
function listOf(formula: string): string[] {
  try {
    const parsed: unknown = JSON.parse(formula)
    if (Array.isArray(parsed)) return parsed.map(String)
  } catch {}
  return formula.split(',')
}

const isRange = (v: unknown): v is Range =>
  ['startRow', 'endRow', 'startColumn', 'endColumn'].every((k) => Number.isInteger(obj(v)[k]))
const rangesOf = (rule: JsonObject): Range[] => (Array.isArray(rule.ranges) ? rule.ranges.filter(isRange) : [])
const errorStyles = ['information', 'stop', 'warning'] as const

/** Lists too long to write inside a rule live on a hidden tab of their own, as Excel users do by hand. */
function listSheet(book: ExcelJS.Workbook, taken: readonly string[]) {
  let ws: ExcelJS.Worksheet | null = null
  let column = 0
  return (values: readonly string[]): string => {
    const name = tabNames([...taken, text.exports.listTab]).at(-1) ?? text.exports.listTab
    ws ??= book.addWorksheet(name, { state: 'hidden' })
    for (const [i, v] of values.entries()) ws.getCell(i + 1, column + 1).value = xmlSafe(v).slice(0, maxCell)
    const letter = columnName(column++)
    return `'${name.replaceAll("'", "''")}'!$${letter}$1:$${letter}$${values.length}`
  }
}

/** A rule as Excel writes it, or null for one it has no word for. */
function validationOf(
  rule: JsonObject,
  names: ReadonlyMap<string, string>,
  addList: (values: readonly string[]) => string,
): ExcelJS.DataValidation | null {
  const style = errorStyles[num(rule.errorStyle) ?? 2] ?? 'warning'
  const common = {
    allowBlank: rule.allowBlank !== false,
    ...(style === 'stop' || rule.showErrorMessage ? { showErrorMessage: true, errorStyle: style } : {}),
    ...(str(rule.error) ? { error: xmlSafe(String(rule.error)).slice(0, 225) } : {}),
  }
  const formula = (v: unknown) => renameTabs(xmlSafe(String(v ?? '')).replace(/^=/, ''), names)
  const list = (values: readonly string[]) => {
    const inline = `"${values.map((v) => xmlSafe(v).replaceAll('"', '""')).join(',')}"`
    const fits = inline.length <= 255 && !values.some((v) => v.includes(','))
    return { ...common, type: 'list' as const, formulae: [fits ? inline : addList(values)] }
  }
  switch (rule.type) {
    case 'checkbox':
      return list([str(rule.formula1) ?? 'TRUE', str(rule.formula2) ?? 'FALSE'])
    case 'list':
    case 'listMultiple': {
      const f = str(rule.formula1)
      if (!f) return null
      return f.startsWith('=') ? { ...common, type: 'list', formulae: [formula(f)] } : list(listOf(f))
    }
    case 'whole':
    case 'decimal':
    case 'textLength':
    case 'custom':
    case 'date': {
      if (rule.formula1 === undefined) return null
      const second = str(rule.formula2)
      return {
        ...common,
        type: rule.type,
        ...(str(rule.operator) ? { operator: rule.operator as ExcelJS.DataValidationOperator } : {}),
        formulae: [formula(rule.formula1), ...(second ? [formula(second)] : [])],
      }
    }
    default:
      return null
  }
}

/** ExcelJS takes a rule for a whole range under its address, which its types do not say. */
/** ExcelJS has this and leaves it out of its types. It takes a range as a key, unlike `cell.dataValidation`. */
declare module 'exceljs' {
  interface Worksheet {
    readonly dataValidations: { add(sqref: string, rule: DataValidation): void }
  }
}

export async function writeWorkbook(out: string, tabs: readonly SheetTab[], cells: readonly SheetCell[]) {
  const lost = losses()
  const book = new ExcelJS.Workbook()
  const named = tabNames(tabs.map((tab) => tab.name))
  const names = new Map<string, string>()
  for (const [i, tab] of tabs.entries()) {
    const to = named[i] ?? tab.name
    if (to !== tab.name) {
      names.set(tab.name, to)
      lost.add(t.tabRenamed, `${tab.name} → ${to}`)
    }
  }
  const sheets = tabs.map((tab, i) => {
    const s = obj(tab.settings)
    const freeze = obj(s.freeze)
    const [xSplit, ySplit] = [num(freeze.xSplit) ?? 0, num(freeze.ySplit) ?? 0]
    const view = {
      ...(xSplit || ySplit ? { state: 'frozen' as const, xSplit, ySplit } : { state: 'normal' as const }),
      ...(s.showGridlines === 0 ? { showGridLines: false } : {}),
      ...(s.rightToLeft ? { rightToLeft: true } : {}),
    }
    const tabColor = argbOf(s.tabColor)
    const ws = book.addWorksheet(named[i] ?? tab.name, {
      state: s.hidden ? 'hidden' : 'visible',
      views: [view],
      properties: {
        ...(tabColor ? { tabColor } : {}),
        ...(num(s.defaultRowHeight) ? { defaultRowHeight: pxToPoints(Number(s.defaultRowHeight)) } : {}),
        ...(num(s.defaultColumnWidth) ? { defaultColWidth: pxToChars(Number(s.defaultColumnWidth)) } : {}),
      },
    })
    for (const [c, data] of Object.entries(tab.colData)) {
      const column = ws.getColumn(Number(c) + 1)
      if (num(data.w) !== undefined) column.width = pxToChars(Number(data.w))
      if (data.hd) column.hidden = true
    }
    for (const [r, data] of Object.entries(tab.rowData)) {
      const height = data.ia === 1 ? undefined : (num(data.h) ?? num(data.ah))
      if (height === undefined && !data.hd) continue
      const row = ws.getRow(Number(r) + 1)
      if (height !== undefined) row.height = pxToPoints(height)
      if (data.hd) row.hidden = true
    }
    return ws
  })

  const formulaAt = formulasOf(cells, names)
  const boxes = tabs.map((tab) => tab.rules.filter((r) => r.type === 'checkbox').flatMap(rangesOf))
  for (const entry of cells) {
    const [i, row, col, cell] = entry
    const ws = sheets[i]
    if (!ws) continue
    const where = `${named[i]}!${a1(row, col)}`
    const target = ws.getCell(row + 1, col + 1)
    const ticked = boxes[i]?.some((r) => covers(r, row, col)) && /^(0|1|true|false)$/i.test(String(cell.v))
    put(target, ticked ? { ...cell, t: 3 } : cell, where, formulaAt(entry), lost)
    styled(target, obj(cell.s), obj(obj(tabs[i]?.settings).defaultStyle))
    if (obj(cell.s).tr && obj(obj(cell.s).tr).a) lost.add(t.rotation, where)
  }

  const addList = listSheet(book, named)
  for (const [i, tab] of tabs.entries()) {
    const ws = sheets[i]
    if (!ws) continue
    for (const m of tab.merges) {
      try {
        ws.mergeCellsWithoutStyle(m.startRow + 1, m.startColumn + 1, m.endRow + 1, m.endColumn + 1)
      } catch {
        lost.add(t.merge, `${ws.name}!${rangeRef(m)}`)
      }
    }
    for (const n of tab.notes) {
      const note = str(obj(n.note).note)
      if (note) ws.getCell(n.row + 1, n.col + 1).note = words(note, `${ws.name}!${a1(n.row, n.col)}`, lost)
    }
    for (const rule of tab.rules) {
      const made = validationOf(rule, names, addList)
      if (!made) lost.add(t.validation, ws.name)
      else for (const r of rangesOf(rule)) ws.dataValidations.add(rangeRef(r), made)
      if (made && obj(rule).formula1 && rule.type === 'checkbox') lost.add(t.checkboxValues, ws.name)
    }
  }
  if (tabs.every((tab) => obj(tab.settings).hidden) && sheets[0]) sheets[0].state = 'visible'
  await book.xlsx.writeFile(out)
  return lost.list()
}

/** A number with a date or time format as text, so the file does not show 46113 for the first of April. */
function shown(value: string | number | boolean | null, cell: CellJson): string | number | boolean | null {
  if (typeof value !== 'number') return value
  const pattern = str(obj(obj(cell.s).n).pattern)?.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '') ?? ''
  if (pattern.includes('%')) return `${Number((value * 100).toPrecision(15))}%`
  const [date, time] = [/[yd]/i.test(pattern), /h/i.test(pattern)]
  if ((!date && !time) || value < 0 || value >= 2_958_466) return value
  const iso = new Date(Math.round((value - 25569) * 86_400) * 1000).toISOString()
  return [date ? iso.slice(0, 10) : '', time ? iso.slice(11, 19).replace(/:00$/, '') : ''].filter(Boolean).join(' ')
}

/** One tab's values. */
export async function writeSheetCsv(out: string, cells: readonly SheetCell[]) {
  const lost = losses()
  const rows: CellJson[][] = []
  let formulas = 0
  for (const [, row, col, cell] of cells) {
    const list = rows[row] ?? []
    rows[row] = list
    list[col] = cell
    if (typeof cell.f === 'string' || typeof cell.si === 'string') formulas++
  }
  const width = rows.reduce((n, r) => Math.max(n, r?.length ?? 0), 0)
  const file = Bun.file(out).writer()
  file.write(BOM)
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    const line = Array.from({ length: width }, (_, c) => {
      const cell = row?.[c]
      if (!cell) return null
      if (cell.p !== undefined) return richOf(cell.p)?.stream ?? null
      return shown(plain(cell, a1(r, c), lost), cell)
    })
    file.write(csvLine(line))
    if (r % 1000 === 0) await file.flush()
  }
  await file.end()
  if (formulas) lost.add(t.csvFormulas, undefined, formulas)
  return lost.list()
}
