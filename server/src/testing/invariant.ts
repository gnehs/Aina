import { type AnyTable, content, type Row, sameContent } from '../core/table'
import type { Handle } from '../gate/gate'
import { storeOf } from '../gate/gate'

/**
 * "Every written row maps to exactly one log record, no more, no less" (spec §8.3, decision 04).
 * Returns human-readable problems; an empty list means the invariant holds.
 *   1. Each live row's (table, key, _rev) appears in log.db exactly once.
 *   2. No (table, key, rev) appears twice in log.db.
 *   3. For each key whose newest log entry is newer than the floor, the live row equals that entry's
 *      after-image (absent when it was a delete). Entries below the floor were undone by a rewind.
 *   4. Nothing is stuck in the outbox.
 */
export function logInvariantProblems(handle: Handle, tables: readonly AnyTable[]): string[] {
  const store = storeOf(handle)
  const problems: string[] = []
  const { floor } = store.clock()
  type LogRow = { tbl: string; row_key: string; rev: number; after: string | null }
  const logRows = store.log.all<LogRow>('SELECT tbl, row_key, rev, after FROM change_rows ORDER BY rev')
  const byVersion = new Map<string, number>()
  const newest = new Map<string, LogRow>()
  for (const r of logRows) {
    const v = `${r.tbl} ${r.row_key} @${r.rev}`
    byVersion.set(v, (byVersion.get(v) ?? 0) + 1)
    newest.set(`${r.tbl} ${r.row_key}`, r)
  }
  for (const [v, n] of byVersion) if (n > 1) problems.push(`${v} logged ${n} times`)

  for (const table of tables) {
    const live = store.db.all<Row & { _rev: number }>(`SELECT * FROM ${table.name}`)
    const liveByKey = new Map(live.map((r) => [JSON.stringify(table.key.map((k) => r[k] ?? null)), r]))
    for (const [key, row] of liveByKey) {
      const n = byVersion.get(`${table.name} ${key} @${row._rev}`) ?? 0
      if (n !== 1) problems.push(`${table.name} ${key} @${row._rev} has ${n} log records`)
    }
    for (const [k, entry] of newest) {
      if (!k.startsWith(`${table.name} `) || entry.rev <= floor) continue
      const row = liveByKey.get(entry.row_key) ?? null
      const after = entry.after === null ? null : (JSON.parse(entry.after) as Row)
      if (!sameContent(table, row ? content(table, row) : null, after)) {
        problems.push(`${table.name} ${entry.row_key}: live row differs from its newest log record @${entry.rev}`)
      }
    }
  }
  const stuck = store.db.get<{ n: number }>('SELECT count(*) AS n FROM _aina_outbox')?.n ?? 0
  if (stuck) problems.push(`${stuck} records stuck in _aina_outbox`)
  return problems
}
