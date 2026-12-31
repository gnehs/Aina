import { atLeast } from '../core/access'
import type { ActorSnapshot, Via } from '../core/actor'
import { type Audience, type ChangeDetail, detailAudience, readDetail } from '../core/change'
import { Abort, fail, RuleViolation, type UndoConflict } from '../core/errors'
import type { ChangeId, NodeId } from '../core/ids'
import { kindGone, nodesTable } from '../core/nodes'
import { rowDocTables } from '../core/row-docs'
import { type Told, told } from '../core/saying'
import { NodeIdSchema } from '../core/schema'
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
  readonly detail: Told<ChangeDetail> | null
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

export type ChangeFilter = {
  readonly changeId?: string | undefined
  /** Only those listed after this change, or from it on. */
  readonly after?: { readonly id: string; readonly including: boolean } | undefined
  readonly groupId?: string | undefined
  readonly kind?: 'content' | 'event' | undefined
  /** With `kind`: events of these kinds as well. */
  readonly also?: readonly ChangeDetail['change'][] | undefined
  /** Only changes that touched this one row, for things that are not nodes (a file). */
  readonly row?: { readonly table: string; readonly key: readonly Cell[] } | undefined
  /** Only those that made one of these versions. */
  readonly revs?: readonly number[] | undefined
  /** Only those made after this time. */
  readonly since?: string | undefined
  /** Only those older than this place in a list of several projects: by time, then by id. */
  readonly before?: { readonly at: string; readonly id: string } | undefined
  /** Leaves out what this one did (core/actor.ts actorKey). */
  readonly notBy?: string | undefined
  /** How many are read from the log at a time. */
  readonly page?: number | undefined
}

const parse = <T>(s: string | null): T | null => (s === null ? null : (JSON.parse(s) as T))

/**
 * The log as this handle may see it, the one way history is read for a response. Rows of nodes the
 * handle cannot reach (agent-hidden subtrees, for agents) are not there at all, so listing, undoing
 * and the conflicts an undo reports are all decided by visible rows only. People see every row,
 * including rows of nodes that no longer exist (an undone create); for an agent such a node's
 * visibility cannot be checked, so its rows stay out.
 */
function historyView(h: Handle) {
  const log = storeOf(h).log
  const reach = createView(storeOf(h).db, h.visibility)
  return {
    rows(changeIds: readonly string[]): (RowDb & { rev: number })[] {
      if (changeIds.length === 0) return []
      return log
        .all<RowDb & { rev: number }>(
          `SELECT * FROM change_rows WHERE change_id IN (${changeIds.map(() => '?').join(', ')}) ORDER BY rev, seq`,
          changeIds,
        )
        .filter((r) => r.node_id === null || !h.visibility.hideAgentHidden || reach.reachable(r.node_id))
    },
    /** Changes newest first, `limit` of them counted after hidden-only changes are skipped. */
    *changes(filter: ChangeFilter) {
      const { changeId, after, groupId, kind, also = [], row, revs, since, before, notBy, page = 200 } = filter
      // The same three columns the order is by.
      const sorted = groupId ? ['rev', 'at', 'id'] : ['at', 'rev', 'id']
      const where = [
        ...(changeId ? ['id = ?'] : []),
        ...(groupId ? ['group_id = ?'] : []),
        ...(kind ? [`(kind = ? OR json_extract(detail, '$.change') IN (${also.map(() => '?').join(', ')}))`] : []),
        ...(row ? ['id IN (SELECT change_id FROM change_rows WHERE tbl = ? AND row_key = ?)'] : []),
        ...(revs ? [`rev IN (${revs.map(() => '?').join(', ')})`] : []),
        ...(since ? ['at > ?'] : []),
        ...(after ? [`(${sorted}) ${after.including ? '<=' : '<'} (SELECT ${sorted} FROM changes WHERE id = ?)`] : []),
        ...(before ? ['(at < ? OR (at = ? AND id < ?))'] : []),
        ...(notBy ? ['actor_key <> ?'] : []),
      ].join(' AND ')
      const params = [
        ...(changeId ? [changeId] : []),
        ...(groupId ? [groupId] : []),
        ...(kind ? [kind, ...also] : []),
        ...(row ? [row.table, JSON.stringify(row.key)] : []),
        ...(revs ?? []),
        ...(since ? [since] : []),
        ...(after ? [after.id] : []),
        ...(before ? [before.at, before.at, before.id] : []),
        ...(notBy ? [notBy] : []),
      ]
      const order = sorted.map((column) => `${column} DESC`).join(', ')
      for (let offset = 0; ; offset += page) {
        const batch = log.all<ChangeRowDb>(
          `SELECT * FROM changes ${where ? `WHERE ${where}` : ''} ORDER BY ${order} LIMIT ? OFFSET ?`,
          [...params, page, offset],
        )
        yield* batch
        if (batch.length < page) return
      }
    },
  }
}

