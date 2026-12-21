import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { openDb } from '../store/sqlite'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { loadMigrations, migrate, srcRoot } from './migrate'

afterEach(cleanupTempDirs)

const t = '2026-12-01T00:00:00.000Z'

/** An aina.db as it was before sharing controls (through 0006), with one project, a member and their agent. */
function before0007() {
  const db = openDb(join(tempDir(), 'aina.db'))
  migrate(
    db,
    loadMigrations(srcRoot, 'aina').filter((m) => m.version <= 6),
    () => 'unused',
  )
  db.run(
    "INSERT INTO users (id, name, notes_project_id, created_at) VALUES ('usr_ann', '小安', 'prj_na', ?), ('usr_ming', '小明', 'prj_nm', ?)",
    [t, t],
  )
  db.run(
    "INSERT INTO projects (id, name, owner_id, flavor, lifecycle, created_at) VALUES ('prj_a', '旅行', 'usr_ann', 'normal', 'active', ?)",
    [t],
  )
  db.run(
    `INSERT INTO grants (subject_kind, subject_id, project_id, role, granted_by, created_at)
     VALUES ('user', 'usr_ming', 'prj_a', 'use', 'user:usr_ann', ?)`,
    [t],
  )
  return db
}

test('upgrading does not tell existing members they were just added', () => {
  const db = before0007()
  migrate(db, loadMigrations(srcRoot, 'aina'), () => 'copy')
  expect(db.all("SELECT subject_id, seen_at FROM grants WHERE subject_kind = 'user'")).toEqual([
    { subject_id: 'usr_ming', seen_at: t },
  ])
  db.close()
})
