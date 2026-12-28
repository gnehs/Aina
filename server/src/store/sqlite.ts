// The only file that imports bun:sqlite. Everything else sees this narrow, synchronous interface.
// Staying synchronous is load-bearing: a write transaction is a plain function with no `await`,
// so on Bun's single thread no other request can interleave inside it. That is what makes
// "one writer per project" true without a lock.
import { constants, Database } from 'bun:sqlite'
import { closeSync, existsSync, openSync } from 'node:fs'

/**
 * How many statements each connection keeps compiled. One write of a cell has some 20 for data.db, which is
 * all Bun keeps by itself, and one more would have every one of them compiled again each time.
 */
Database.MAX_QUERY_CACHE_SIZE = 100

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
 * A database holds everything of a project or of the whole server, so only its owner reads it, whatever
 * UMASK says. SQLite would make it 0644, and gives -wal and -shm what the file itself has. One that is
 * already there stays as it is.
 */
function makeOwn(path: string): void {
  if (!existsSync(path)) closeSync(openSync(path, 'a', 0o600))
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
  if (mode !== 'readonly') makeOwn(path)
  const db = mode === 'readonly' ? new Database(path, { readonly: true }) : new Database(path, { create: true })
  try {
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
  } catch (e) {
    db.close()
    throw e
  }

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
      // It takes no file that is already there, not even an empty one. Nothing else runs in between.
      const before = process.umask(0o077)
      try {
        db.query('VACUUM INTO ?').run(target)
      } finally {
        process.umask(before)
      }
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
      try {
        if (mode === 'readwrite') db.query('PRAGMA wal_checkpoint(TRUNCATE)').get()
      } finally {
        db.close()
      }
    },
  }
  return self
}

/** A database of its own in memory, for queries somebody else wrote (sql/child.ts). It has no file. */
export interface MemoryDb {
  exec(sql: string): void
  insert(sql: string, rows: readonly (readonly Param[])[]): void
  /** From here on every write is refused. */
  readOnly(): void
  /** Every row as an array, since two columns may have one name. Only the first statement runs. */
  select(sql: string): { columns: string[]; rows: Param[][] }
  close(): void
}

export function openMemory(): MemoryDb {
  const db = new Database(':memory:')
  db.run('PRAGMA temp_store = MEMORY')
  db.run('PRAGMA trusted_schema = OFF')
  return {
    exec: (sql) => void db.run(sql),
    insert(sql, rows) {
      const one = db.prepare(sql)
      db.transaction(() => {
        for (const row of rows) one.run(...(row as Param[]))
      })()
      one.finalize()
    },
    readOnly: () => void db.run('PRAGMA query_only = ON'),
    select(sql) {
      const query = db.prepare(sql)
      try {
        const rows = query.values() as Param[][]
        return { columns: query.columnNames, rows }
      } finally {
        query.finalize()
      }
    },
    close: () => db.close(),
  }
}
