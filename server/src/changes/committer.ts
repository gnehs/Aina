import type { ActorSnapshot, Via } from '../core/actor'
import { libraryTables } from '../core/apps'
import type { ChangeDetail, ChangeRecord, RowChange } from '../core/change'
import {
  Abort,
  type BrokenRule,
  type ChangeReceipt,
  type ConflictRow,
  invalid,
  notFound,
  RuleViolation,
  receiptRowsMax,
} from '../core/errors'
import { asRev, type ChangeId, type NodeId, newId, type Rev, type TaskId } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { mayMoveRowDocs, rowDocsMoved, rowDocTables } from '../core/row-docs'
import {
  type AnyTable,
  type Cell,
  content,
  eraseTable,
  type KeyOf,
  keyValues,
  type Row,
  type RuleReader,
  type SettleWriter,
  type Stamped,
  sameContent,
  type TableDef,
} from '../core/table'
import { text } from '../core/text'
import { type IndexedRow, reindexRows } from '../fts/index'
import { storeOf, type WriteHandle } from '../gate/gate'
import { byParent, treeStands } from '../gate/tree'
import { createView, type ReadView, type ViewHandle, whereOf } from '../gate/view'
import { failpoint } from '../store/failpoint'
import { drainOutbox } from '../store/outbox'
import type { Db } from '../store/sqlite'

/** Who and why, carried by every write into its log record. Built by invoke from the session and wire meta. */
export type WriteMeta = {
  readonly action: string
  readonly actor: ActorSnapshot
  readonly actorKey: string
  readonly via: Via
  readonly reason: string | null
  readonly reasonIsClaim: boolean
  readonly taskId: TaskId | null
  readonly model: string | null
  readonly dryRun: boolean
  readonly undoes?: readonly ChangeId[]
}

/**
 * What a write action's `run` receives. Reads see this transaction's own writes. The only writes are
 * put and del on tracked tables; there is no raw SQL here.
 */
export interface WriteTx extends ReadView {
  /** The clock value this transaction stamps on every row it writes. */
  readonly rev: Rev
  /** Inserts or replaces a whole row. A `_rev` on the input is ignored: the committer stamps it. */
  put<R extends Row>(table: TableDef<R>, row: R | Stamped<R>): void
  del<R extends Row>(table: TableDef<R>, key: KeyOf<R>): void
  /**
   * Whether anything this transaction wrote so far differs from what was there before it. A write that
   * puts back the same content is not a change: the clock does not advance and `rev` is never used.
   */
  changed(): boolean
  /**
   * Versions the caller wrote itself after its basis, on top of what it had read. A row last changed by
   * one of them is not news to the caller. It is trusted as far as `basis` is: both only say what the
   * caller has seen, and claiming too much overwrites only what it could have overwritten anyway.
   */
  ownRevs(revs: readonly Rev[]): void
  /**
   * What the change log shows for this write besides its rows, as JSON (a sheet records the A1
   * addresses it wrote, which the rows' stable ids cannot tell a reader). The last call wins.
   */
  detail(value: ChangeDetail): void
}

/** Row-type-erased writes for changes/ itself (undo replays rows of any table). Same checks as WriteTx. */
export type RawWriter = {
  current(table: AnyTable, keyCells: readonly Cell[]): Row | null
  /** `undoes` is the version of the earliest change this row goes back past (core/table.ts RuleChange). */
  put(table: AnyTable, row: Row, undoes?: number): void
  del(table: AnyTable, keyCells: readonly Cell[], undoes?: number): void
}

export type Committed<T> = { readonly value: T; readonly receipt: ChangeReceipt | null }

