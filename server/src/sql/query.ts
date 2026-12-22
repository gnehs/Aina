/**
 * SQL that agents write, away from the server and from every file it has. The statement runs in a child
 * process on an empty database in memory, into which only the tables the caller may see were copied. So
 * whatever it says, there is nothing else to read, nothing to change, and an endless query ends alone.
 */
import { join } from 'node:path'
import { type FailureReason, isolate } from '../isolate/pool'
import type { jobs, Selected } from './child'
import { type Refusal, statementOf } from './statement'

export type SqlValue = string | number | null
export type SqlTable = {
  readonly name: string
  /** What goes before the name, as in "a"."b". null: nothing. */
  readonly database: string | null
  /** Other names for the same table, used without a database. */
  readonly aliases: readonly string[]
  readonly columns: readonly { readonly name: string; readonly type: 'TEXT' | 'REAL' | 'INTEGER' }[]
  readonly rows: readonly (readonly SqlValue[])[]
}

/** What a statement can find. */
export type SqlTables = {
  readonly tables: readonly SqlTable[]
  /** Names of more than one table. Without a database before it, using one is an error and not a guess. */
  readonly ambiguous: readonly string[]
}

/** SQLite attaches no more to one connection. */
export const mostDatabases = 10

const engine = isolate<typeof jobs>({ entry: join(import.meta.dir, 'child.ts'), timeoutMs: 5_000, maxMemoryMb: 768 })

/** Letters as SQLite compares names: only A to Z have a case. */
export const foldName = (name: string) => name.replace(/[A-Z]+/g, (s) => s.toLowerCase())

const bare = (s: string) => foldName(s).replace(/["'`[\]]/g, '')
/** Whether the statement can be about a table: false only when its name is nowhere in the text, however quoted. */
export function mentions(sql: string, ...names: readonly string[]): boolean {
  const text = bare(sql)
  return names.some((n) => text.includes(bare(n)))
}

/** Whether the name and a dot come right before one of `tables`, as a database's does, and not only before a column. */
export function qualifies(sql: string, name: string, tables: readonly string[]): boolean {
  const text = bare(sql)
  const word = bare(name)
  const following = tables.map(bare)
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    const after = /^\s*\.\s*/.exec(text.slice(i + word.length))
    if (after && following.some((t) => text.startsWith(t, i + word.length + after[0].length))) return true
  }
  return false
}

export type SqlAnswer =
  | Extract<Selected, { ok: true }>
  | { readonly ok: false; readonly why: Refusal | FailureReason }
  | { readonly ok: false; readonly why: 'sql'; readonly message: string }
  | { readonly ok: false; readonly why: 'ambiguous'; readonly name: string }

/** `owner` is whose turn it uses in the isolate. */
export async function select(
  owner: string,
  sql: string,
  { tables, ambiguous }: SqlTables,
  most: { readonly rows: number; readonly chars: number },
): Promise<SqlAnswer> {
  const statement = statementOf(sql)
  if (!statement.ok) return statement
  const r = await engine.run('select', owner, {
    tables,
    ambiguous,
    sql: statement.sql,
    limit: most.rows,
    chars: most.chars,
  })
  if (!r.ok) return { ok: false, why: r.why }
  if (r.value.ok) return r.value
  if (r.value.ambiguous !== undefined) return { ok: false, why: 'ambiguous', name: r.value.ambiguous }
  return { ok: false, why: 'sql', message: r.value.message }
}
