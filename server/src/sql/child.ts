/** The child process that runs SQL an agent wrote (query.ts), over tables copied into its memory. */
import { serve } from '../isolate/serve'
import { openMemory, type Param } from '../store/sqlite'
import type { SqlTables } from './query'

export type Selection = SqlTables & {
  readonly sql: string
  /** Rows to return, and characters of JSON after which no further row is added. */
  readonly limit: number
  readonly chars: number
}
export type Selected =
  | {
      readonly ok: true
      readonly columns: readonly string[]
      readonly rows: readonly (readonly (string | number | null)[])[]
      /** How many rows the query found, returned or not. */
      readonly total: number
    }
  | { readonly ok: false; readonly message: string; readonly ambiguous?: string }

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
const plain = (v: Param) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)

/** Nothing is called this, so whatever reads it fails and says so. */
const nothing = (i: number) => `aina:ambiguous:${i}:`

function select({ tables, ambiguous, sql, limit, chars }: Selection): Selected {
  const db = openMemory()
  try {
    for (const name of new Set(tables.flatMap((t) => t.database ?? []))) db.exec(`ATTACH ':memory:' AS ${quote(name)}`)
    for (const t of tables) {
      const name = `${quote(t.database ?? 'main')}.${quote(t.name)}`
      db.exec(`CREATE TABLE ${name} (${t.columns.map((c) => `${quote(c.name)} ${c.type}`).join(', ')})`)
      // Only a view in temp may be of a table in another database.
      for (const alias of t.aliases) db.exec(`CREATE TEMP VIEW ${quote(alias)} AS SELECT * FROM ${name}`)
      db.insert(`INSERT INTO ${name} VALUES (${t.columns.map(() => '?').join(', ')})`, t.rows)
    }
    // A name without a database is looked for in temp first, so none of the tables called this is found.
    for (const [i, name] of ambiguous.entries()) {
      db.exec(`CREATE TEMP VIEW ${quote(name)} AS SELECT * FROM ${quote(nothing(i))}`)
    }
    db.readOnly()
    let found: ReturnType<typeof db.select>
    try {
      found = db.select(sql)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const name = ambiguous.find((_, i) => message.includes(nothing(i)))
      return { ok: false, message, ...(name === undefined ? {} : { ambiguous: name }) }
    }
    const rows: (string | number | null)[][] = []
    let left = chars
    for (const row of found.rows.slice(0, limit)) {
      const cells = row.map(plain)
      left -= JSON.stringify(cells).length
      if (left < 0 && rows.length) break
      rows.push(cells)
    }
    return { ok: true, columns: found.columns, rows, total: found.rows.length }
  } finally {
    db.close()
  }
}

export const jobs = { select }
await serve(jobs)