type Touched = {
  readonly table: AnyTable
  readonly keyCells: Cell[]
  readonly key: string
  /** As the table's schema has it, like `after`: checked once, when it comes in. */
  readonly before: Row | null
  /** The `_rev` of `before`. */
  readonly beforeRev: Rev | null
  /** The row's version for the conflict check: its _rev, or when it was deleted (tombstone), or 0. */
  readonly version: number
  written: boolean
  /** The row as this transaction last left it. Every write goes through `raw`, so nothing has to read it back. */
  after: Row | null
  undoes: number | null
  /** Written only because of another row (core/table.ts Settle): not the caller's, so not in the receipt. */
  settled: boolean
}

/**
 * What a write is checked against. A Rev is the clock value the caller read; every write action
 * carries one (invoke requires it, defineAction's types require it in the schema). 'unchecked' skips
 * the version check and is for undo alone, which compares values instead (changes/history.ts).
 */
export type Basis = Rev | 'unchecked'

/** The tables that decide what a view shows of the others. */
const deciding: ReadonlySet<string> = new Set([nodesTable.name, libraryTables.appFolders, rowDocTables.docs])

/** Thrown to roll back a dry run after the receipt is computed. */
const dryRunRollback = Symbol('dry run')

/** Half a surrogate pair is no text SQLite can hold: what it would read back stands in for it from the start. */
const asStored = (row: Row): Row =>
  Object.values(row).every((v) => typeof v !== 'string' || v.isWellFormed())
    ? row
    : Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? v.toWellFormed() : v]))

type Statements = {
  readonly select: string
  readonly put: string
  readonly del: string
  /** Of a row that is there: these columns, then `_rev`, then the key. The indexes over the others are left alone. */
  readonly update: (columns: readonly string[]) => string
}
const statements = new WeakMap<AnyTable, Statements>()

