// The only file that imports bun:sqlite. Everything else sees this narrow, synchronous interface.
// Staying synchronous is load-bearing: a write transaction is a plain function with no `await`,
// so on Bun's single thread no other request can interleave inside it. That is what makes
// "one writer per project" true without a lock.
import { constants, Database } from 'bun:sqlite'

export type Param = string | number | null | Uint8Array

export interface Db {
  readonly path: string
  run(sql: string, params?: readonly Param[]): { changes: number }
  all<R>(sql: string, params?: readonly Param[]): R[]
  get<R>(sql: string, params?: readonly Param[]): R | null
  /** Several statements at once. Migrations and fixed schemas only. */
  exec(sql: string): void
  /** BEGIN IMMEDIATE … COMMIT. Throwing inside rolls back and rethrows. fn must be synchronous. */
  tx<T>(fn: () => T): T
  readonly inTransaction: boolean
  /** Consistent copy of the whole database as of the last commit. Not allowed inside a transaction. */
  vacuumInto(path: string): void
  /**
   * Folds the WAL into the main file, so the file alone holds every committed page. Throws when a
   * reader keeps it from finishing, since callers then read or rename the file itself.
   */
  checkpoint(): void
  /**
   * A live database folds its WAL into the main file first. Once the last connection to the file
   * closes, the -wal and -shm files are gone, so a copy of the folder after a clean stop is the .db
   * files alone.
   */
  close(): void
}

/**
 * readwrite: a live database in WAL mode.
 * scratch: a file only this connection touches (a restore point being prepared). Rollback journal,
 * so closing it leaves no -wal or -shm behind and the file alone is the database.
 * readonly: no writes, no journal.
 * `layout` applies only when the file is created: the page size and auto_vacuum cannot change later.
 */
export function openDb(
  path: string,
  mode: 'readwrite' | 'scratch' | 'readonly' = 'readwrite',
  layout?: { pageSize: number; incrementalVacuum: boolean },
): Db {
  const db = mode === 'readonly' ? new Database(path, { readonly: true }) : new Database(path, { create: true })
  if (layout && (db.query('SELECT count(*) AS n FROM sqlite_schema').get() as { n: number }).n === 0) {
    db.run(`PRAGMA page_size = ${layout.pageSize}`)
    db.run(`PRAGMA auto_vacuum = ${layout.incrementalVacuum ? 'INCREMENTAL' : 'NONE'}`)
  }
  if (mode !== 'readonly') {
    db.run(mode === 'scratch' ? 'PRAGMA journal_mode = DELETE' : 'PRAGMA journal_mode = WAL')
    // macOS's SQLite keeps an empty -wal and the -shm after the last close; delete them like elsewhere.
    if (mode === 'readwrite') db.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, 0)
    // Every COMMIT reaches the disk before it returns. With NORMAL, a power cut could drop the last
    // commits of data.db and log.db independently, so a change and its record would disagree and the
    // clock could hand out a rev twice. fullfsync makes macOS flush the drive cache too (F_FULLFSYNC);
    // other systems ignore it.
    db.run('PRAGMA synchronous = FULL')
    db.run('PRAGMA fullfsync = ON')
  }
  db.run('PRAGMA busy_timeout = 5000')
  db.run('PRAGMA foreign_keys = ON')

  let closed = false
  const self: Db = {
    path,
    run(sql, params = []) {
      const r = db.query(sql).run(...(params as Param[]))
      return { changes: r.changes }
    },
    all<R>(sql: string, params: readonly Param[] = []) {
      return db.query(sql).all(...(params as Param[])) as R[]
    },
    get<R>(sql: string, params: readonly Param[] = []) {
      return (db.query(sql).get(...(params as Param[])) as R | undefined) ?? null
    },
    exec(sql) {
      db.run(sql)
    },
    tx<T>(fn: () => T): T {
      db.run('BEGIN IMMEDIATE')
      let result: T
      try {
        result = fn()
        if (result instanceof Promise) throw new Error('Db.tx: the transaction body must be synchronous')
      } catch (e) {
        db.run('ROLLBACK')
        throw e
      }
      db.run('COMMIT')
      return result
    },
    get inTransaction() {
      return db.inTransaction
    },
    vacuumInto(target) {
      db.query('VACUUM INTO ?').run(target)
    },
    checkpoint() {
      const r = db.query('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number; log: number; checkpointed: number }
      if (r.busy !== 0 || r.log !== r.checkpointed) throw new Error(`${path}: checkpoint could not finish`)
    },
    close() {
      if (closed) return
      closed = true
      // Best effort: a reader in another process (a server command) may hold the WAL a moment longer,
      // and the last connection to close then folds it in.
      if (mode === 'readwrite') db.query('PRAGMA wal_checkpoint(TRUNCATE)').get()
      db.close()
    },
  }
  return self
}
