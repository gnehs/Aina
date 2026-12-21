import { copyFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { WriteMeta } from '../changes/committer'
import type { ActorSnapshot } from '../core/actor'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import { asRev, newId, type RestorePointId } from '../core/ids'
import { type Handle, storeOf } from '../gate/gate'
import { createView, type ReadView } from '../gate/view'
import { removeDbFiles, sha256File } from '../store/files'
import { type Db, openDb } from '../store/sqlite'

export type RestorePointKind = 'manual' | 'auto'
export type RestorePointCause = 'manual' | 'hourly' | 'before_rewind' | 'before_retire' | 'before_migration'

export type RestorePoint = {
  readonly id: RestorePointId
  readonly at: string
  readonly clock: number
  readonly kind: RestorePointKind
  readonly cause: RestorePointCause
  readonly name: string | null
  readonly by: ActorSnapshot
}

type PointRow = Omit<RestorePoint, 'by'> & { by: string; sha256: string }

/** Brings a copied data.db up to the current schema. Injected by app.ts so this module never picks migrations. */
export type UpgradeCopy = (db: Db) => void

const fileOf = (h: Handle, id: string) => join(storeOf(h).paths.snapshots, `${id}.db`)
const toPoint = (r: PointRow): RestorePoint => ({
  id: r.id,
  at: r.at,
  clock: r.clock,
  kind: r.kind,
  cause: r.cause,
  name: r.name,
  by: JSON.parse(r.by) as ActorSnapshot,
})

/**
 * Restore points of one project, as full copies (VACUUM INTO). The list lives in log.db, so it does
 * not rewind with the content. Swapping in a copy goes through a journal in log.db that startup
 * reconciles by file hash (store/project-store.ts).
 */
export function createSnapshots(deps: { upgrade: UpgradeCopy; now?: () => Date }) {
  const now = deps.now ?? (() => new Date())

  function create(
    h: Handle,
    input: { kind: RestorePointKind; cause: RestorePointCause; name?: string | null; by: ActorSnapshot },
  ): RestorePoint {
    const store = storeOf(h)
    store.drain()
    const id = newId.restorePoint()
    const file = fileOf(h, id)
    store.db.vacuumInto(file)
    const point: RestorePoint = {
      id,
      at: now().toISOString(),
      clock: store.clock().clock,
      kind: input.kind,
      cause: input.cause,
      name: input.name ?? null,
      by: input.by,
    }
    store.log.run(
      'INSERT INTO restore_points (id, at, clock, kind, cause, name, by, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, point.at, point.clock, point.kind, point.cause, point.name, JSON.stringify(point.by), sha256File(file)],
    )
    return point
  }

  function list(h: Handle): RestorePoint[] {
    return storeOf(h)
      .log.all<PointRow>('SELECT * FROM restore_points WHERE deleted_at IS NULL ORDER BY at DESC, id DESC')
      .map(toPoint)
  }

  function find(h: Handle, id: string): PointRow {
    const row = storeOf(h).log.get<PointRow>('SELECT * FROM restore_points WHERE id = ? AND deleted_at IS NULL', [id])
    if (!row || !existsSync(fileOf(h, id))) return fail.notFound()
    return row
  }

  /** A migrated scratch copy of a point, for reading or for swapping in. */
  function scratchCopy(h: Handle, id: string, name: string): string {
    find(h, id)
    const target = join(storeOf(h).paths.incoming, `${name}.db`)
    removeDbFiles(target)
    copyFileSync(fileOf(h, id), target)
    const db = openDb(target)
    try {
      deps.upgrade(db)
      db.checkpoint()
    } finally {
      db.close()
    }
    return target
  }

  /**
   * The project as it was at a point, read-only and filtered like any other read. A node this handle
   * may not reach now stays hidden in the past too. Call close() after.
   */
  function readAt(h: Handle, id: string): { view: ReadView; close(): void } {
    const hiddenNow = createView(storeOf(h).db, h.visibility).unreachable()
    const path = scratchCopy(h, id, `read-${newId.change()}`)
    const db = openDb(path, 'readonly')
    return {
      view: createView(db, h.visibility, hiddenNow).view,
      close() {
        db.close()
        removeDbFiles(path)
      },
    }
  }

  /**
   * Replaces the content with a point. First a point of the current content is made, so the rewind
   * can itself be rewound. Every row's effective version becomes the new floor, so anything read
   * before the rewind is rejected afterwards. The rewind event and the journal live in log.db.
   */
  function rewind(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: RestorePointId) {
    const store = storeOf(h)
    const target = find(h, id)
    const before = create(h, { kind: 'auto', cause: 'before_rewind', by: meta.actor })
    const logMax = store.log.get<{ m: number | null }>('SELECT max(rev) AS m FROM changes')?.m ?? 0
    const newClock = asRev(Math.max(logMax, store.clock().clock) + 1)

    const opId = newId.change()
    const prepared = scratchCopy(h, id, opId)
    const db = openDb(prepared)
    try {
      db.tx(() => {
        db.run('UPDATE _aina_meta SET clock = ?, floor = ? WHERE id = 1', [newClock, newClock])
        db.run('DELETE FROM _aina_outbox')
        // The new floor is above every version anyone read before the rewind, deletion versions included.
        db.run('DELETE FROM _aina_tombstones')
      })
      db.checkpoint()
    } finally {
      db.close()
    }
    const event: ChangeRecord = {
      id: opId,
      kind: 'event',
      rev: newClock,
      at: now().toISOString(),
      actor: meta.actor,
      actorKey: meta.actorKey,
      via: meta.via,
      action: meta.action,
      reason: meta.reason,
      reasonIsClaim: meta.reasonIsClaim,
      model: meta.model,
      taskId: meta.taskId,
      undoes: [],
      detail: { to: id, toClock: target.clock, before: before.id },
      rows: [],
    }
    store.log.run(
      `INSERT INTO restore_journal (op_id, target_point, before_point, expected_sha256, new_clock, event, state, at)
       VALUES (?, ?, ?, ?, ?, ?, 'prepared', ?)`,
      [opId, id, before.id, sha256File(prepared), newClock, JSON.stringify(event), event.at],
    )
    store.swapDataFile(prepared, opId)
    return { to: id, before: before.id, basis: newClock }
  }

  function remove(h: Handle, id: string): void {
    find(h, id)
    storeOf(h).log.run('UPDATE restore_points SET deleted_at = ? WHERE id = ?', [now().toISOString(), id])
    rmSync(fileOf(h, id), { force: true })
  }

  /** Applies a retention decision: deletes the auto points `retention` chose. Scheduling comes later. */
  function prune(h: Handle, drop: readonly string[]): void {
    for (const id of drop) remove(h, id)
  }

  return { create, list, readAt, rewind, remove, prune }
}

export type Snapshots = ReturnType<typeof createSnapshots>
