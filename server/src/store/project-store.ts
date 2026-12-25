import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ChangeRecord } from '../core/change'
import { fail } from '../core/errors'
import { asRev, type ChangeId, type ProjectId, type Rev } from '../core/ids'
import type { AinaDb } from './aina-db'
import { failpoint } from './failpoint'
import { removeWalFiles, replaceFile, sha256File } from './files'
import { appendRecord, drainOutbox } from './outbox'
import { type DataPaths, folderMode } from './paths'
import { type Db, openDb } from './sqlite'

/** Runs a database's migrations; injected so store/ does not depend on migrations/. */
export type Migrator = (db: Db, kind: 'project' | 'log', label: string) => void

/**
 * Every open file of one project. One connection to data.db and one to log.db per process: writes are
 * synchronous transactions on Bun's single thread, so this connection is the only writer.
 * Reachable only through gate/'s storeOf, by changes/, snapshots/ and fts/.
 */
export type ProjectStore = {
  readonly id: ProjectId
  readonly paths: ReturnType<DataPaths['project']>
  readonly db: Db
  readonly log: Db
  /** snapshots/points.db: the restore points' pages. Its schema and content belong to snapshots/. */
  readonly points: Db
  clock(): { clock: Rev; floor: Rev }
  drain(): number
  /**
   * Replaces data.db with a prepared, migrated file whose journal row is already 'prepared'.
   * Synchronous end to end, so no request runs in the middle.
   */
  swapDataFile(prepared: string, opId: string): void
}

type Journal = { op_id: string; expected_sha256: string; event: string }

/**
 * snapshots/points.db. 64 KiB pages hold a 4 KiB chunk without overflow pages; incremental auto_vacuum
 * returns swept space. The cache and its spill threshold are capped: with the defaults the first
 * restore point of a 1 GiB project held about 450 MiB of dirty pages in its one transaction.
 */
export function openPointsDb(path: string, open = openDb): Db {
  const points = open(path, 'readwrite', { pageSize: 65536, incrementalVacuum: true })
  points.run('PRAGMA cache_size = -8192')
  points.run('PRAGMA cache_spill = 128')
  return points
}

/** Runs once each time a project's files are opened, after the journal is reconciled. Injected by app.ts. */
export type OnOpen = (store: ProjectStore) => void

