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
  db.run(
    "INSERT INTO projects (id, name, owner_id, flavor, lifecycle, created_at) VALUES ('prj_b', '帳本', 'usr_ann', 'normal', 'active', ?)",
    [t],
  )
  db.run(
    `INSERT INTO agents (id, owner_id, name, created_at) VALUES ('agt_ming', 'usr_ming', '小明的助理', ?), ('agt_ann', 'usr_ann', 'R', ?)`,
    [t, t],
  )
  db.run(
    `INSERT INTO grants (subject_kind, subject_id, project_id, role, granted_by, created_at)
     VALUES ('agent', 'agt_ming', 'prj_a', 'use', 'user:usr_ming', ?), ('agent', 'agt_ann', 'prj_b', 'use', 'user:usr_ann', ?)`,
    [t, t],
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

test('upgrading keeps agents members already brought in: those projects allow member agents, others do not', () => {
  const db = before0007()
  migrate(db, loadMigrations(srcRoot, 'aina'), () => 'copy')
  expect(db.all('SELECT id, member_agents FROM projects ORDER BY id')).toEqual([
    { id: 'prj_a', member_agents: 1 },
    { id: 'prj_b', member_agents: 0 },
  ])
  db.close()
})
