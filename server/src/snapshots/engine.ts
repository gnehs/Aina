import { join } from 'node:path'
import type { WriteMeta } from '../changes/committer'
import type { ActorSnapshot } from '../core/actor'
import type { ChangeRecord } from '../core/change'
import { Abort, fail } from '../core/errors'
import { asRev, type NodeId, newId, type RestorePointId } from '../core/ids'
import { text } from '../core/text'
import { type Handle, storeOf } from '../gate/gate'
import { createView, type ReadView } from '../gate/view'
import { failpoint } from '../store/failpoint'
import { removeDbFiles, sha256File } from '../store/files'
import { learned, liveBuildsIn, pointsToLearn } from '../store/point-builds'
import type { ProjectStore } from '../store/project-store'
import { type Db, openDb } from '../store/sqlite'
import {
  type Extracted,
  ensurePointSchema,
  extract,
  extractSlowly,
  hasPoint,
  ingest,
  storedPointIds,
  sweep,
} from './points'

export type RestorePointKind = 'manual' | 'auto'
export type RestorePointCause =
  | 'manual'
  | 'hourly'
  | 'before_rewind'
  | 'before_retire'
  | 'before_migration'
  | 'before_schema_change'
  | 'before_publish'

/** The version of an app that was about to go live. */
export type AppVersion = { readonly nodeId: NodeId; readonly number: number }

export type RestorePoint = {
  readonly id: RestorePointId
  readonly at: string
  readonly clock: number
  readonly kind: RestorePointKind
  readonly cause: RestorePointCause
  readonly name: string | null
  readonly by: ActorSnapshot
  /**
   * For `before_publish`, what it was made for. It has no `name` of its own: whoever reads it gets one in
   * their language, and only if they see the app (actions/services.ts).
   */
  readonly app?: AppVersion
}

/**
 * A point that is there before one write. `drop`, for when the write came to nothing, takes away the one made for
 * it: never one that was there already, and not when the write is in after all.
 */
export type PointBefore = { readonly id: RestorePointId; readonly drop: () => void }

type PointRow = Omit<RestorePoint, 'by'> & { by: string; sha256: string }

/**
 * The project's git repo follows data.db (apps/code.ts). `before` runs on the prepared copy, inside its
 * transaction, and may write what main will point at; `after` runs once the copy is the project.
 */
export type CodeInStep = {
  before(store: ProjectStore, prepared: Db, rev: number): void
  after(store: ProjectStore): void
}

/** Brings an extracted data.db up to the current schema. Injected by app.ts so this module never picks migrations. */
export type UpgradeCopy = (db: Db) => void

const toPoint = (r: PointRow): RestorePoint => ({
  id: r.id,
  at: r.at,
  clock: r.clock,
  kind: r.kind,
  cause: r.cause,
  ...(r.cause === 'before_publish' && r.name !== null
    ? { name: null, app: JSON.parse(r.name) as AppVersion }
    : { name: r.name }),
  by: JSON.parse(r.by) as ActorSnapshot,
})

const liveRows = (store: ProjectStore) =>
  store.log.all<PointRow>('SELECT * FROM restore_points WHERE deleted_at IS NULL ORDER BY at DESC, id DESC')

/**
 * Brings points.db in line with the list in log.db when a project's files open:
 *   - a point log.db lists but points.db lacks is unreachable and leaves the list
 *   - points.db entries log.db does not list (a crash between the two writes) are swept
 * Every step is safe to repeat, so a crash in the middle is finished by the next open. Returns how many
 * points left the list.
 */
export function recoverPoints(store: ProjectStore, now: () => Date = () => new Date()): number {
  ensurePointSchema(store.points)
  const stored = new Set(storedPointIds(store.points))
  const lost = liveRows(store).filter((row) => !stored.has(row.id))
  for (const row of lost) {
    store.log.run('UPDATE restore_points SET deleted_at = ? WHERE id = ?', [now().toISOString(), row.id])
  }
  const live = new Set<string>(liveRows(store).map((r) => r.id))
  if (storedPointIds(store.points).some((id) => !live.has(id))) sweep(store.points, live)
  store.points.checkpoint()
  return lost.length
}

/**
 * Restore points of one project. The pages live in snapshots/points.db (points.ts); the list and each
 * image's hash live in log.db, so neither rewinds with the content. points.db is written first: a
 * crash in between leaves an unlisted point that the next sweep removes, never a listed point without
 * its pages. Swapping a point in goes through a journal in log.db that startup reconciles by file hash
 * (store/project-store.ts).
 */
