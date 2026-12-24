/**
 * Rows of a file as a database: which row names the columns, what type each column is, and every value
 * read as that type. Whatever a type cannot hold is listed, never quietly dropped.
 */
import { text } from '../core/text'
import { newColumnId, newOptionId } from '../kinds/database/ids'
import {
  type CellValue,
  type Column,
  fold,
  limits,
  nextColor,
  type Option,
  type PlainType,
  readCell,
  readDate,
  readNumber,
  splitNames,
  type Unread,
} from '../kinds/database/model'
import { columnName } from '../kinds/sheet/wire'
import { type Losses, type ReadTable, type TableHead, type TableOptions, Unreadable, type Value } from './shape'

export type Grid = readonly (readonly Value[])[]

const t = text.imports
/** Rows looked at for the column names. */
const headerWithin = 20
/** Rows shown before importing. */
export const sampleRows = 20

export function valueText(v: Value | undefined): string {
  if (v === null || v === undefined) return ''
  if (typeof v !== 'object') return typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)
  if ('date' in v) return v.date.replace('T', ' ')
  return 'error' in v ? v.error : ''
}
const isEmpty = (v: Value | undefined) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

/** What `readCell` is given: errors and formulas without a result have no value to give. */
const plain = (v: Value | undefined): string | number | boolean | null =>
  typeof v !== 'object' || v === null ? (v ?? null) : 'date' in v ? v.date : null

/**
 * The first row that fills most of the columns with different words. A title in a merged cell fills one,
 * and a row of numbers or dates is data already.
 */
function findHeader(grid: Grid, width: number): number | null {
  for (const [i, row] of grid.slice(0, headerWithin).entries()) {
    const filled = row.filter((v) => !isEmpty(v))
    if (filled.length === 0 || filled.length < width / 2) continue
    const words = filled.filter((v): v is string => typeof v === 'string' && readNumber(v) === null && !readDate(v))
    const distinct = new Set(words.map((w) => fold(w.trim())))
    return words.length === filled.length && distinct.size === words.length ? i : null
  }
  return null
}

/** Numbers that name something: adding them up means nothing, and a missing 0 makes them wrong. */
const code =
  /電話|手機|傳真|統編|統一編號|郵遞區號|身分證|證號|帳號|卡號|編號|代號|代碼|序號|條碼|phone|mobile|\btel\b|\bzip|postal|\bfax\b|tax ?id|\bisbn\b|\bsku\b|barcode|\bcode\b|\bid\b|\bno\.?$/i
/** 112/4/1 or 民國112年4月1日: a year counted from 1911, which nothing but a person can be sure of. */
const rocDate = /^(?:民國\s*)?\d{2,3}\s*(?:[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}|年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)$/

function typeOf(values: readonly Value[], name: string): PlainType {
  const every = (test: (v: Value) => boolean) => values.every(test)
  const known = values.filter((v) => typeof v !== 'object' || v === null || 'date' in v)
  if (known.length === 0) return 'text'
  if (known.every((v) => typeof v === 'boolean')) return 'bool'
  if (known.every((v) => typeof v === 'object' && v !== null)) return 'date'
  if (code.test(name.trim())) return 'text'
  if (known.every((v) => typeof v === 'number' || (typeof v === 'string' && readNumber(v) !== null))) return 'number'
  const strings = values.filter((v) => typeof v === 'string')
  if (strings.length < values.length) {
    return known.every((v) => (typeof v === 'object' ? true : typeof v === 'string' && readDate(v) !== null))
      ? 'date'
      : 'text'
  }
  if (every((v) => readDate(String(v)) !== null)) return 'date'
  if (every((v) => /^https?:\/\/\S+$/i.test(String(v).trim()))) return 'url'
  if (every((v) => /^(?:true|false|yes|no|是|否|✓|✔)$/i.test(String(v).trim()))) return 'bool'
  const distinct = new Set(strings.map((s) => s.trim()))
  const short = strings.every((s) => s.length <= 20 && !s.includes('\n') && !rocDate.test(s.trim()))
  return short && distinct.size <= 12 && distinct.size * 3 <= strings.length ? 'select' : 'text'
}

/** Names as the columns must have them: none empty, none twice, none too long. */
function columnNames(raw: readonly string[]): string[] {
  const used = new Set<string>()
  return raw.map((name) => {
    const base =
      name
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, limits.name - 6) || t.column
    let unique = base
    for (let n = 2; used.has(fold(unique)); n++) unique = `${base} ${n}`
    used.add(fold(unique))
    return unique
  })
}

export type Laid = {
  readonly headerRow: number | null
  readonly columns: TableHead['columns']
  /** The rows of data, each with its number in the file. */
  readonly data: readonly { readonly number: number; readonly values: readonly Value[] }[]
}

