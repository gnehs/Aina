import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { sha256Text } from '../store/files'
import { folderMode } from '../store/paths'
import type { Db } from '../store/sqlite'

/**
 * Three kinds of database, each with append-only migration sets tracked in `_aina_migrations`:
 *   aina     migrations/aina/
 *   project  migrations/project/ plus one set per content kind, kinds/<kind>/migrations/ → "project.<kind>"
 *   log      migrations/log/
 * Kinds get their own sets so parallel work on two kinds never collides on a version number.
 * Files are named NNNN_name.sql; versions within a set are 1, 2, 3, … with no gaps.
 */
export type DbKind = 'aina' | 'project' | 'log'

export type Migration = {
  readonly set: string
  readonly version: number
  readonly name: string
  /** Path relative to server/src, the key in migrations.lock.json. */
  readonly file: string
  readonly sql: string
  readonly sha256: string
}

export const srcRoot = join(import.meta.dir, '..')
const fileName = /^(\d{4})_([a-z0-9_]+)\.sql$/

export function migrationDirs(root: string, kind: DbKind): { set: string; dir: string }[] {
  if (kind !== 'project') return [{ set: kind, dir: join(root, 'migrations', kind) }]
  const out = [{ set: 'project', dir: join(root, 'migrations', 'project') }]
  const kindsDir = join(root, 'kinds')
  if (existsSync(kindsDir)) {
    for (const k of readdirSync(kindsDir).sort()) {
      const dir = join(kindsDir, k, 'migrations')
      if (existsSync(dir)) out.push({ set: `project.${k}`, dir })
    }
  }
  return out
}

export function loadMigrations(root: string, kind: DbKind): Migration[] {
  const out: Migration[] = []
  for (const { set, dir } of migrationDirs(root, kind)) {
    if (!existsSync(dir)) continue
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
    files.forEach((f, i) => {
      const m = f.match(fileName)
      if (!m) throw new Error(`migration ${join(dir, f)}: name must look like 0001_name.sql`)
      const version = Number(m[1])
      if (version !== i + 1) throw new Error(`migration set ${set}: expected version ${i + 1}, found ${f}`)
      const sql = readFileSync(join(dir, f), 'utf8')
      out.push({ set, version, name: m[2] ?? '', file: relative(root, join(dir, f)), sql, sha256: sha256Text(sql) })
    })
  }
  return out
}

type Applied = { set_name: string; version: number; name: string; sha256: string }

export type MigrateResult = { readonly applied: readonly Migration[]; readonly backup: string | null }

/**
 * Brings `db` up to date. When anything is pending on a database that already has migrations, it is
 * first copied with VACUUM INTO by `backup`; if that throws, nothing is applied (decision 01 §4).
 * Refuses a database that has migrations this code does not know, or whose applied files changed.
 */
export function migrate(
  db: Db,
  migrations: readonly Migration[],
  backup: (db: Db, applied: readonly Applied[]) => string,
): MigrateResult {
  db.exec(`CREATE TABLE IF NOT EXISTS _aina_migrations (
    set_name TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL,
    sha256 TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (set_name, version))`)
  const { applied, pending } = migrationState(db, migrations)
  if (pending.length === 0) return { applied: [], backup: null }

  const copy = applied.length > 0 ? backup(db, applied) : null
  for (const m of pending) {
    db.tx(() => {
      db.exec(m.sql)
      db.run('INSERT INTO _aina_migrations (set_name, version, name, sha256, applied_at) VALUES (?, ?, ?, ?, ?)', [
        m.set,
        m.version,
        m.name,
        m.sha256,
        new Date().toISOString(),
      ])
    })
  }
  return { applied: pending, backup: copy }
}

/**
 * What is applied and what is pending, without changing anything. Throws on a database this build
 * does not understand, like migrate().
 */
export function migrationState(db: Db, migrations: readonly Migration[]) {
  const tracked = db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_aina_migrations'")
  const applied = tracked ? db.all<Applied>('SELECT set_name, version, name, sha256 FROM _aina_migrations') : []
  const known = new Map(migrations.map((m) => [`${m.set}#${m.version}`, m]))
  for (const a of applied) {
    const m = known.get(`${a.set_name}#${a.version}`)
    if (!m)
      throw new Error(`${db.path}: has migration ${a.set_name} ${a.version} (${a.name}) that this build does not know`)
    if (m.sha256 !== a.sha256) throw new Error(`${db.path}: applied migration ${m.file} was changed after release`)
  }
  const done = new Set(applied.map((a) => `${a.set_name}#${a.version}`))
  return { applied, pending: migrations.filter((m) => !done.has(`${m.set}#${m.version}`)) }
}

const keepCopies = 3

/**
 * The backup step used in production: data/pre-migration/<time>-<label>/<label>.db plus the list of
 * migrations it had. Keeps the newest 3 copies per label.
 */
export function preMigrationCopier(root: string, label: string, now: () => Date = () => new Date()) {
  return (db: Db, applied: readonly Applied[]): string => {
    mkdirSync(root, { recursive: true, mode: folderMode })
    const stamp = now()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z')
    const dir = join(root, `${stamp}-${label}`)
    mkdirSync(dir, { recursive: true, mode: folderMode })
    const file = join(dir, `${label}.db`)
    db.vacuumInto(file)
    writeFileSync(join(dir, 'migrations.json'), `${JSON.stringify(applied, null, 2)}\n`)
    const mine = readdirSync(root)
      .filter((d) => d.endsWith(`-${label}`))
      .sort()
    for (const old of mine.slice(0, Math.max(0, mine.length - keepCopies))) {
      rmSync(join(root, old), { recursive: true, force: true })
    }
    return file
  }
}
