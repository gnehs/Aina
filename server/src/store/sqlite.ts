// The only file that imports bun:sqlite. Everything else sees this narrow, synchronous interface.
// Staying synchronous is load-bearing: a write transaction is a plain function with no `await`,
// so on Bun's single thread no other request can interleave inside it. That is what makes
// "one writer per project" true without a lock.
import { Database } from 'bun:sqlite'

export type Param = string | number | null

export interface Db {
  readonly path: string
  run(sql: string, params?: readonly Param[]): { changes: number }
  all<R>(sql: string, params?: readonly Param[]): R[]
  get<R>(sql: string, params?: readonly Param[]): R | null
  /** Several statements at once. Migrations only. */
  exec(sql: string): void
  /** BEGIN IMMEDIATE … COMMIT. Throwing inside rolls back and rethrows. fn must be synchronous. */
  tx<T>(fn: () => T): T
  readonly inTransaction: boolean
  /** Consistent copy of the whole database as of the last commit. Not allowed inside a transaction. */
  vacuumInto(path: string): void
  /** Folds the WAL into the main file, so the file alone holds every committed page. */
  checkpoint(): void
  close(): void
}

export function openDb(path: string, mode: 'readwrite' | 'readonly' = 'readwrite'): Db {
  const db = mode === 'readonly' ? new Database(path, { readonly: true }) : new Database(path, { create: true })
  if (mode === 'readwrite') {
    db.run('PRAGMA journal_mode = WAL')
    // Every COMMIT reaches the disk before it returns. With NORMAL, a power cut could drop the last
    // commits of data.db and log.db independently, so a change and its record would disagree and the
    // clock could hand out a rev twice. fullfsync makes macOS flush the drive cache too (F_FULLFSYNC);
    // other systems ignore it.
    db.run('PRAGMA synchronous = FULL')
    db.run('PRAGMA fullfsync = ON')
  }
  db.run('PRAGMA busy_timeout = 5000')
  db.run('PRAGMA foreign_keys = ON')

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
      db.run('PRAGMA wal_checkpoint(TRUNCATE)')
    },
    close() {
      db.close()
    },
  }
  return self
}
