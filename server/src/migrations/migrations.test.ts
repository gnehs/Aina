import { afterEach, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDb } from '../store/sqlite'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { lockPath, readLock, verifyLock } from './lock'
import { loadMigrations, migrate, preMigrationCopier, srcRoot } from './migrate'
import { renderSchemaDoc, schemaDocPath } from './schema-doc'

afterEach(cleanupTempDirs)

test('every migration in the repo is released and unchanged', () => {
  expect(verifyLock(srcRoot, readLock(lockPath(srcRoot)))).toEqual([])
})

test('editing a released migration is caught', () => {
  const root = tempDir()
  cpSync(join(srcRoot, 'migrations'), join(root, 'migrations'), { recursive: true })
  const lock = readLock(lockPath(srcRoot))
  const file = 'migrations/project/0001_init.sql'
  writeFileSync(join(root, file), `${readFileSync(join(root, file), 'utf8')}\nCREATE TABLE sneaky (x TEXT);\n`)
  expect(verifyLock(root, lock)).toContainEqual({ kind: 'changed', file })
})

test('deleting a released migration is caught', () => {
  const root = tempDir()
  mkdirSync(join(root, 'migrations', 'log'), { recursive: true })
  expect(verifyLock(root, { 'migrations/log/0001_init.sql': 'abc' })).toContainEqual({
    kind: 'missing',
    file: 'migrations/log/0001_init.sql',
  })
})

test('a database whose applied migration changed refuses to open', () => {
  const root = tempDir()
  const dir = join(root, 'migrations', 'log')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (x TEXT);')
  const db = openDb(join(root, 'log.db'))
  migrate(db, loadMigrations(root, 'log'), () => 'unused')
  writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (x TEXT, y TEXT);')
  expect(() => migrate(db, loadMigrations(root, 'log'), () => 'unused')).toThrow('was changed after release')
  db.close()
})

test('an upgrade copies the database to pre-migration first and keeps the newest three', () => {
  const root = tempDir()
  const dir = join(root, 'migrations', 'log')
  const pre = join(root, 'pre-migration')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (x TEXT);')
  const db = openDb(join(root, 'log.db'))
  let clock = Date.parse('2026-12-21T00:00:00Z')
  const copier = preMigrationCopier(pre, 'log', () => {
    clock += 60_000
    return new Date(clock)
  })

  expect(migrate(db, loadMigrations(root, 'log'), copier).backup).toBeNull()
  db.run("INSERT INTO a VALUES ('before upgrade')")

  writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (y TEXT);')
  const { backup } = migrate(db, loadMigrations(root, 'log'), copier)
  expect(backup).not.toBeNull()
  const copy = openDb(backup ?? '', 'readonly')
  expect(copy.all('SELECT x FROM a')).toEqual([{ x: 'before upgrade' }])
  expect(copy.get("SELECT name FROM sqlite_master WHERE name = 'b'")).toBeNull()
  copy.close()
  expect(db.get("SELECT name FROM sqlite_master WHERE name = 'b'")).toEqual({ name: 'b' })

  for (const n of [3, 4, 5]) {
    writeFileSync(join(dir, `000${n}_c${n}.sql`), `CREATE TABLE c${n} (z TEXT);`)
    migrate(db, loadMigrations(root, 'log'), copier)
  }
  expect(readdirSync(pre)).toHaveLength(3)
  db.close()
})

test('a failed copy stops the upgrade', () => {
  const root = tempDir()
  const dir = join(root, 'migrations', 'log')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (x TEXT);')
  const db = openDb(join(root, 'log.db'))
  migrate(db, loadMigrations(root, 'log'), () => 'unused')
  writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (y TEXT);')
  expect(() =>
    migrate(db, loadMigrations(root, 'log'), () => {
      throw new Error('disk full')
    }),
  ).toThrow('disk full')
  expect(db.get("SELECT name FROM sqlite_master WHERE name = 'b'")).toBeNull()
  db.close()
})

test('kinds contribute their own migration sets to data.db', () => {
  const root = tempDir()
  mkdirSync(join(root, 'migrations', 'project'), { recursive: true })
  mkdirSync(join(root, 'kinds', 'doc', 'migrations'), { recursive: true })
  writeFileSync(join(root, 'migrations', 'project', '0001_init.sql'), 'CREATE TABLE p (x TEXT);')
  writeFileSync(join(root, 'kinds', 'doc', 'migrations', '0001_blocks.sql'), 'CREATE TABLE d (x TEXT);')
  expect(loadMigrations(root, 'project').map((m) => `${m.set}#${m.version}`)).toEqual(['project#1', 'project.doc#1'])
})

test('schema.sql in docs is what the migrations produce', () => {
  expect(existsSync(schemaDocPath(srcRoot))).toBe(true)
  expect(readFileSync(schemaDocPath(srcRoot), 'utf8')).toBe(renderSchemaDoc(srcRoot))
})
