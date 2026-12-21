import { z } from 'zod'
import type { NodeId, Rev } from './ids'

/** Tracked columns hold only these. Booleans are 0/1, JSON is a string. */
export type Cell = string | number | null
export type Row = { readonly [column: string]: Cell }
export type Stamped<R extends Row> = R & { readonly _rev: Rev }

type Shape = { readonly [column: string]: z.ZodType<Cell> }
type RowOf<S extends Shape> = { readonly [K in keyof S]: z.infer<S[K]> }

/**
 * A tracked table: every row carries `_rev`, and only the committer writes it. Declare it once and
 * the platform derives versioning, change capture, undo, search indexing and visibility from it.
 * The SQL table itself comes from a migration; tables.test.ts checks the two agree.
 */
export type TableDef<R extends Row = Row> = {
  readonly name: string
  readonly key: readonly (keyof R & string)[]
  readonly columns: readonly (keyof R & string)[]
  readonly parse: (raw: unknown) => R
  /** Which node a row belongs to; null for project-wide rows that are not in the tree. */
  readonly node: (row: R) => NodeId | null
  /** Plain text to index for search, or null. Tokenized by fts/ before it reaches SQLite. */
  readonly search?: (row: R) => string | null
}

export type KeyOf<R extends Row> = { readonly [column: string]: Cell } & Partial<R>

const identifier = /^[a-z_][a-z0-9_]*$/

export function defineTable<S extends Shape>(def: {
  readonly name: string
  readonly key: readonly (keyof S & string)[]
  readonly columns: S
  readonly node: (row: RowOf<S>) => NodeId | null
  readonly search?: (row: RowOf<S>) => string | null
}): TableDef<RowOf<S>> {
  const columns = Object.keys(def.columns)
  for (const name of [def.name, ...columns]) {
    if (!identifier.test(name)) throw new Error(`defineTable: "${name}" is not a plain SQL identifier`)
  }
  if (columns.includes('_rev')) throw new Error(`defineTable(${def.name}): _rev is added by the platform`)
  for (const k of def.key) {
    if (!columns.includes(k)) throw new Error(`defineTable(${def.name}): key column "${k}" is not declared`)
  }
  const schema = z.strictObject(def.columns as { [k: string]: z.ZodType<Cell> })
  const table: TableDef<RowOf<S>> = {
    name: def.name,
    key: def.key,
    columns: columns as (keyof S & string)[],
    parse: (raw) => schema.parse(raw) as RowOf<S>,
    node: def.node,
    ...(def.search ? { search: def.search } : {}),
  }
  return Object.freeze(table)
}

export function keyValues<R extends Row>(table: TableDef<R>, row: KeyOf<R>): Cell[] {
  return table.key.map((k) => {
    const v = row[k]
    if (v === undefined) throw new Error(`${table.name}: key column "${k}" missing`)
    return v
  })
}

/** Stable string form of a row's key, used in the log and the search index. */
export function rowKey<R extends Row>(table: TableDef<R>, row: KeyOf<R>): string {
  return JSON.stringify(keyValues(table, row))
}

/** The row's declared columns only, in declaration order, without `_rev`. */
export function content(table: { readonly columns: readonly string[] }, row: Row): Row {
  const out: Record<string, Cell> = {}
  for (const c of table.columns) out[c] = row[c] ?? null
  return out
}

export function sameContent(table: { readonly columns: readonly string[] }, a: Row | null, b: Row | null): boolean {
  if (a === null || b === null) return a === b
  return table.columns.every((c) => (a[c] ?? null) === (b[c] ?? null))
}

/**
 * A table with its row type erased, for code that handles rows of many tables at once (the committer,
 * undo). Every row going in is parsed by the table's own schema first, so nothing is trusted blindly.
 */
export type AnyTable = {
  readonly name: string
  readonly key: readonly string[]
  readonly columns: readonly string[]
  readonly parse: (raw: unknown) => Row
  readonly nodeOf: (row: Row) => NodeId | null
  readonly searchOf: ((row: Row) => string | null) | null
}

export function eraseTable<R extends Row>(t: TableDef<R>): AnyTable {
  const search = t.search
  return {
    name: t.name,
    key: t.key,
    columns: t.columns,
    parse: t.parse,
    nodeOf: (row) => t.node(t.parse(content(t, row))),
    searchOf: search ? (row) => search(t.parse(content(t, row))) : null,
  }
}

/** Looks up a table by its SQL name. Built at assembly from the platform and kind tables. */
export type TableResolver = (name: string) => AnyTable | null
