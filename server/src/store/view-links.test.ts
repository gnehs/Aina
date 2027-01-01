import { afterEach, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { ProjectId, UserId, ViewLinkId } from '../core/ids'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { openDb } from './sqlite'
import { createVault } from './vault'
import { createViewLinkTable } from './view-links'

afterEach(cleanupTempDirs)

/** A fresh aina.db at the latest schema. Foreign keys off: this tests the view-link store, not its parents. */
function fresh() {
  const db = openDb(join(tempDir('aina-view-links'), 'aina.db'))
  migrate(db, loadMigrations(srcRoot, 'aina'), () => db.path)
  db.run('PRAGMA foreign_keys = OFF')
  return db
}

const place = (id: ViewLinkId) => `view-link:${id}`
const made = { madeBy: 'usr_a' as UserId, at: '2027-01-01T00:00:00Z', project: 'prj_a' as ProjectId }

test('a link is stored by the hash of its secret and a sealed copy, never in the clear', () => {
  const db = fresh()
  const links = createViewLinkTable(db)
  const vault = createVault(randomBytes(32))
  const [id, secret] = ['vln_1' as ViewLinkId, randomBytes(32).toString('base64url')]
  links.add({ id, node: null, library: false, secret, sealed: vault.seal(place(id), secret), ...made })

  const row = db.get<Record<string, unknown>>('SELECT * FROM view_links WHERE id = ?', [id])
  // The clear secret is in no column.
  expect(Object.values(row ?? {})).not.toContain(secret)
  expect(row?.legacy_secret).toBeNull()
  // It is the hash that is stored, and a sealed copy that only the master key opens.
  expect(row?.secret_hash).toBe(createHash('sha256').update(secret).digest('hex'))
  expect(vault.open(place(id), String(row?.secret_sealed))).toBe(secret)
  expect(createVault(randomBytes(32)).open(place(id), String(row?.secret_sealed))).toBeNull()
})

test('a link is found by its secret, and not by the wrong one', () => {
  const db = fresh()
  const links = createViewLinkTable(db)
  const vault = createVault(randomBytes(32))
  const [id, secret] = ['vln_2' as ViewLinkId, randomBytes(32).toString('base64url')]
  links.add({ id, node: null, library: false, secret, sealed: vault.seal(place(id), secret), ...made })

  expect(links.bySecret(secret)?.id).toBe(id)
  expect(links.bySecret(`${secret}x`)).toBeNull()
  expect(vault.open(place(id), String(links.bySecret(secret)?.sealed))).toBe(secret)
})

test('a secret left in the clear by an upgrade is sealed, then the clear copy is gone', () => {
  const db = fresh()
  const links = createViewLinkTable(db)
  const vault = createVault(randomBytes(32))
  const [id, secret] = ['vln_3' as ViewLinkId, randomBytes(32).toString('base64url')]
  // As migration 0022 leaves it: the old plaintext in legacy_secret, nothing else.
  db.run(
    'INSERT INTO view_links (id, project_id, node_id, library, legacy_secret, made_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, made.project, null, 0, secret, made.madeBy, made.at],
  )
  expect(links.bySecret(secret)).toBeNull() // no hash yet, so it is not found

  const pending = links.legacy()
  expect(pending).toEqual([{ id, secret }])
  for (const l of pending) links.seal(l.id, l.secret, vault.seal(place(l.id), l.secret))

  expect(links.legacy()).toEqual([]) // nothing left in the clear
  const row = db.get<Record<string, unknown>>('SELECT * FROM view_links WHERE id = ?', [id])
  expect(row?.legacy_secret).toBeNull()
  expect(Object.values(row ?? {})).not.toContain(secret)
  // The link still opens with the same secret, and its sealed copy still gives the secret back.
  expect(links.bySecret(secret)?.id).toBe(id)
  expect(vault.open(place(id), String(row?.secret_sealed))).toBe(secret)
})
