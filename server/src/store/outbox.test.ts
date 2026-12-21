import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { ChangeRecord } from '../core/change'
import type { ChangeId, TaskId } from '../core/ids'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { appendRecord, grouping } from './outbox'
import { openDb } from './sqlite'

afterEach(cleanupTempDirs)

const record = (id: string, at: number, actorKey: string, taskId: string | null): ChangeRecord => ({
  id: id as ChangeId,
  kind: 'content',
  rev: at,
  at: new Date(at).toISOString(),
  actor: { kind: 'human', userId: 'usr_x', name: 'x' },
  actorKey,
  via: { kind: 'web' },
  action: 'tree.rename_node',
  reason: null,
  reasonIsClaim: false,
  model: null,
  taskId: taskId as TaskId | null,
  undoes: [],
  detail: null,
  rows: [],
})

test("a task_id groups one actor's changes, and reusing it after the gap starts a new group", () => {
  const log = openDb(join(tempDir(), 'log.db'))
  migrate(log, loadMigrations(srcRoot, 'log'), () => log.path)
  const t0 = Date.parse('2026-12-01T00:00:00Z')
  const later = t0 + grouping.taskGapMs + 1
  const groups = (records: ChangeRecord[]) => {
    log.tx(() => {
      for (const r of records) appendRecord(log, r)
    })
    return records.map(
      (r) => log.get<{ group_id: string }>('SELECT group_id FROM changes WHERE id = ?', [r.id])?.group_id,
    )
  }
  const [first, sameRun, otherAgent, monthLater] = groups([
    record('chg_1', t0, 'agent:a', 'T'),
    record('chg_2', t0 + 60_000, 'agent:a', 'T'),
    record('chg_3', t0 + 120_000, 'agent:b', 'T'),
    record('chg_4', later + 120_000, 'agent:a', 'T'),
  ])
  expect(sameRun).toBe(first)
  expect(otherAgent).not.toBe(first)
  expect(monthLater).not.toBe(first)
  log.close()
})