export function createSnapshots(deps: {
  upgrade: UpgradeCopy
  now?: () => Date
  code?: CodeInStep
  /** Points are gone, and with them the reason to keep what only they had (docs/decisions/73). */
  pointsGone?: (store: ProjectStore) => void
}) {
  const now = deps.now ?? (() => new Date())

  function createIn(
    store: ProjectStore,
    input: { kind: RestorePointKind; cause: RestorePointCause; name?: string | null; by: ActorSnapshot },
  ): RestorePoint {
    store.drain()
    // Nothing else writes data.db while this synchronous function runs, so after the checkpoint the
    // file itself is a consistent image of the last commit, readable page by page.
    store.db.checkpoint()
    const pageSize = store.db.get<{ page_size: number }>('PRAGMA page_size')?.page_size ?? 4096
    const pageCount = store.db.get<{ page_count: number }>('PRAGMA page_count')?.page_count ?? 0
    const id = newId.restorePoint()
    const sha = ingest(store.points, id, store.paths.dataDb, pageSize, pageCount)
    failpoint('snapshot.after_points_commit')
    const point: RestorePoint = {
      id,
      at: now().toISOString(),
      clock: store.clock().clock,
      kind: input.kind,
      cause: input.cause,
      name: input.name ?? null,
      by: input.by,
    }
    try {
      store.log.run(
        `INSERT INTO restore_points (id, at, clock, kind, cause, name, by, sha256, live_builds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        // In the very row that lists the point, so there is none of which this could be missing.
        [
          ...[id, point.at, point.clock, point.kind, point.cause, point.name, JSON.stringify(point.by), sha],
          JSON.stringify(liveBuildsIn(store.db)),
        ],
      )
    } catch (error) {
      // Pages that no list names are of no use, and take room where there may be none left.
      try {
        collectIn(store)
      } catch {
        // The next point that goes, or the next open, takes them along. Why there is no point is what is said.
      }
      throw error
    }
    store.points.checkpoint()
    return point
  }

  function createBefore(store: ProjectStore, input: Parameters<typeof createIn>[1]): PointBefore {
    const made = createIn(store, input)
    return {
      id: made.id,
      drop() {
        // A write can be in data.db and still throw, when log.db cannot take its record yet. It is moved over
        // later, and what it changed is there now: the point is the only way back.
        if (store.clock().clock !== made.clock) return
        try {
          removeIn(store, [made.id])
        } catch (error) {
          // Kept, it is one point too many. Why the write came to nothing is what is said.
          console.error(`restore points: ${made.id} of ${store.id} was made for nothing and is still there`, error)
        }
      },
    }
  }

  const listIn = (store: ProjectStore): RestorePoint[] => liveRows(store).map(toPoint)

  function find(store: ProjectStore, id: string): PointRow {
    return (
      store.log.get<PointRow>('SELECT * FROM restore_points WHERE id = ? AND deleted_at IS NULL', [id]) ??
      fail.notFound()
    )
  }

  /** Where a point goes when it is taken out. */
  function emptySpot(store: ProjectStore, name: string): string {
    const target = join(store.paths.incoming, `${name}.db`)
    removeDbFiles(target)
    return target
  }

  /**
   * Migrates an extracted point, for reading or for swapping in. Refuses a point whose pages no longer
   * hash to what was recorded, so a damaged point is never read or swapped in.
   */
  function upgraded(target: string, got: Extracted): string {
    if (got === 'missing') fail.notFound()
    if (got === 'damaged') fail.notAllowed(text.rules.restorePointDamaged)
    try {
      const db = openDb(target, 'scratch')
      try {
        deps.upgrade(db)
      } finally {
        db.close()
      }
    } catch (e) {
      removeDbFiles(target)
      throw e
    }
    return target
  }

  function collectIn(store: ProjectStore) {
    return sweep(store.points, new Set<string>(liveRows(store).map((r) => r.id)))
  }

  function removeIn(store: ProjectStore, ids: readonly string[]): void {
    for (const id of ids) {
      find(store, id)
      store.log.run('UPDATE restore_points SET deleted_at = ? WHERE id = ?', [now().toISOString(), id])
    }
    if (ids.length === 0) return
    collectIn(store)
    deps.pointsGone?.(store)
  }

  /**
   * Finds out which versions of apps the points from before `live_builds` have live, one after the other. A point
   * that is damaged or has lost its pages can never be gone back to (`upgraded`), so it needs none. One that
   * could not be read this time stays unknown for the next. Comes back with what went wrong.
   */
  async function learnBuilds(store: ProjectStore): Promise<unknown[]> {
    const failed: unknown[] = []
    for (const id of pointsToLearn(store)) {
      const row = store.log.get<PointRow>('SELECT * FROM restore_points WHERE id = ? AND deleted_at IS NULL', [id])
      if (!row) continue
      const target = emptySpot(store, `builds-${newId.change()}`)
      try {
        const got = await extractSlowly(store.points, id, target, row.sha256)
        learned(store, id, got === 'ok' ? buildsAt(target) : [])
      } catch (error) {
        failed.push(error)
      } finally {
        removeDbFiles(target)
      }
    }
    return failed
  }
  /** As the point has them: nothing is migrated, as this is only a look. */
  function buildsAt(target: string): string[] {
    const db = openDb(target, 'readonly')
    try {
      return liveBuildsIn(db)
    } finally {
      db.close()
    }
  }

  /**
   * The point a version of an app goes live after (docs/decisions/71): the newest one if nothing was written
   * since, or a new one. null when none can be made, which the server's log says why.
   *
   * The same clock is the same content. Whatever changes data.db goes through the committer, which moves the
   * clock, a push that moves main included; a rewind sets a clock above every one there was. What is written
   * without moving it is computed from the content again: formula results, the search index, a migration.
   *
   * One that is used again may be damaged, which is found out only when it is taken out: reading all of it here
   * would cost what making one does. Going back is then refused, and nothing is changed.
   */
  function beforePublish(h: Handle, by: ActorSnapshot, app: AppVersion): PointBefore | null {
    const store = storeOf(h)
    try {
      store.drain()
      const [newest] = listIn(store)
      // Asked of points.db as well: a list in log.db is no use without the pages.
      if (newest && newest.clock === store.clock().clock && hasPoint(store.points, newest.id)) {
        return { id: newest.id, drop: () => {} }
      }
      return createBefore(store, { kind: 'auto', cause: 'before_publish', name: JSON.stringify(app), by })
    } catch (error) {
      if (error instanceof Abort) throw error
      console.error(`restore points: none could be made of ${store.id} before an app goes live`, error)
      return null
    }
  }

  /**
   * Reads the project as it was at a point, filtered like any other read. A node this handle may not
   * reach now stays hidden in the past too. `read` is synchronous and gets the point's own facts along.
   * Taking a point out lets other requests in, so `current` gives the handle to read with afterwards.
   */
  async function readAt<T>(
    h: Handle,
    id: string,
    current: () => Handle,
    read: (view: ReadView, point: RestorePoint) => T,
  ): Promise<T> {
    const store = storeOf(h)
    const row = find(store, id)
    const target = emptySpot(store, `read-${newId.change()}`)
    const got = await extractSlowly(store.points, row.id, target, row.sha256)
    try {
      const now = current()
      // Deleted meanwhile, and its pages with it: that is not damage.
      const point = toPoint(find(storeOf(now), id))
      const db = openDb(upgraded(target, got), 'readonly')
      try {
        const hiddenNow = createView(storeOf(now).db, now.visibility).unreachable()
        return read(createView(db, now.visibility, { alsoHidden: hiddenNow }).view, point)
      } finally {
        db.close()
      }
    } finally {
      removeDbFiles(target)
    }
  }

  /**
   * Replaces the content with a point. The point is extracted and checked first, so a damaged point is
   * refused before anything changes. Then a point of the current content is made, so the rewind can
   * itself be rewound. Every row's effective version becomes the new floor, so anything read before the
   * rewind is rejected afterwards. The rewind event and the journal live in log.db.
   */
  function rewind(h: Handle<'manage', 'owner'>, meta: WriteMeta, id: RestorePointId) {
    const store = storeOf(h)
    const target = find(store, id)
    const opId = newId.change()
    const spot = emptySpot(store, opId)
    const prepared = upgraded(spot, extract(store.points, target.id, spot, target.sha256))
    let event: ChangeRecord
    let before: RestorePoint
    let newClock: ReturnType<typeof asRev>
    try {
      before = createIn(store, { kind: 'auto', cause: 'before_rewind', by: meta.actor })
      const logMax = store.log.get<{ m: number | null }>('SELECT max(rev) AS m FROM changes')?.m ?? 0
      newClock = asRev(Math.max(logMax, store.clock().clock) + 1)
      const db = openDb(prepared, 'scratch')
      try {
        db.tx(() => {
          db.run('UPDATE _aina_meta SET clock = ?, floor = ? WHERE id = 1', [newClock, newClock])
          db.run('DELETE FROM _aina_outbox')
          // The new floor is above every version anyone read before the rewind, deletion versions included.
          db.run('DELETE FROM _aina_tombstones')
          deps.code?.before(store, db, newClock)
        })
      } finally {
        db.close()
      }
      event = {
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
        detail: { change: 'rewound', to: id, toClock: target.clock, before: before.id },
        rows: [],
      }
    } catch (e) {
      removeDbFiles(prepared)
      throw e
    }
    store.log.run(
      `INSERT INTO restore_journal (op_id, target_point, before_point, expected_sha256, new_clock, event, state, at)
       VALUES (?, ?, ?, ?, ?, ?, 'prepared', ?)`,
      [opId, id, before.id, sha256File(prepared), newClock, JSON.stringify(event), event.at],
    )
    store.swapDataFile(prepared, opId)
    deps.code?.after(store)
    return { to: id, before: before.id, basis: newClock }
  }

  return {
    create: (
      h: Handle,
      input: { kind: RestorePointKind; cause: RestorePointCause; name?: string | null; by: ActorSnapshot },
    ) => createIn(storeOf(h), input),
    /** One for a write that is about to throw content away. */
    before: (h: Handle, by: ActorSnapshot) =>
      createBefore(storeOf(h), { kind: 'auto', cause: 'before_schema_change', by }),
    list: (h: Handle) => listIn(storeOf(h)),
    beforePublish,
    readAt,
    rewind,
    /** Deletes a point and reclaims the pages no other point uses. */
    remove: (h: Handle, id: string) => removeIn(storeOf(h), [id]),
    /** Store-level access for the platform's own schedule (schedule.ts), which acts without a session. */
    platform: { create: createIn, list: listIn, remove: removeIn, collect: collectIn, learnBuilds },
  }
}

export type Snapshots = ReturnType<typeof createSnapshots>
