import type { ChangeRecord } from '../core/change'
import { failpoint } from './failpoint'
import type { Db } from './sqlite'

const autoGroupGapMs = 10 * 60 * 1000

/**
 * Appends one record to log.db. Idempotent: the change id is the primary key, and a record that is
 * already there is skipped whole, rows included. Must run inside a log.db transaction.
 * Without a task id, consecutive changes by the same actor within 10 minutes share a group.
 */
export function appendRecord(log: Db, r: ChangeRecord): void {
  if (log.get('SELECT 1 AS x FROM changes WHERE id = ?', [r.id])) return
  let group = r.taskId ? `task:${r.taskId}` : `auto:${r.id}`
  if (!r.taskId) {
    const last = log.get<{ group_id: string; at: string }>(
      `SELECT group_id, at FROM changes WHERE actor_key = ? AND task_id IS NULL AND kind = 'content'
       ORDER BY at DESC, rev DESC LIMIT 1`,
      [r.actorKey],
    )
    if (last && r.kind === 'content' && Date.parse(r.at) - Date.parse(last.at) < autoGroupGapMs) group = last.group_id
  }
  log.run(
    `INSERT INTO changes (id, kind, rev, at, actor, actor_key, via, action, reason, reason_is_claim, model, task_id,
       group_id, undoes, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      r.id,
      r.kind,
      r.rev,
      r.at,
      JSON.stringify(r.actor),
      r.actorKey,
      JSON.stringify(r.via),
      r.action,
      r.reason,
      r.reasonIsClaim ? 1 : 0,
      r.model,
      r.taskId,
      group,
      r.undoes.length ? JSON.stringify(r.undoes) : null,
      r.detail === null || r.detail === undefined ? null : JSON.stringify(r.detail),
    ],
  )
  r.rows.forEach((row, seq) => {
    log.run(
      'INSERT INTO change_rows (change_id, seq, tbl, row_key, node_id, rev, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        r.id,
        seq,
        row.table,
        row.key,
        row.node,
        r.rev,
        row.before === null ? null : JSON.stringify(row.before),
        row.after === null ? null : JSON.stringify(row.after),
      ],
    )
  })
}

/**
 * Moves committed records from data.db `_aina_outbox` to log.db. Every crash point converges:
 * before the log insert the rows are still in the outbox; after it, the next drain re-inserts
 * (skipped by appendRecord) and then deletes them.
 */
export function drainOutbox(data: Db, log: Db): number {
  const rows = data.all<{ change_id: string; body: string }>('SELECT change_id, body FROM _aina_outbox ORDER BY rev')
  if (rows.length === 0) return 0
  log.tx(() => {
    for (const row of rows) appendRecord(log, JSON.parse(row.body) as ChangeRecord)
  })
  failpoint('drain.after_log_insert')
  data.tx(() => {
    for (const row of rows) data.run('DELETE FROM _aina_outbox WHERE change_id = ?', [row.change_id])
  })
  return rows.length
}
