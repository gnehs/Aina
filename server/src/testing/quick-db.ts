import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { ensurePointSchema } from '../snapshots/points'
import { openPointsDb } from '../store/project-store'
import { openDb } from '../store/sqlite'

const withoutWaiting: typeof openDb = (...args) => {
  const db = openDb(...args)
  db.run('PRAGMA synchronous = OFF')
  return db
}

/** The live databases as a new server makes them, by file name. Each comes from the released migrations. */
function migratedFiles(): Map<string, Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'aina-migrated-'))
  try {
    for (const [file, kind] of [
      ['aina.db', 'aina'],
      ['data.db', 'project'],
      ['log.db', 'log'],
    ] as const) {
      const db = withoutWaiting(join(dir, file))
      migrate(db, loadMigrations(srcRoot, kind), () => '')
      db.close()
    }
    const points = openPointsDb(join(dir, 'points.db'), withoutWaiting)
    ensurePointSchema(points)
    points.close()
    return new Map(
      ['aina.db', 'data.db', 'log.db', 'points.db'].map((file) => [file, readFileSync(join(dir, file))] as const),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

let migrated: Map<string, Buffer> | null = null

/**
 * openDb for tests. A database that does not exist yet starts as a copy of a migrated one, and commits do
 * not wait for the disk: only a power cut could tell the difference, and no test can cut the power.
 * crash.test.ts and store/modes.test.ts open them as a real server does.
 */
export const quickDb: typeof openDb = (path, ...rest) => {
  if (!existsSync(path)) {
    migrated ??= migratedFiles()
    const start = migrated.get(basename(path))
    if (start) writeFileSync(path, start, { mode: 0o600 })
  }
  return withoutWaiting(path, ...rest)
}
