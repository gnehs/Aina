import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createAinaDb } from '../store/aina-db'
import { openDb } from '../store/sqlite'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { loadMigrations, migrate, srcRoot } from './migrate'

afterEach(cleanupTempDirs)

const t = '2026-12-01T00:00:00.000Z'

test('upgrading keeps logins, how they were opened, and the security record; a disabled account counts as disabled by an admin', () => {
  const db = openDb(join(tempDir(), 'aina.db'))
  migrate(
    db,
    loadMigrations(srcRoot, 'aina').filter((m) => m.version <= 7),
    () => 'unused',
  )
  db.run(
    `INSERT INTO users (id, name, notes_project_id, created_at, disabled_at)
     VALUES ('usr_ann', '小安', 'prj_na', ?, NULL), ('usr_off', '小關', 'prj_no', ?, ?)`,
    [t, t, t],
  )
  db.run(
    `INSERT INTO logins (id, user_id, hash, device, ip, created_at, last_used_at, expires_at, method, passkey_id)
     VALUES ('lgn_1', 'usr_ann', 'h1', 'Safari', NULL, ?, ?, ?, 'passkey', 'pk_1'),
            ('lgn_2', 'usr_ann', 'h2', 'Chrome', '10.0.0.1', ?, ?, ?, NULL, NULL)`,
    [t, t, t, t, t, t],
  )
  db.run(
    `INSERT INTO security_events (user_id, kind, by_kind, by_user, by_name, at, seen_at)
     VALUES ('usr_ann', 'reset_completed', 'admin', 'usr_root', '管理員', ?, NULL), ('usr_ann', 'password_set', 'self', NULL, NULL, ?, NULL)`,
    [t, t],
  )
  const before = [db.all('SELECT * FROM logins ORDER BY id'), db.all('SELECT * FROM security_events ORDER BY id')]
  migrate(db, loadMigrations(srcRoot, 'aina'), () => 'copy')
  expect([db.all('SELECT * FROM logins ORDER BY id'), db.all('SELECT * FROM security_events ORDER BY id')]).toEqual(
    before,
  )

  const aina = createAinaDb(db)
  const off = aina.users().find((u) => u.name === '小關')
  if (!off) throw new Error('小關 is missing')
  aina.disableUser(off.id, 'idp')
  expect(aina.user(off.id)).toMatchObject({ disabled: true, disabledBy: null })
  db.close()
})
