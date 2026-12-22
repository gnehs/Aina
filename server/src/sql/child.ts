/** The child process that runs SQL an agent wrote (query.ts), over tables copied into its memory. */
import { serve } from '../isolate/serve'
import { openMemory, type Param } from '../store/sqlite'
import type { SqlTable } from './query'

export type Selection = {
  readonly tables: readonly SqlTable[]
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
  | { readonly ok: false; readonly message: string }

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`
const plain = (v: Param) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)

function select({ tables, sql, limit, chars }: Selection): Selected {
  const db = openMemory()
  try {
    for (const t of tables) {
      db.exec(`CREATE TABLE ${quote(t.name)} (${t.columns.map((c) => `${quote(c.name)} ${c.type}`).join(', ')})`)
      if (t.alias !== t.name) db.exec(`CREATE VIEW ${quote(t.alias)} AS SELECT * FROM ${quote(t.name)}`)
      db.insert(`INSERT INTO ${quote(t.name)} VALUES (${t.columns.map(() => '?').join(', ')})`, t.rows)
    }
    db.readOnly()
    let found: ReturnType<typeof db.select>
    try {
      found = db.select(sql)
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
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
serve(jobs)
