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
  /** A second name for the same table. */
  readonly alias: string
  readonly columns: readonly { readonly name: string; readonly type: 'TEXT' | 'REAL' | 'INTEGER' }[]
  readonly rows: readonly (readonly SqlValue[])[]
}

const engine = isolate<typeof jobs>({ entry: join(import.meta.dir, 'child.ts'), timeoutMs: 5_000, maxMemoryMb: 768 })

/** Letters as SQLite compares names: only A to Z have a case. */
export const foldName = (name: string) => name.replace(/[A-Z]+/g, (s) => s.toLowerCase())

const bare = (s: string) => foldName(s).replace(/["'`[\]]/g, '')
/** Whether the statement can be about a table: false only when its name is nowhere in the text, however quoted. */
export function mentions(sql: string, ...names: readonly string[]): boolean {
  const text = bare(sql)
  return names.some((n) => text.includes(bare(n)))
}

export type SqlAnswer =
  | Extract<Selected, { ok: true }>
  | { readonly ok: false; readonly why: Refusal | FailureReason }
  | { readonly ok: false; readonly why: 'sql'; readonly message: string }

/** `owner` is whose turn it uses in the isolate. */
export async function select(
  owner: string,
  sql: string,
  tables: readonly SqlTable[],
  most: { readonly rows: number; readonly chars: number },
): Promise<SqlAnswer> {
  const statement = statementOf(sql)
  if (!statement.ok) return statement
  const r = await engine.run('select', owner, { tables, sql: statement.sql, limit: most.rows, chars: most.chars })
  if (!r.ok) return { ok: false, why: r.why }
  return r.value.ok ? r.value : { ok: false, why: 'sql', message: r.value.message }
}