export function createProjectStores(deps: {
  paths: DataPaths
  aina: AinaDb
  migrate: Migrator
  onOpen?: OnOpen
  openDb: typeof openDb
}) {
  type Open = ProjectStore & { close(): void; drop(): void }
  const open = new Map<ProjectId, Open>()
  const opens = new Map<ProjectId, number>()

  function finishJournal(log: Db, j: Journal) {
    log.tx(() => {
      log.run("UPDATE restore_journal SET state = 'done' WHERE op_id = ?", [j.op_id])
      appendRecord(log, JSON.parse(j.event) as ChangeRecord)
    })
  }

  /** A swap interrupted by a crash either happened or not; the file hash tells which. */
  function reconcile(id: ProjectId, log: Db) {
    const p = deps.paths.project(id)
    for (const j of log.all<Journal>(
      "SELECT op_id, expected_sha256, event FROM restore_journal WHERE state = 'prepared'",
    )) {
      if (existsSync(p.dataDb) && sha256File(p.dataDb) === j.expected_sha256) {
        finishJournal(log, j)
      } else {
        log.run("UPDATE restore_journal SET state = 'aborted' WHERE op_id = ?", [j.op_id])
        rmSync(join(p.incoming, `${j.op_id}.db`), { force: true })
      }
    }
  }

  /** What was opened of a project whose files turn out not to open is closed again: it is asked for over and over. */
  function openStore(id: ProjectId): Open {
    const opened: Db[] = []
    try {
      return openFiles(id, (path, ...rest) => {
        const db = deps.openDb(path, ...rest)
        opened.push(db)
        return db
      })
    } catch (e) {
      for (const db of opened) {
        try {
          db.close()
        } catch {
          // The one that is broken cannot tidy up after itself; why it is broken is what is said.
        }
      }
      throw e
    }
  }

  function openFiles(id: ProjectId, openDb: typeof deps.openDb): Open {
    const p = deps.paths.project(id)
    for (const d of [p.dir, p.snapshots, p.blobs, p.incoming]) mkdirSync(d, { recursive: true, mode: folderMode })
    const log = openDb(p.logDb)
    deps.migrate(log, 'log', `${id}-log`)
    reconcile(id, log)
    // After reconciling, nothing in incoming/ is needed: a prepared file either became data.db or was aborted.
    for (const f of readdirSync(p.incoming)) rmSync(join(p.incoming, f), { force: true, recursive: true })
    let db = openDb(p.dataDb)
    deps.migrate(db, 'project', `${id}-data`)
    db.run('INSERT OR IGNORE INTO _aina_meta (id, project_id, clock, floor) VALUES (1, ?, 0, 0)', [id])
    const points = openPointsDb(join(p.snapshots, 'points.db'), openDb)

    // Whoever still holds this store after its project was deleted is told what a new call would be.
    let dropped = false
    const kept = <T>(value: T): T => (dropped ? fail.notFound() : value)
    const store = {
      id,
      get paths() {
        return kept(p)
      },
      get db() {
        return kept(db)
      },
      get log() {
        return kept(log)
      },
      get points() {
        return kept(points)
      },
      clock() {
        const r = store.db.get<{ clock: number; floor: number }>('SELECT clock, floor FROM _aina_meta WHERE id = 1')
        if (!r) throw new Error(`${p.dataDb}: _aina_meta is missing`)
        return { clock: asRev(r.clock), floor: asRev(r.floor) }
      },
      drain() {
        return drainOutbox(store.db, store.log)
      },
      swapDataFile(prepared: string, opId: string) {
        const j = log.get<Journal>(
          "SELECT op_id, expected_sha256, event FROM restore_journal WHERE op_id = ? AND state = 'prepared'",
          [opId],
        )
        if (!j) throw new Error(`swapDataFile: no prepared journal entry ${opId}`)
        drainOutbox(db, log)
        db.checkpoint()
        db.close()
        removeWalFiles(p.dataDb)
        // Someone may have let a backup of theirs read it.
        chmodSync(prepared, statSync(p.dataDb).mode & 0o777)
        failpoint('swap.before_rename')
        replaceFile(prepared, p.dataDb)
        failpoint('swap.after_rename')
        db = deps.openDb(p.dataDb)
        finishJournal(log, j)
      },
      close() {
        db.close()
        log.close()
        points.close()
      },
      drop() {
        dropped = true
        store.close()
      },
    }
    drainOutbox(db, log)
    deps.onOpen?.(store)
    opens.set(id, (opens.get(id) ?? 0) + 1)
    return store
  }

  const stores = {
    /** Opens the project's files on first use. Callers: gate only, after decide() allowed it. */
    get(id: ProjectId): ProjectStore {
      let s = open.get(id)
      if (!s) {
        s = openStore(id)
        open.set(id, s)
      }
      return s
    },
    /** How many times this process opened the project's files. Tests use it to prove isolation. */
    openCount(id: ProjectId): number {
      return opens.get(id) ?? 0
    },
    /**
     * Moves platform events from aina.db into each project's log.db, or into that of `only`. Safe to rerun.
     * A project whose files cannot be written keeps its events waiting, and the others get theirs; then this throws.
     */
    drainEvents(only?: ProjectId): void {
      const pending = deps.aina.pendingEvents().filter((e) => !only || e.projectId === only)
      const failures: unknown[] = []
      for (const [id, events] of Map.groupBy(pending, (e) => e.projectId)) {
        try {
          const { log } = stores.get(id)
          log.tx(() => {
            for (const e of events) appendRecord(log, JSON.parse(e.body) as ChangeRecord)
          })
          deps.aina.deleteEvents(events.map((e) => e.id))
        } catch (e) {
          failures.push(e)
        }
      }
      if (failures.length) throw failures[0]
    },
    /** Whether the project's log.db has this event already. */
    hasEvent(id: ProjectId, event: ChangeId): boolean {
      return !!stores.get(id).log.get('SELECT 1 AS x FROM changes WHERE id = ?', [event])
    },
    /** The project was deleted: its files are closed, for good. */
    forget(id: ProjectId): void {
      open.get(id)?.drop()
      open.delete(id)
    },
    closeAll(): void {
      for (const s of open.values()) s.close()
      open.clear()
    },
  }
  return stores
}

export type ProjectStores = ReturnType<typeof createProjectStores>