const develops = (h: Handle) => atLeast(h.role, 'develop')
const isPerson = (h: Handle) => h.session.actor.kind === 'human'
const mayRead: Readonly<Record<Audience, (h: Handle) => boolean>> = {
  everyone: () => true,
  developers: develops,
  developing_people: (h) => develops(h) && isPerson(h),
  people: isPerson,
}

/** People may know of every app that runs something, so that they can end it. */
const mayKnowApp = (h: Handle, id: NodeId) => isPerson(h) || h.view().findNode(id) !== null

/**
 * The detail this handle may read, by who its kind is for (core/change.ts detailAudience). An
 * unrecognised detail is for people.
 */
function detailFor(h: Handle, stored: string | null): { detail: Told<ChangeDetail> | null; withheld: boolean } {
  const detail = readDetail(parse(stored))
  const audience = detail ? detailAudience[detail.change] : 'people'
  const app = detail?.change === 'trigger' ? detail.app : undefined
  return mayRead[audience](h) && (app === undefined || mayKnowApp(h, app))
    ? { detail: told(detail && publicOf(detail)), withheld: false }
    : { detail: null, withheld: stored !== null }
}

/** Without what Aina keeps for itself: the way back is offered by `apps.get`, to the owner alone. */
function publicOf(detail: ChangeDetail): ChangeDetail {
  if (detail.change !== 'app_published') return detail
  const { point: _, ...rest } = detail
  return rest
}

/** Logged rows as this handle may have them. A row on a node it sees can name others it does not. */
function rowsFor(h: Handle, tables: TableResolver) {
  const { view } = createView(storeOf(h).db, h.visibility)
  return (table: string, row: Row | null): Row | null => row && (tables(table)?.shownTo(row, view) ?? row)
}

/**
 * The project's history, newest first, as historyView shows it: changes with no visible row are left
 * out, and so are events whose detail this handle may not read.
 */
export function listChanges(h: Handle, tables: TableResolver, opts: { limit: number } & ChangeFilter): ChangeSummary[] {
  const out: ChangeSummary[] = []
  if (opts.limit <= 0) return out
  for (const change of changesOf(h, tables, opts)) {
    if (out.push(change) >= opts.limit) break
  }
  return out
}

/** The same, one at a time as they are asked for: for who merges several projects. */
export function* changesOf(h: Handle, tables: TableResolver, opts: ChangeFilter): Generator<ChangeSummary> {
  const history = historyView(h)
  const shown = rowsFor(h, tables)
  const wanted = opts.row && { table: opts.row.table, key: JSON.stringify(opts.row.key) }
  for (const c of history.changes(opts)) {
    const rows = history.rows([c.id])
    if (c.kind === 'content' && rows.length === 0) continue
    // The change may hold the row asked for only among those left out just now; saying so would show it exists.
    if (wanted && !rows.some((r) => r.tbl === wanted.table && r.row_key === wanted.key)) continue
    const { detail, withheld } = detailFor(h, c.detail)
    if (c.kind === 'event' && withheld) continue
    const via = JSON.parse(c.via) as Via
    const app = via.kind === 'app' ? NodeIdSchema.safeParse(via.appId) : null
    yield {
      id: c.id,
      kind: c.kind,
      rev: c.rev,
      at: c.at,
      actor: JSON.parse(c.actor) as ActorSnapshot,
      via,
      action: c.action,
      // Reasons named the app until version 0.2.
      reason: app && !(app.success && mayKnowApp(h, app.data)) ? null : c.reason,
      reasonIsClaim: c.reason_is_claim === 1,
      model: c.model,
      taskId: c.task_id,
      groupId: c.group_id,
      undoes: parse<string[]>(c.undoes) ?? [],
      detail,
      rows: rows.map((r) => ({
        table: r.tbl,
        key: JSON.parse(r.row_key) as unknown[],
        node: r.node_id,
        before: shown(r.tbl, parse<Row>(r.before)),
        after: shown(r.tbl, parse<Row>(r.after)),
      })),
    }
  }
}

export type UndoTarget = { readonly changeId: string } | { readonly groupId: string }
export type UndoResolution = {
  readonly table: string
  readonly key: readonly unknown[]
  readonly choice: 'revert' | 'keep'
}

/** One row's part in the undone changes, oldest change first. */
type Plan = {
  table: AnyTable
  keyCells: Cell[]
  key: string
  steps: { rev: number; before: Row | null; after: Row | null }[]
}

/**
 * Walks a row back through the undone changes, newest first. Each step may be undone only if the row
 * holds what that change left; anything else means someone changed it in between, even when the
 * group's last change was made on top of that edit. Returns where the chain broke, or null.
 */
