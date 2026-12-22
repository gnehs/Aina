import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { agentSessionFromToken, hashToken } from '../auth/session'
import type { ProjectId, UserId } from '../core/ids'
import { type Db, openDb } from '../store/sqlite'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { loadMigrations, migrate, srcRoot } from './migrate'

afterEach(cleanupTempDirs)

const t = '2026-12-01T00:00:00.000Z'
const id = (prefix: string, name: string) => `${prefix}_${name.toUpperCase().padEnd(26, '0')}`
const ann = id('usr', 'ann') as UserId
const ming = id('usr', 'ming') as UserId
const off = id('usr', 'gone') as UserId
const helper = id('agt', 'helper')
const stranger = id('agt', 'stranger')
const annsNotes = id('prj', 'n1') as ProjectId
const mingsNotes = id('prj', 'n2') as ProjectId
const trip = id('prj', 'trip') as ProjectId

/** The tables with rows of their own pointing at users or projects: a rebuild could lose or orphan them. */
const tablesPointingAt = (db: Db, parents: readonly string[]) =>
  db
    .all<{ child: string }>(
      `SELECT DISTINCT m.name AS child FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
       WHERE m.type = 'table' AND f."table" IN (${parents.map(() => '?').join(', ')}) ORDER BY 1`,
      parents,
    )
    .map((r) => r.child)

const tablesOf = (db: Db) =>
  db
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_aina_migrations'",
    )
    .map((r) => r.name)

/** Every row of every table, without the two columns that go away. */
const contents = (db: Db) =>
  Object.fromEntries(
    tablesOf(db).map((name) => [
      name,
      db
        .all<Record<string, unknown>>(`SELECT * FROM "${name}"`)
        .map(({ flavor: _f, notes_project_id: _n, ...row }) => JSON.stringify(Object.entries(row).sort()))
        .sort(),
    ]),
  )

const indexesOf = (db: Db) =>
  db.all("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name")

const through = (version: number) => loadMigrations(srcRoot, 'aina').filter((m) => m.version <= version)

/** An aina.db as it was with a notes area for every account (through 0013), and a row in everything that points at one. */
function beforeNotesWent(path: string): Db {
  const db = openDb(path)
  migrate(db, through(13), () => 'unused')
  const insert = (table: string, ...rows: Record<string, string | number | null>[]) => {
    for (const row of rows) {
      const cols = Object.keys(row)
      db.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(row))
    }
  }
  const at = { created_at: t }
  db.tx(() => {
    insert(
      'users',
      {
        ...at,
        id: ann,
        username: 'ann',
        name: '小安',
        is_admin: 1,
        timezone: 'Asia/Taipei',
        password_hash: '$argon2id$x',
        notes_project_id: annsNotes,
      },
      { ...at, id: ming, username: 'ming', name: '小明', notes_project_id: mingsNotes },
      {
        ...at,
        id: off,
        username: null,
        name: '離開的人',
        notes_project_id: id('prj', 'n3'),
        disabled_at: t,
        disabled_by: 'idp',
      },
    )
    insert(
      'agents',
      { ...at, id: helper, owner_id: ann, name: '助理', can_create_projects: 1 },
      { ...at, id: stranger, owner_id: ann, name: '沒授權的', revoked_at: null },
    )
    insert(
      'tokens',
      { ...at, id: 'tok_1', agent_id: helper, hash: hashToken('helper-token') },
      { ...at, id: 'tok_2', agent_id: stranger, hash: hashToken('stranger-token') },
      { ...at, id: 'tok_3', agent_id: helper, hash: 'h3', project_scope: 'listed', revoked_at: t },
    )
    insert('token_projects', { token_id: 'tok_3', project_id: annsNotes })
    const active = { ...at, flavor: 'normal', lifecycle: 'active' }
    const notes = { ...active, flavor: 'notes', name: '筆記' }
    insert(
      'projects',
      { ...notes, id: annsNotes, owner_id: ann, name: '我的筆記', icon: 'notebook' },
      { ...notes, id: mingsNotes, owner_id: ming },
      { ...notes, id: id('prj', 'n3'), owner_id: off },
      { ...active, id: trip, owner_id: ann, name: '旅行', member_agents: 1 },
      { ...active, id: id('prj', 'old'), owner_id: ming, name: '舊的', lifecycle: 'retired', retired_at: t },
      {
        ...active,
        id: id('prj', 'draft'),
        owner_id: ann,
        name: '草稿',
        lifecycle: 'draft',
        created_by_agent: helper,
        created_reason: '整理討論',
      },
    )
    const by = { ...at, granted_by: `user:${ann}` }
    insert(
      'grants',
      { ...by, subject_kind: 'agent', subject_id: helper, project_id: annsNotes, role: 'use', browser: 'paused' },
      { ...by, subject_kind: 'user', subject_id: ming, project_id: trip, role: 'develop', seen_at: t },
    )
    insert('agent_blocks', { ...at, agent_id: stranger, project_id: trip, blocked_by: `user:${ann}` })
    insert('logins', {
      ...at,
      id: 'lgn_1',
      user_id: ann,
      hash: 'l1',
      device: 'Safari',
      last_used_at: t,
      expires_at: t,
      method: 'password',
    })
    insert('app_hosts', { label: 'app1', project_id: trip, node_id: 'nod_1' })
    insert('app_sessions', {
      hash: 's1',
      stage: 'session',
      login_id: 'lgn_1',
      user_id: ann,
      label: 'app1',
      expires_at: t,
    })
    insert('browser_log', { user_id: ann, project_id: annsNotes, kind: 'open', at: t })
    insert('login_links', {
      ...at,
      id: 'lnk_1',
      purpose: 'reset',
      user_id: ming,
      hash: 'k1',
      expires_at: t,
      created_by: ann,
    })
    insert('invites', { ...at, id: 'inv_1', hash: 'i1', created_by: ann, expires_at: t, used_by: ming, used_at: t })
    insert('passkeys', {
      ...at,
      id: 'pk_1',
      user_id: ming,
      credential_id: 'c1',
      public_key: 'k',
      device_type: 'multiDevice',
      backed_up: 1,
      name: 'iPhone',
    })
    insert('known_devices', { ...at, hash: 'd1', user_id: ann, last_used_at: t })
    insert('security_events', { user_id: off, kind: 'disabled', by_kind: 'idp', by_name: 'Pocket ID', at: t })
    insert('sso_identities', { ...at, id: 'sso_1', issuer: 'https://id', subject: 'x', user_id: off, off_at: t })
    insert('scim_tokens', { ...at, hash: 'c1', issuer: 'https://id', created_by: ann })
    insert('open_addresses', { id: 'adr_1', host: 'nas', ports: '[]', browser: 1, terminal: 1, added_by: ann, at: t })
    insert('terminal_sites', { project_id: trip, site: 'github.com', added_by: ann, at: t })
    insert('terminal_addresses', { project_id: trip, address_id: 'adr_1', added_by: ann, at: t })
  })
  return db
}

