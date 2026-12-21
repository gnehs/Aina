import type { ActorSnapshot, Via } from '../core/actor'
import { Abort, fail, RuleViolation, type UndoConflict } from '../core/errors'
import type { ChangeId } from '../core/ids'
import { type AnyTable, type Cell, type Row, sameContent, type TableResolver } from '../core/table'
import { text } from '../core/text'
import { type Handle, storeOf, type WriteHandle } from '../gate/gate'
import { createView } from '../gate/view'
import { commit, type WriteMeta } from './committer'

export type ChangeSummary = {
  readonly id: string
  readonly kind: 'content' | 'event'
  readonly rev: number
  readonly at: string
  readonly actor: ActorSnapshot
  readonly via: Via
  readonly action: string
  readonly reason: string | null
  readonly reasonIsClaim: boolean
  readonly model: string | null
  readonly taskId: string | null
  readonly groupId: string
  readonly undoes: readonly string[]
  readonly detail: unknown
  readonly rows: readonly {
    table: string
    key: unknown[]
    node: string | null
    before: Row | null
    after: Row | null
  }[]
}

type ChangeRowDb = {
  id: string
  kind: 'content' | 'event'
  rev: number
  at: string
  actor: string
  via: string
  action: string
  reason: string | null
  reason_is_claim: number
  model: string | null
  task_id: string | null
  group_id: string
  undoes: string | null
  detail: string | null
}
type RowDb = {
  change_id: string
  tbl: string
  row_key: string
  node_id: string | null
  before: string | null
  after: string | null
}

const parse = <T>(s: string | null): T | null => (s === null ? null : (JSON.parse(s) as T))

/**
 * The project's history, newest first. Rows of nodes this handle may not reach (agent-hidden
 * subtrees, for agents) are left out, and so are changes that consisted only of such rows.
 */
export function listChanges(h: Handle, opts: { limit: number; groupId?: string | undefined }): ChangeSummary[] {
  const log = storeOf(h).log
  const reach = createView(storeOf(h).db, h.visibility)
  const changes = opts.groupId
    ? log.all<ChangeRowDb>('SELECT * FROM changes WHERE group_id = ? ORDER BY rev DESC, at DESC LIMIT ?', [
        opts.groupId,
        opts.limit,
      ])
    : log.all<ChangeRowDb>('SELECT * FROM changes ORDER BY at DESC, rev DESC LIMIT ?', [opts.limit])
  const out: ChangeSummary[] = []
  for (const c of changes) {
    const rows = log
      .all<RowDb>('SELECT * FROM change_rows WHERE change_id = ? ORDER BY seq', [c.id])
      .filter((r) => r.node_id === null || reach.reachable(r.node_id))
    if (c.kind === 'content' && rows.length === 0) continue
    out.push({
      id: c.id,
      kind: c.kind,
      rev: c.rev,
      at: c.at,
      actor: JSON.parse(c.actor) as ActorSnapshot,
      via: JSON.parse(c.via) as Via,
      action: c.action,
      reason: c.reason,
      reasonIsClaim: c.reason_is_claim === 1,
      model: c.model,
      taskId: c.task_id,
      groupId: c.group_id,
      undoes: parse<string[]>(c.undoes) ?? [],
      detail: parse(c.detail),
      rows: rows.map((r) => ({
        table: r.tbl,
        key: JSON.parse(r.row_key) as unknown[],
        node: r.node_id,
        before: parse<Row>(r.before),
        after: parse<Row>(r.after),
      })),
    })
  }
  return out
}

export type UndoTarget = { readonly changeId: string } | { readonly groupId: string }
export type UndoResolution = {
  readonly table: string
  readonly key: readonly unknown[]
  readonly choice: 'revert' | 'keep'
}

type Plan = { table: AnyTable; keyCells: Cell[]; key: string; before: Row | null; after: Row | null }

/**
 * Undoes one change or a whole group by comparing values, not versions: for each row the targets
 * touched, the state before the earliest target is put back if the row still holds what the latest
 * target left. Rows changed since are reported as undo_conflict, never overwritten, until the caller
 * answers each with 'revert' or 'keep'. Runs as one ordinary write, so it can be undone too.
 */
export function undo(
  h: WriteHandle,
  meta: WriteMeta,
  tables: TableResolver,
  target: UndoTarget,
  resolutions: readonly UndoResolution[],
) {
  const log = storeOf(h).log
  const ids = (
    'changeId' in target
      ? log.all<{ id: ChangeId }>("SELECT id FROM changes WHERE id = ? AND kind = 'content'", [target.changeId])
      : log.all<{ id: ChangeId }>("SELECT id FROM changes WHERE group_id = ? AND kind = 'content'", [target.groupId])
  ).map((r) => r.id)
  if (ids.length === 0) fail.notFound()

  const rows = log.all<RowDb & { rev: number }>(
    `SELECT * FROM change_rows WHERE change_id IN (${ids.map(() => '?').join(', ')}) ORDER BY rev, seq`,
    ids,
  )
  const plans = new Map<string, Plan>()
  for (const r of rows) {
    const table = tables(r.tbl)
    if (!table) throw new Error(`undo: unknown table ${r.tbl}`)
    const id = `${r.tbl}\u0000${r.row_key}`
    const prev = plans.get(id)
    if (prev) prev.after = parse<Row>(r.after)
    else
      plans.set(id, {
        table,
        keyCells: JSON.parse(r.row_key) as Cell[],
        key: r.row_key,
        before: parse<Row>(r.before),
        after: parse<Row>(r.after),
      })
  }
  const choiceOf = (p: Plan) =>
    resolutions.find((x) => x.table === p.table.name && JSON.stringify(x.key) === p.key)?.choice ?? null

  const conflictOf = (p: Plan, current: Row | null, rule?: string): UndoConflict => {
    const sample = p.after ?? p.before
    const node = sample === null ? null : p.table.nodeOf(sample)
    const base = { table: p.table.name, key: p.keyCells, node, expected: p.after, current }
    return rule === undefined ? base : { ...base, rule }
  }

  try {
    return commit(h, { ...meta, undoes: ids }, null, (_tx, raw) => {
      const conflicts: UndoConflict[] = []
      for (const p of plans.values()) {
        const current = raw.current(p.table, p.keyCells)
        const untouched = sameContent(p.table, current, p.after)
        const choice = untouched ? 'revert' : choiceOf(p)
        if (choice === null) {
          conflicts.push(conflictOf(p, current))
          continue
        }
        if (choice === 'keep') continue
        if (p.before === null) raw.del(p.table, p.keyCells)
        else raw.put(p.table, p.before)
      }
      if (conflicts.length) throw new Abort({ code: 'undo_conflict', message: text.errors.undoConflict, conflicts })
      return { undone: ids }
    })
  } catch (e) {
    // Putting a row back can break a table rule even when nobody touched that row since (its parent is
    // gone, or the move would now close a loop). Unless the caller already insisted on reverting it,
    // that row is a conflict like any other: the caller may keep it as it is now.
    if (!(e instanceof RuleViolation)) throw e
    const conflicts: UndoConflict[] = []
    for (const b of e.broken) {
      const p = plans.get(`${b.table}\u0000${JSON.stringify(b.key)}`)
      if (!p || choiceOf(p) === 'revert') throw e
      conflicts.push(conflictOf(p, p.after, b.message))
    }
    throw new Abort({ code: 'undo_conflict', message: text.errors.undoConflict, conflicts })
  }
}