function unwind(
  p: Plan,
  current: Row | null,
  /** A column that follows from other rows, and says nothing of whether someone else changed this one. */
  follows: string | null,
): { expected: Row | null; found: Row | null } | null {
  let state = current
  for (const step of [...p.steps].reverse()) {
    const left = follows && state && step.after ? { ...step.after, [follows]: state[follows] ?? null } : step.after
    if (!sameContent(p.table, state, left)) return { expected: step.after, found: state }
    state = step.before
  }
  return null
}

/**
 * Undoes one change or a whole group by comparing values, not versions. Each row is unwound through
 * the targets newest first and ends at its state before the earliest target. A row changed by anyone
 * else since, or between two of the targets, is reported as undo_conflict and never overwritten,
 * until the caller answers it with 'revert' (back to before the earliest target) or 'keep'. Runs as
 * one ordinary write, so it can be undone too.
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
  const seen = historyView(h).rows(ids)
  if (seen.length === 0) fail.notFound()
  // What was done to a node of a kind that is gone, and to anything of it, is left as it is. A change of what was
  // in one does not say its kind; the one that made it does.
  const why = new Map<string, string | null>()
  const goneOf = (node: string): string | null => {
    const known = why.get(node)
    if (known !== undefined) return known
    const made = log.get<{ kind: string }>(
      `SELECT json_extract(coalesce(after, before), '$.kind') AS kind FROM change_rows
       WHERE tbl = ? AND row_key = ? ORDER BY rev LIMIT 1`,
      [nodesTable.name, JSON.stringify([node])],
    )
    const gone = made ? kindGone(made.kind) : null
    why.set(node, gone)
    return gone
  }
  const rows = seen.filter((r) => tables(r.tbl) !== null && (r.node_id === null || goneOf(r.node_id) === null))
  if (rows.length === 0) {
    fail.notAllowed([...why.values()].find((w) => w !== null) ?? text.rules.spreadsheetGone)
  }
  const undone = ids.filter((id) => rows.some((r) => r.change_id === id))
  const shown = rowsFor(h, tables)
  // The title of a row's document is a cell of the row, written again from there (decision 81).
  const docs = new Set(
    storeOf(h)
      .db.all<{ doc_id: string }>(`SELECT doc_id FROM ${rowDocTables.docs}`)
      .map((d) => d.doc_id),
  )
  for (const r of rows) {
    if (r.tbl !== rowDocTables.docs) continue
    for (const side of [r.before, r.after]) docs.add(parse<{ doc_id: string }>(side)?.doc_id ?? '')
  }
  const titleFollows = (p: Plan) =>
    p.table.name === nodesTable.name && docs.has(String(p.keyCells[0])) ? 'title' : null
  const plans = new Map<string, Plan>()
  for (const r of rows) {
    const table = tables(r.tbl)
    if (!table) throw new Error(`undo: unknown table ${r.tbl}`)
    const id = `${r.tbl}\u0000${r.row_key}`
    const plan = plans.get(id) ?? { table, keyCells: JSON.parse(r.row_key) as Cell[], key: r.row_key, steps: [] }
    plan.steps.push({ rev: r.rev, before: parse<Row>(r.before), after: parse<Row>(r.after) })
    plans.set(id, plan)
  }
  const choiceOf = (p: Plan) =>
    resolutions.find((x) => x.table === p.table.name && JSON.stringify(x.key) === p.key)?.choice ?? null

  const conflictOf = (p: Plan, expected: Row | null, current: Row | null, rule?: string): UndoConflict => {
    const sample = p.steps.at(-1)?.after ?? p.steps[0]?.before ?? null
    const node = sample === null ? null : p.table.nodeOf(sample)
    const base = {
      ...{ table: p.table.name, key: p.keyCells, node },
      expected: shown(p.table.name, expected),
      current: shown(p.table.name, current),
    }
    return rule === undefined ? base : { ...base, rule }
  }

  try {
    return commit(h, { ...meta, undoes: undone }, 'unchecked', (_tx, raw) => {
      const conflicts: UndoConflict[] = []
      for (const p of plans.values()) {
        const choice = choiceOf(p)
        if (choice === 'keep') continue
        const current = raw.current(p.table, p.keyCells)
        const follows = titleFollows(p)
        const broken = choice === 'revert' ? null : unwind(p, current, follows)
        if (broken) {
          conflicts.push(conflictOf(p, broken.expected, broken.found))
          continue
        }
        const [first] = p.steps
        const target = first?.before ?? null
        if (target === null) raw.del(p.table, p.keyCells, first?.rev)
        else {
          const kept = follows && current ? { ...target, [follows]: current[follows] ?? null } : target
          raw.put(p.table, kept, first?.rev)
        }
      }
      if (conflicts.length) throw new Abort({ code: 'undo_conflict', message: text.errors.undoConflict, conflicts })
      return { undone }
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
      const left = p.steps.at(-1)?.after ?? null
      conflicts.push(conflictOf(p, left, left, b.message))
    }
    throw new Abort({ code: 'undo_conflict', message: text.errors.undoConflict, conflicts })
  }
}
