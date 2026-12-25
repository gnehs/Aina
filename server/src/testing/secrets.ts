/** Items of the password manager as the screen sends them, for tests that are about something else in them. */
import { join } from 'node:path'
import type { FieldInput } from '../actions/secret-contents'
import type { SecretInput } from '../actions/secrets'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { type Db, openDb } from '../store/sqlite'
import { tempDir } from './tmp'

type About = Partial<Omit<SecretInput, 'kind' | 'fields'>>

export const keyItem = ({ value, ...about }: About & { value: string }): SecretInput => ({
  ...{ kind: 'key', name: 'Example API', sites: [], agents: true, header: 'authorization', prefix: '' },
  ...about,
  fields: [{ name: '金鑰', kind: 'hidden', role: 'key', value }],
})
export const loginItem = ({
  username,
  password,
  ...about
}: About & { username: string; password: string }): SecretInput => ({
  ...{ kind: 'login', name: 'Example', sites: [], agents: true },
  ...about,
  fields: [
    { name: '帳號', kind: 'text', role: 'username', value: username },
    { name: '密碼', kind: 'hidden', role: 'password', value: password },
  ],
})
/** Every field of one that was listed, to be saved again as it is. */
export const asListed = (fields: readonly Omit<FieldInput, 'value'>[] | null) =>
  (fields ?? []).map(({ id, name, kind, role }) => ({ id, name, kind, role }))

/**
 * Puts the tables of items back as they were before they had fields, and empty. Opened next, aina.db runs 0013 again,
 * and only that one: what later migrations made is still there.
 */
export function beforeFields(db: Db): void {
  const old = openDb(join(tempDir(), 'aina.db'))
  const before = loadMigrations(srcRoot, 'aina').filter((m) => m.file < 'migrations/aina/0013')
  migrate(old, before, () => 'unused')
  const tables = "('secrets', 'secret_uses', 'app_logins')"
  const made = old.all<{ sql: string }>(
    `SELECT sql FROM sqlite_master WHERE tbl_name IN ${tables} AND sql IS NOT NULL ORDER BY type = 'index'`,
  )
  old.close()
  for (const table of ['secret_hosts', 'secret_uses', 'app_logins', 'secrets']) db.exec(`DROP TABLE ${table}`)
  for (const { sql } of made) db.exec(sql)
  db.exec("DELETE FROM _aina_migrations WHERE set_name = 'aina' AND version = 13")
}
