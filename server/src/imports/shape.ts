/** What passes between the parsing child and the server: plain JSON, nothing trusted beyond its shape. */
import type { CellValue, Option, PlainType } from '../kinds/database/model'
import type { CellJson, JsonObject, Range } from '../kinds/sheet/wire'

export const formats = ['xlsx', 'csv', 'docx', 'markdown', 'html', 'text'] as const
export type Format = (typeof formats)[number]
export const importKinds = ['sheet', 'database', 'doc'] as const
export type ImportKind = (typeof importKinds)[number]

export const encodings = ['utf-8', 'big5', 'gb18030', 'shift_jis', 'utf-16le', 'utf-16be'] as const
export type Encoding = (typeof encodings)[number]

/** Something in the file that is not in what was made from it. `where` names the first few places. */
export type Lost = { readonly what: string; readonly count: number; readonly where: readonly string[] }

/** The file as the child opens it. The path is of a blob, whose bytes never change. */
export type Source = { readonly path: string; readonly format: Format; readonly encoding?: Encoding | undefined }

/** A cell of a table before its column has a type. Dates are `2026-04-01` or `2026-04-01T09:30`. */
export type Value =
  | string
  | number
  | boolean
  | null
  | { readonly date: string }
  | { readonly error: string }
  | { readonly uncomputed: true }

export type TabInfo = {
  readonly name: string
  readonly rows: number
  readonly columns: number
  /** Whether it is imported when nobody says which. */
  readonly usual: boolean
}

/** One column of a file and what it becomes. `source` counts the file's columns from 1. */
export type WantedColumn = { readonly source: number; readonly name: string; readonly type: PlainType }
export type TableOptions = {
  readonly tab?: string | undefined
  /** The row with the column names, from 1. null: there is none. Left out: found. */
  readonly headerRow?: number | null | undefined
  /** Exactly these columns. Left out: all that hold something, with the types they look like. */
  readonly columns?: readonly WantedColumn[] | undefined
}

export type TableHead = {
  readonly encoding: Encoding | null
  readonly tabs: readonly TabInfo[]
  readonly tab: string
  readonly headerRow: number | null
  readonly columns: readonly (WantedColumn & { readonly options: readonly string[]; readonly filled: number })[]
  readonly total: number
}

/** One table to make of a workbook, or of a text file, which holds only one. `name` is what it is to be called. */
export type WantedTable = TableOptions & { readonly name?: string | undefined }

/** A whole table with every value read as its column's type. */
export type ReadTable = TableHead & {
  readonly built: readonly { readonly id: string; readonly options: readonly Option[] }[]
  readonly rows: readonly { readonly [columnId: string]: CellValue }[]
}

/** One worksheet laid out by position, as kinds/sheet/snapshot.ts puts it. */
export type BookTab = {
  readonly name: string
  readonly settings: JsonObject
  readonly rowCount: number
  readonly columnCount: number
  readonly cells: readonly (readonly [row: number, col: number, cell: CellJson])[]
  readonly merges: readonly Range[]
  readonly rowData: readonly (readonly [row: number, data: JsonObject])[]
  readonly colData: readonly (readonly [col: number, data: JsonObject])[]
  readonly notes: readonly { readonly row: number; readonly col: number; readonly note: string }[]
  readonly rules: readonly JsonObject[]
}

export type Picture = { readonly name: string; readonly base64: string }
/** A document as HTML or Markdown whose stored pictures are at `aina-picture:<index>`. */
export type DocSource = {
  readonly encoding: Encoding | null
  readonly body: string
  readonly pictures: readonly Picture[]
}

/** Anything the child cannot read says why in the person's words; a crash or a timeout is the isolate's to report. */
export type Answer<T> =
  | { readonly ok: true; readonly value: T; readonly lost: readonly Lost[] }
  | { readonly ok: false; readonly message: string }

export class Unreadable extends Error {}

/** Collects what is lost, one entry per kind, with places for the first few. */
export function losses() {
  const found = new Map<string, { count: number; where: string[] }>()
  const add = (what: string, where?: string, count = 1) => {
    const entry = found.get(what) ?? { count: 0, where: [] }
    entry.count += count
    if (where !== undefined && entry.where.length < 20) entry.where.push(where)
    found.set(what, entry)
  }
  return {
    add,
    /** The same list, with every place said to be in this one. */
    within: (place: string): Losses => ({
      add: (what, where, count) => add(what, where === undefined ? place : `${place} ${where}`, count),
    }),
    list: (): Lost[] => [...found].map(([what, { count, where }]) => ({ what, count, where })),
  }
}
export type Losses = { readonly add: (what: string, where?: string, count?: number) => void }