test('upgrading drops the two columns and nothing else: every row, index and reference is still there', () => {
  const db = beforeNotesWent(join(tempDir(), 'aina.db'))
  const pointing = tablesPointingAt(db, ['users', 'projects'])
  const before = { contents: contents(db), indexes: indexesOf(db) }
  for (const table of pointing) expect(before.contents[table], `the fixture has no row in ${table}`).not.toEqual([])

  migrate(db, through(14), () => 'copy')

  expect(contents(db)).toEqual(before.contents)
  expect(indexesOf(db)).toEqual(before.indexes)
  expect(tablesPointingAt(db, ['users', 'projects'])).toEqual(pointing)
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  expect(db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' })
  expect(() => db.run('DELETE FROM users WHERE id = ?', [ann])).toThrow('FOREIGN KEY constraint failed')
  expect(() => db.run("UPDATE projects SET owner_id = 'usr_nobody'")).toThrow('FOREIGN KEY constraint failed')
  expect(() => db.run("UPDATE projects SET lifecycle = 'gone'")).toThrow('CHECK constraint failed')
  expect(() => db.run("UPDATE users SET username = 'ann' WHERE id = ?", [ming])).toThrow('UNIQUE constraint failed')
  db.close()
})

test('a notes area becomes a project like any other: still private, and its owner can share, retire and transfer it', async () => {
  const dir = tempDir('aina-notes')
  beforeNotesWent(join(dir, 'aina.db')).close()
  const w = createWorld(dir)
  const asAnn = w.humanSession(ann)
  const asMing = w.humanSession(ming)
  const tokenSession = (token: string) => {
    const s = agentSessionFromToken(w.aina.aina, token, { kind: 'mcp' })
    if (!s) throw new Error(`the token from before the upgrade does not work: ${token}`)
    return s
  }
  const get = { projectId: annsNotes }
  const notFound = { ok: false, error: { code: 'not_found' } }

  expect(await w.ok(asAnn, 'projects.get', get)).toMatchObject({
    project: { name: '我的筆記', icon: 'notebook', lifecycle: 'active', role: 'owner' },
  })
  expect(await w.ok(tokenSession('helper-token'), 'projects.get', get)).toMatchObject({ project: { role: 'use' } })
  expect(await w.invoke(asMing, 'projects.get', get)).toMatchObject(notFound)
  expect(await w.invoke(tokenSession('stranger-token'), 'projects.get', get)).toMatchObject(notFound)

  await w.ok(asAnn, 'members.add', { ...get, username: 'ming', role: 'view' })
  expect(await w.ok(asMing, 'projects.get', get)).toMatchObject({ project: { role: 'view' } })
  expect(await w.ok(asAnn, 'projects.retire', get)).toMatchObject({ lifecycle: 'retired' })
  expect(await w.ok(asAnn, 'projects.activate', get)).toMatchObject({ lifecycle: 'active' })
  await w.ok(asAnn, 'members.transfer', { ...get, userId: ming })
  expect(await w.ok(asMing, 'projects.get', get)).toMatchObject({ project: { owner: ming, role: 'owner' } })
  w.close()
})
