/** A file's columns onto the columns of a database that already exists. */
import { text } from '../core/text'
import { type Column, fold, isLink, readCell } from '../kinds/database/model'
import { columnName } from '../kinds/sheet/wire'
import { type Losses, Unreadable } from './shape'
import { type Laid, readValue, valueText } from './table'

/** Which column of the file (from 1) goes into which column of the database. */
export type Mapping = readonly { readonly source: number; readonly column: string }[]
export type MappedRow = {
  /** Its row in the file. */
  readonly number: number
  readonly cells: { readonly [columnId: string]: string | number | boolean | readonly string[] }
}

/** By name, ignoring case and width; what has no namesake stays out. */
const sameNames = (laid: Laid, columns: readonly Column[]): Mapping =>
  laid.columns.flatMap((c) => {
    const column = columns.find((x) => fold(x.name.trim()) === fold(c.name.trim()))
    return column ? [{ source: c.source, column: column.id }] : []
  })

export function mapRows(laid: Laid, columns: readonly Column[], given: Mapping | null, lost: Losses) {
  const mapping = given ?? sameNames(laid, columns)
  const pairs = mapping.map((m) => {
    const column = columns.find((c) => c.id === m.column)
    const from = laid.columns.find((c) => c.source === m.source)
    if (!column || !from) throw new Unreadable(text.imports.unreadable.column(m.source))
    return { source: m.source, column }
  })
  if (new Set(pairs.map((p) => p.column.id)).size < pairs.length) {
    throw new Unreadable(text.imports.unreadable.columnTwice)
  }
  const used = new Set(pairs.map((p) => p.source))
  for (const c of laid.columns) if (!used.has(c.source)) lost.add(text.imports.lost.columnLeftOut, c.name)
  const rows = laid.data.map(({ number, values }): MappedRow => {
    const cells: Record<string, string | number | boolean> = {}
    for (const { source, column } of pairs) {
      const v = values[source - 1]
      // Names of choices go over as they are: the ones the column does not have yet are added to it.
      // What the names of rows and files stand for is looked up where the project is (merge.ts).
      if (column.type === 'select' || column.type === 'multi' || isLink(column)) {
        const name = valueText(v).trim()
        if (name && readCell(name, { ...column, type: 'text' }).ok) cells[column.id] = name
        continue
      }
      const value = readValue(v, column, () => `${columnName(source - 1)}${number}`, lost)
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') cells[column.id] = value
      // An unticked box is an empty cell, which here would say nothing instead of "no".
      else if (column.type === 'bool' && typeof v === 'boolean') cells[column.id] = false
    }
    return { number, cells }
  })
  return { mapping, rows: rows.filter((r) => Object.keys(r.cells).length > 0) }
}