/** Which rows are data and what each column is, as found or as asked for. */
export function layOut(grid: Grid, options: TableOptions, lost: Losses): Laid {
  const width = grid.reduce((max, r) => Math.max(max, r.findLastIndex((v) => !isEmpty(v)) + 1), 0)
  const at = options.headerRow === undefined ? findHeader(grid, width) : options.headerRow && options.headerRow - 1
  if (at !== null && at >= grid.length) throw new Unreadable(t.unreadable.headerRow(at + 1, grid.length))
  const header = at === null ? [] : (grid[at] ?? [])
  const skipped = at === null ? 0 : grid.slice(0, at).filter((r) => r.some((v) => !isEmpty(v))).length
  if (skipped > 0) lost.add(t.lost.aboveHeader, undefined, skipped)
  const first = at === null ? 0 : at + 1
  const data = grid
    .slice(first)
    .map((values, i) => ({ number: first + i + 1, values }))
    .filter((r) => r.values.some((v) => !isEmpty(v)))

  const all = Array.from({ length: width }, (_, c) => {
    const values = data.flatMap((r) => (isEmpty(r.values[c]) ? [] : [r.values[c] as Value]))
    return { source: c + 1, title: valueText(header[c]), values }
  }).filter((c) => c.title.trim() !== '' || c.values.length > 0)

  const asked = options.columns
  const chosen = asked
    ? asked.map((w) => {
        const column = all.find((c) => c.source === w.source)
        if (!column) throw new Unreadable(t.unreadable.column(w.source))
        return { ...w, values: column.values }
      })
    : (() => {
        const names = columnNames(all.map((c) => c.title || t.columnAt(columnName(c.source - 1))))
        return all.map((c, i) => ({
          source: c.source,
          name: names[i] ?? '',
          type: typeOf(c.values, c.title),
          values: c.values,
        }))
      })()
  if (chosen.length === 0) throw new Unreadable(t.unreadable.empty)
  if (chosen.length > limits.columns) throw new Unreadable(t.unreadable.tooManyColumns(chosen.length, limits.columns))
  const taken = new Set<string>()
  for (const c of chosen) {
    if (taken.has(fold(c.name.trim()))) throw new Unreadable(t.unreadable.sameName(c.name))
    taken.add(fold(c.name.trim()))
  }
  if (data.length > limits.rows) throw new Unreadable(t.unreadable.tooManyRows(data.length, limits.rows))

  if (asked) {
    const kept = new Set(asked.map((c) => c.source))
    for (const c of all) if (!kept.has(c.source)) lost.add(t.lost.columnLeftOut, c.title || columnName(c.source - 1))
  }
  return {
    headerRow: at === null ? null : at + 1,
    columns: chosen.map(({ source, name, type, values }) => {
      if (type === 'text' && values.some((v) => typeof v === 'string' && rocDate.test(v.trim()))) {
        lost.add(t.lost.rocDate, name)
      }
      return { source, name, type, options: optionNames(type, values), filled: values.length }
    }),
    data,
  }
}

/** The names a choice column would offer, in the order they first appear. One too many ends the list. */
function optionNames(type: PlainType, values: readonly Value[]): string[] {
  if (type !== 'select' && type !== 'multi') return []
  const names = new Map<string, string>()
  for (const v of values) {
    const s = valueText(v)
    for (const name of type === 'multi' ? splitNames(s) : [s.trim()]) {
      if (name === '' || name.length > limits.name || names.has(fold(name))) continue
      if (names.size === limits.options) return [...names.values()]
      names.set(fold(name), name)
    }
  }
  return [...names.values()]
}

const problems = {
  format: 'wrongType',
  tooLong: 'tooLong',
  option: 'noOption',
  none: 'noLinked',
  many: 'manyLinked',
  unseen: 'noTarget',
} as const satisfies Record<Unread, keyof typeof t.lost>
export const problemWith = (why: Unread, column: string): string => t.lost[problems[why]](column)

/** One value for one column, or null with what was lost said. `where` is the cell in the file. */
export function readValue(v: Value | undefined, column: Column, where: () => string, lost: Losses): CellValue | null {
  if (typeof v === 'object' && v !== null && !('date' in v)) {
    lost.add('error' in v ? t.lost.formulaError : t.lost.uncomputed, where())
    return null
  }
  // A code column keeps what the cell shows; a number in it was never one.
  const r = readCell(column.type === 'date' ? plain(v) : typeof v === 'object' ? valueText(v) : plain(v), column)
  if (r.ok) return r.value
  lost.add(problemWith(r.reason, column.name), text.joins.labelled(where(), text.joins.list(r.got).slice(0, 40)))
  return null
}

export function buildRows({ columns, data }: Laid, lost: Losses): Pick<ReadTable, 'built' | 'rows'> {
  const built = columns.map((c): Column => {
    const options: Option[] = []
    for (const name of c.options) options.push({ id: newOptionId(), name, color: nextColor(options) })
    return { id: newColumnId(), name: c.name, type: c.type, options }
  })
  const rows = data.map(({ number, values }) => {
    const cells: Record<string, CellValue> = {}
    for (const [i, column] of built.entries()) {
      const source = columns[i]?.source ?? 0
      const value = readValue(values[source - 1], column, () => `${columnName(source - 1)}${number}`, lost)
      if (value !== null) cells[column.id] = value
    }
    return cells
  })
  return { built: built.map(({ id, options }) => ({ id, options })), rows }
}