/** The same few for every row of a table, so they are put together once. */
function sqlOf(t: AnyTable): Statements {
  const known = statements.get(t)
  if (known) return known
  const where = t.key.map((k) => `${k} = ?`).join(' AND ')
  const columns = t.derived ? t.columns : [...t.columns, '_rev']
  const updates = columns.filter((c) => !t.key.includes(c)).map((c) => `${c} = excluded.${c}`)
  const updating = new Map<string, string>()
  const made: Statements = {
    select: `SELECT * FROM ${t.name} WHERE ${where}`,
    put: `INSERT INTO ${t.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
      ON CONFLICT (${t.key.join(', ')}) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
    del: `DELETE FROM ${t.name} WHERE ${where}`,
    update(changed) {
      const key = changed.join()
      const sql =
        updating.get(key) ??
        `UPDATE ${t.name} SET ${[...changed, '_rev'].map((c) => `${c} = ?`).join(', ')} WHERE ${where}`
      updating.set(key, sql)
      return sql
    },
  }
  statements.set(t, made)
  return made
}

const select = (db: Db, t: AnyTable, keyCells: readonly Cell[]) => db.get<Stamped<Row>>(sqlOf(t).select, keyCells)

/**
 * Runs one write body in one synchronous SQLite transaction on the project's only connection.
 * In order: run the body (put/del apply immediately), drop rows that ended where they started,
 * check every row written or depended on belongs to a node this handle may see, check conflicts on
 * those rows, check every changed row against its table's rules, advance the clock, update the
 * search index, write the outbox record.
 * Applying before checking means rows written as a side effect are checked too; a conflict rolls
 * everything back. After COMMIT the outbox is drained into log.db.
 */
export function commit<T>(
  handle: WriteHandle,
  meta: WriteMeta,
  basis: Basis,
  body: (tx: WriteTx, raw: RawWriter) => T,
): Committed<T> {
  const store = storeOf(handle)
  const db = store.db
  const { clock, floor } = store.clock()
  if (basis !== 'unchecked' && basis > clock) {
    throw new Abort(invalid([{ path: 'basis', message: text.issues.basisFromFuture(clock) }]))
  }
  const rev = asRev(clock + 1)
  const startView = createView(db, handle.visibility)
  const startTree = startView.tree()
  startView.view.appFolder()
  /** Whether this write may have changed which nodes there are, or what they are. */
  let treeMoved = false
  const live = createView(db, handle.visibility, { known: () => (treeMoved ? null : startTree) })
  const touched = new Map<string, Touched>()
  const own = new Set<number>()
  const { app } = handle.visibility
  let detail: ChangeDetail | null = null
  let settling = false

  /** After every write to a tracked row. */
  const wrote = ({ table, keyCells }: Touched, before: Row | null, after: Row | null) => {
    if (deciding.has(table.name)) {
      treeMoved = true
      live.invalidate()
    }
    if (treeMoved || startTree.stored.docs.size === 0 || !mayMoveRowDocs(table.name, before, after)) return
    treeMoved =
      table.name !== rowDocTables.rows ||
      db.get(`SELECT 1 FROM ${rowDocTables.docs} WHERE node_id = ? AND row_id = ?`, keyCells) !== null
  }

  const touch = (table: AnyTable, keyCells: Cell[]): Touched => {
    const key = JSON.stringify(keyCells)
    const id = `${table.name}\u0000${key}`
    let t = touched.get(id)
    if (!t) {
      const stored = select(db, table, keyCells)
      const before = stored && table.typed(stored)
      const beforeRev = stored?._rev ?? null
      const version =
        beforeRev ??
        db.get<{ rev: number }>('SELECT rev FROM _aina_tombstones WHERE tbl = ? AND row_key = ?', [table.name, key])
          ?.rev ??
        0
      t = {
        ...{ table, keyCells, key, before, beforeRev, version },
        ...{ written: false, after: before, undoes: null, settled: settling },
      }
      touched.set(id, t)
    }
    return t
  }

  /** Derived rows skip versions, the log and undo, but still only land on nodes this handle may reach. */
  const reachDerived = (table: AnyTable, row: Row) => {
    const node = table.nodeOf(row)
    if (node !== null && !live.reachable(node)) throw new Abort(notFound)
  }

  const raw: RawWriter = {
    current: (table, keyCells) => {
      const row = select(db, table, keyCells)
      return row ? content(table, row) : null
    },
    put(table, input, undoes) {
      const parsed = table.typed(asStored(content(table, input)))
      if (table.derived) {
        reachDerived(table, parsed)
        db.run(
          sqlOf(table).put,
          table.columns.map((c) => parsed[c] ?? null),
        )
        return
      }
      const t = touch(
        table,
        table.key.map((k) => parsed[k] ?? null),
      )
      t.undoes = undoes ?? null
      const was = t.after
      const cells = (columns: readonly string[]) => columns.map((c) => parsed[c] ?? null)
      if (was === null) db.run(sqlOf(table).put, [...cells(table.columns), rev])
      else {
        const changed = table.columns.filter((c) => (was[c] ?? null) !== (parsed[c] ?? null))
        if (changed.length === 0) return
        db.run(sqlOf(table).update(changed), [...cells(changed), rev, ...t.keyCells])
      }
      t.written = true
      t.after = parsed
      wrote(t, was, parsed)
    },
    del(table, keyCells, undoes) {
      if (table.derived) {
        const row = select(db, table, keyCells)
        if (!row) return
        reachDerived(table, row)
        db.run(sqlOf(table).del, keyCells)
        return
      }
      const t = touch(table, [...keyCells])
      t.undoes = undoes ?? null
      if (!t.after) return
      db.run(sqlOf(table).del, t.keyCells)
      const was = t.after
      t.written = true
      t.after = null
      wrote(t, was, null)
    },
  }

  const tx: WriteTx = {
    ...live.view,
    rev,
    put: (table, row) => raw.put(eraseTable(table), row),
    del: (table, key) => raw.del(eraseTable(table), keyValues(table, key)),
    depend: (table, key) => {
      const erased = eraseTable(table)
      if (erased.derived) throw new Error(`depend: ${table.name} is derived and has no versions`)
      touch(erased, keyValues(table, key))
    },
    ownRevs: (revs) => {
      for (const r of revs) own.add(r)
    },
    changed: () => [...touched.values()].some((t) => t.written && !sameContent(t.table, t.before, t.after)),
    detail: (value) => {
      detail = value
    },
  }

  const ruleReader: RuleReader = {
    get(table, key) {
      const row = select(db, eraseTable(table), keyValues(table, key))
      return row ? table.parse(content(table, row)) : null
    },
    list(table, filter) {
      const w = whereOf(table, filter)
      return db.all<Row>(`SELECT * FROM ${table.name}${w.sql}`, w.params).map((r) => table.parse(content(table, r)))
    },
    listSince(table, filter, since) {
      const w = whereOf(table, filter)
      const sql = `SELECT * FROM ${table.name}${w.sql || ' WHERE TRUE'} AND _rev >= ? AND _rev < ?`
      return db.all<Row>(sql, [...w.params, since, rev]).map((r) => table.parse(content(table, r)))
    },
  }

  /** Rows that ended where they started were not written, and keep the version they had. */
  const dropUnchanged = () => {
    for (const t of touched.values()) {
      if (!t.written || !sameContent(t.table, t.before, t.after)) continue
      if (t.after && t.beforeRev !== null) db.run(sqlOf(t.table).update([]), [t.beforeRev, ...t.keyCells])
      t.written = false
    }
  }

  const settle = () => {
    const changed = new Map<AnyTable['name'], { table: AnyTable; changes: Pick<Touched, 'before' | 'after'>[] }>()
    for (const t of touched.values()) {
      if (!t.written || !t.table.settle) continue
      const of = changed.get(t.table.name) ?? { table: t.table, changes: [] }
      of.changes.push({ before: t.before, after: t.after })
      changed.set(t.table.name, of)
    }
    if (changed.size === 0) return
    const io: SettleWriter = {
      get: ruleReader.get,
      list: ruleReader.list,
      put: (table, row) => raw.put(eraseTable(table), row),
      moved: () => {
        db.run(
          'INSERT INTO _aina_node_revs (node_id, rev) VALUES (?, ?) ON CONFLICT (node_id) DO UPDATE SET rev = excluded.rev',
          [rowDocsMoved, rev],
        )
      },
    }
    settling = true
    for (const { table, changes } of changed.values()) {
      table.settle?.(changes, io)
    }
    settling = false
    dropUnchanged()
  }

  let dry: Committed<T> | null = null
  let committed: ChangeRecord | undefined
  const finish = (value: T): Committed<T> => {
    dropUnchanged()
    if (![...touched.values()].some((t) => t.written)) return { value, receipt: null }

    // Visibility comes first, so nothing below (conflict rows, rule messages) can describe a row this
    // handle may not see. A row may be changed or depended on only if its node was reachable before
    // the write (trash counts, agent-hidden does not); a new row only if it lands on a visible node, or on
    // one this write itself trashes, as undoing a restore does: it could have come first just as well.
    const end = treeMoved ? createView(db, handle.visibility) : startView
    // An app may add a row's document where it may write the database, and never changes one that was there.
    const appMayWrite = (node: NodeId) => {
      const doc = end.view.rowDoc(node) ?? startView.view.rowDoc(node)
      if (!doc) return app?.nodes.get(node) === 'write'
      const made = touched.get(`${nodesTable.name}\u0000${JSON.stringify([node])}`)
      return made !== undefined && made.before === null && app?.nodes.get(doc.databaseId) === 'write'
    }
    /** Whether the app knows of the node at all: a row's document, by the database it declared. */
    const appKnows = (node: NodeId) => app?.nodes.has(end.view.rowDoc(node)?.databaseId ?? node) === true
    const landsOn = (node: NodeId) =>
      end.view.findNode(node) !== null || (startView.view.findNode(node) !== null && end.reachable(node))
    for (const t of touched.values()) {
      const row = t.before ?? t.after
      const node = row ? t.table.nodeOf(row) : null
      // An app writes only where it declared it would, and in the library only from its own folder to it.
      if (app !== null && t.written && node !== null && !appMayWrite(node)) {
        throw new Abort(appKnows(node) ? { code: 'not_allowed', message: text.apps.rules.notDeclared } : notFound)
      }
      if (app !== null && t.written && node === null) {
        const own = (row: Row | null, view: ReadView) => {
          const folder = row && t.table.folderOf(row, ruleReader)
          return row === null || (folder !== null && view.appFolder()?.holds(folder) === true)
        }
        if (!own(t.before, startView.view) || !own(t.after, end.view)) {
          throw new Abort(app.files ? { code: 'not_allowed', message: text.apps.rules.notOwnFile } : notFound)
        }
      }
      if (node === null) continue
      const allowed = t.before ? startView.reachable(node) : landsOn(node)
      if (!allowed) throw new Abort(notFound)
    }

    if (basis !== 'unchecked') {
      const stale: ConflictRow[] = []
      for (const t of touched.values()) {
        const effective = Math.max(t.version, floor)
        if (effective <= basis || own.has(effective)) continue
        stale.push({
          table: t.table.name,
          key: t.keyCells,
          node: t.before ? t.table.nodeOf(t.before) : null,
          rev: effective,
          current:
            t.before && t.beforeRev !== null
              ? { ...t.table.shownTo(t.before, startView.view), _rev: t.beforeRev }
              : null,
        })
      }
      if (stale.length) throw new Abort({ code: 'conflict', message: text.errors.conflict, basis, rows: stale })
    }

    settle()

    const rows: RowChange[] = []
    const receiptRows: ChangeReceipt['rows'][number][] = []
    for (const t of touched.values()) {
      if (!t.written) continue
      const holder = t.after ?? t.before
      rows.push({
        table: t.table.name,
        key: t.key,
        node: holder ? t.table.nodeOf(holder) : null,
        before: t.before,
        after: t.after,
      })
      if (!t.settled && receiptRows.length < receiptRowsMax) {
        receiptRows.push({
          table: t.table.name,
          key: t.keyCells,
          op: !t.before ? 'insert' : !t.after ? 'delete' : 'update',
        })
      }
    }
    // Everything the caller wrote may have been put back by what follows from it.
    if (rows.length === 0) return { value, receipt: null }

    const broken: BrokenRule[] = []
    for (const t of touched.values()) {
      if (!t.written) continue
      const message = t.table.brokenRule({ before: t.before, after: t.after, undoes: t.undoes }, ruleReader)
      if (message !== null) broken.push({ table: t.table.name, key: t.keyCells, message })
    }
    const [first] = broken
    if (first) throw new RuleViolation(first, broken)

    db.run('UPDATE _aina_meta SET clock = ? WHERE id = 1', [rev])
    const changed = new Set(rows.flatMap((r) => (r.node === null ? [] : [r.node])))
    // A row's document going to the trash or back changes what its database answers, and writes nothing there.
    for (const t of touched.values()) {
      if (!t.written || t.table.name !== nodesTable.name || t.before?.deleted_at === t.after?.deleted_at) continue
      const of = db.get<{ node_id: string }>(`SELECT node_id FROM ${rowDocTables.docs} WHERE doc_id = ?`, t.keyCells)
      if (of) changed.add(of.node_id as NodeId)
    }
    for (const node of changed) {
      db.run(
        'INSERT INTO _aina_node_revs (node_id, rev) VALUES (?, ?) ON CONFLICT (node_id) DO UPDATE SET rev = excluded.rev',
        [node, rev],
      )
    }
    for (const t of touched.values()) {
      if (!t.written) continue
      if (t.after) {
        // Only a row that was not there and has a version was deleted before.
        if (!t.before && t.version > 0)
          db.run('DELETE FROM _aina_tombstones WHERE tbl = ? AND row_key = ?', [t.table.name, t.key])
      } else {
        db.run('INSERT OR REPLACE INTO _aina_tombstones (tbl, row_key, rev) VALUES (?, ?, ?)', [
          t.table.name,
          t.key,
          rev,
        ])
      }
    }
    const indexed: IndexedRow[] = []
    for (const { table, key, before, after, written } of touched.values()) {
      if (!written || !table.searchOf) continue
      const words = after ? table.searchOf(after) : null
      const node = after ? table.nodeOf(after) : null
      if (before && after && table.searchOf(before) === words && table.nodeOf(before) === node) continue
      indexed.push({ table: table.name, key, node, text: words })
    }
    reindexRows(db, indexed)

    const record: ChangeRecord = {
      id: newId.change(),
      kind: 'content',
      rev,
      at: new Date().toISOString(),
      actor: meta.actor,
      actorKey: meta.actorKey,
      via: meta.via,
      action: meta.action,
      reason: meta.reason,
      reasonIsClaim: meta.reasonIsClaim,
      model: meta.model,
      taskId: meta.taskId,
      undoes: meta.undoes ?? [],
      // Only a trash records hidden_along and no kind's write trashes nodes, so the two never meet.
      detail: (handle.visibility.hideAgentHidden ? hiddenAlong(db, touched.values(), startView) : null) ?? detail,
      rows,
    }
    db.run('INSERT INTO _aina_outbox (change_id, rev, body) VALUES (?, ?, ?)', [record.id, rev, JSON.stringify(record)])
    const receipt: ChangeReceipt = {
      changeId: record.id,
      rev,
      dryRun: meta.dryRun,
      total: rows.length - [...touched.values()].filter((t) => t.written && t.settled).length,
      rows: receiptRows,
    }
    if (meta.dryRun) {
      dry = { value, receipt }
      throw dryRunRollback
    }
    committed = record
    failpoint('commit.before_commit')
    return { value, receipt }
  }

  let result: Committed<T>
  try {
    result = db.tx(() => finish(body(tx, raw)))
  } catch (e) {
    if (e === dryRunRollback && dry) {
      treeStands(db, startTree.stored, clock)
      return dry
    }
    throw e
  }
  if (result.receipt) {
    failpoint('commit.after_commit')
    drainOutbox(db, store.log, committed)
  }
  if (!treeMoved) treeStands(db, startTree.stored, result.receipt ? rev : clock)
  return result
}

/**
 * When a writer that cannot see agent-hidden nodes trashes a node, everything under it leaves people's
 * sight too, hidden nodes included. Refusing would tell the agent something is there, so the write
 * goes through and people's history says how many hidden nodes went along; undoing it brings them back.
 * Subtrees already in the trash before this write are not counted.
 */
function hiddenAlong(db: Db, touched: Iterable<Touched>, writerView: ViewHandle): ChangeDetail | null {
  const trashed: string[] = []
  for (const t of touched) {
    if (!t.written || t.table.name !== nodesTable.name || !t.before || t.before.deleted_at !== null) continue
    const { after } = t
    if (after && after.deleted_at !== null) trashed.push(String(after.id))
  }
  if (trashed.length === 0) return null
  const unseen = writerView.unreachable()
  const kids = byParent(
    db.all<{ id: string; parent_id: string | null; deleted_at: string | null }>(
      `SELECT id, parent_id, deleted_at FROM ${nodesTable.name}`,
    ),
  )
  let nodes = 0
  const walk = (id: string) => {
    for (const k of kids.get(id) ?? []) {
      if (k.deleted_at !== null) continue
      if (unseen.has(k.id)) nodes++
      walk(k.id)
    }
  }
  for (const id of trashed) walk(id)
  return nodes > 0 ? { change: 'hidden_along', nodes } : null
}
