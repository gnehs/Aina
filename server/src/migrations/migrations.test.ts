import { afterEach, expect, test } from 'bun:test'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openAina } from '../app'
import { text } from '../core/text'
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
  expect(() => migrate(db, loadMigrations(root, 'log'), () => 'unused')).toThrow(
    text.cli.otherVersion(db.path, 'log 1 a'),
  )
  db.close()
})

test('a folder another version made stops the start with the reason, and nothing in it changes', () => {
  const [root, dir] = [tempDir(), tempDir()]
  const set = join(root, 'migrations', 'aina')
  mkdirSync(set, { recursive: true })
  writeFileSync(join(set, '0001_init.sql'), 'CREATE TABLE users (id TEXT PRIMARY KEY, notes_project_id TEXT);')
  writeFileSync(join(set, '0002_logins.sql'), 'ALTER TABLE users ADD COLUMN username TEXT;')
  const file = join(dir, 'aina.db')
  const db = openDb(file)
  migrate(db, loadMigrations(root, 'aina'), () => 'unused')
  db.run("INSERT INTO users VALUES ('usr_ann', 'prj_notes', 'ann')")
  // As it is after a stop halfway, with the last writes still in the -wal.
  const halfway = tempDir()
  for (const end of ['', '-wal']) copyFileSync(`${file}${end}`, join(halfway, `aina.db${end}`))
  db.close()

  for (const [folder, files] of [
    [dir, ['aina.db']],
    [halfway, ['aina.db', 'aina.db-wal']],
  ] as const) {
    const held = () => files.map((f) => readFileSync(join(folder, f)).toString('base64'))
    const before = held()
    expect(() => openAina(folder)).toThrow(text.cli.otherVersion(join(folder, 'aina.db'), 'aina 1 init'))
    expect(held()).toEqual(before)
    // The -shm is SQLite's own index of the -wal and holds nothing.
    expect(
      readdirSync(folder)
        .filter((f) => !f.endsWith('-shm'))
        .sort(),
    ).toEqual([...files])
  }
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

test('an Aina that let agents in one by one comes out with the default for all, and keeps people and pauses', () => {
  const db = openDb(join(tempDir(), 'aina.db'))
  const [init, ...rest] = loadMigrations(srcRoot, 'aina')
  migrate(db, init ? [init] : [], () => 'unused')
  db.exec(`
    INSERT INTO users (id, username, name, created_at) VALUES ('usr_a', 'ann', '小安', 'T'), ('usr_b', 'bo', '小博', 'T');
    INSERT INTO agents (id, owner_id, name, can_create_projects, created_at)
      VALUES ('agt_in', 'usr_a', '進得來', 0, 'T'), ('agt_out', 'usr_b', '移出的', 1, 'T'), ('agt_none', 'usr_a', '沒授權', 0, 'T');
    INSERT INTO projects (id, name, owner_id, lifecycle, created_at) VALUES ('prj_x', '旅行', 'usr_a', 'active', 'T');
    INSERT INTO grants (subject_kind, subject_id, project_id, role, granted_by, created_at, browser, terminal_paused)
      VALUES ('user', 'usr_b', 'prj_x', 'use', 'user:usr_a', 'T', NULL, 0),
             ('agent', 'agt_in', 'prj_x', 'view', 'user:usr_a', 'T', 'human', 1),
             ('agent', 'agt_none', 'prj_x', 'use', 'user:usr_a', 'T', 'on', 0);
    INSERT INTO agent_blocks (agent_id, project_id, blocked_by, created_at) VALUES ('agt_out', 'prj_x', 'user:usr_a', 'T');
  `)
  migrate(db, loadMigrations(srcRoot, 'aina'), () => 'unused')
  expect(rest.length).toBeGreaterThan(0)
  expect(db.all('SELECT * FROM agent_access')).toEqual([])
  expect(db.all('SELECT DISTINCT can_create_projects, can_browse FROM agents')).toEqual([
    { can_create_projects: 1, can_browse: 1 },
  ])
  expect(db.all('SELECT user_id, project_id, role, granted_by, seen_at FROM members')).toEqual([
    { user_id: 'usr_b', project_id: 'prj_x', role: 'use', granted_by: 'user:usr_a', seen_at: null },
  ])
  expect(db.all('SELECT * FROM agent_controls')).toEqual([
    { agent_id: 'agt_in', project_id: 'prj_x', browser: 'human', terminal_paused: 1 },
  ])
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  db.close()
})

test('restore points from before it was written down which versions of apps they need say that this is not known', () => {
  const db = openDb(join(tempDir(), 'log.db'))
  const all = loadMigrations(srcRoot, 'log')
  migrate(db, all.slice(0, 2), () => 'unused')
  db.run(
    `INSERT INTO restore_points (id, at, clock, kind, cause, name, by, sha256)
     VALUES ('rp_a', 'T', 1, 'manual', 'manual', '出發前', '{}', 'x')`,
  )
  migrate(db, all, () => 'unused')
  expect(db.all('SELECT id, name, live_builds FROM restore_points')).toEqual([
    { id: 'rp_a', name: '出發前', live_builds: null },
  ])
  db.close()
})

test('schema.sql in docs is what the migrations produce', () => {
  expect(existsSync(schemaDocPath(srcRoot))).toBe(true)
  expect(readFileSync(schemaDocPath(srcRoot), 'utf8')).toBe(renderSchemaDoc(srcRoot))
})

test('tokens already made for some projects come out of the upgrade no wider', () => {
  const db = openDb(join(tempDir(), 'aina.db'))
  const all = loadMigrations(srcRoot, 'aina')
  migrate(
    db,
    all.filter((m) => m.file < 'migrations/aina/0006'),
    () => 'unused',
  )
  db.exec(`
    INSERT INTO users (id, username, name, is_admin, created_at) VALUES ('usr_a', 'ann', '小安', 0, 'T');
    INSERT INTO agents (id, owner_id, name, created_at) VALUES ('agt_a', 'usr_a', 'Rakazo', 'T');
    INSERT INTO projects (id, name, owner_id, lifecycle, created_at) VALUES ('prj_x', '旅行', 'usr_a', 'active', 'T');
    INSERT INTO tokens (id, agent_id, hash, project_scope, created_at)
      VALUES ('tok_some', 'agt_a', 'h1', 'listed', 'T'), ('tok_none', 'agt_a', 'h2', 'listed', 'T');
    INSERT INTO token_projects (token_id, project_id) VALUES ('tok_some', 'prj_x');
  `)
  migrate(db, all, () => 'unused')
  expect(db.all('SELECT id, project_scope FROM tokens ORDER BY id')).toEqual([
    { id: 'tok_none', project_scope: 'listed' },
    { id: 'tok_some', project_scope: 'listed' },
  ])
  expect(db.all('SELECT * FROM token_projects')).toEqual([{ token_id: 'tok_some', project_id: 'prj_x' }])
  expect(db.all('SELECT id, project_scope FROM agents')).toEqual([{ id: 'agt_a', project_scope: 'all' }])
  expect(db.all('SELECT * FROM agent_projects')).toEqual([])
  db.close()
})

test('apps go live by themselves from the upgrade on, and reach what their owner of now had agreed to', () => {
  const db = openDb(join(tempDir(), 'aina.db'))
  const all = loadMigrations(srcRoot, 'aina')
  const before = all.filter((m) => m.file < 'migrations/aina/0009')
  migrate(db, before, () => 'unused')
  const began = new Date().toISOString()
  const connect = (url: string) => JSON.stringify([url, 'each', 'x-api-key', '', false])
  db.exec(`
    INSERT INTO users (id, username, name, is_admin, created_at) VALUES ('usr_a', 'ann', '小安', 0, 'T'), ('usr_b', 'bo', '小博', 0, 'T');
    INSERT INTO projects (id, name, owner_id, lifecycle, created_at) VALUES ('prj_x', '旅行', 'usr_a', 'active', 'T');
    INSERT INTO app_consents (node_id, project_id, kind, target, detail, agreed_by, at) VALUES
      ('nd_1', 'prj_x', 'site', 'tiles.example.com', '', 'usr_a', 'T'),
      ('nd_1', 'prj_x', 'site', 'old.example.com', '', 'usr_b', 'T'),
      ('nd_1', 'prj_x', 'connect', 'immich', '${connect('http://192.168.1.20:2283')}', 'usr_a', 'T'),
      ('nd_1', 'prj_x', 'connect', 'photos', '${connect('http://192.168.1.20:2283')}', 'usr_a', 'T');
    INSERT INTO app_keys (node_id, project_id, connection, holder, url, header, prefix, write, sealed, updated_by, updated_at) VALUES
      ('nd_1', 'prj_x', 'immich', 'usr_a', 'u', 'h', '', 0, 's', 'usr_a', 'T'),
      ('nd_1', 'prj_x', 'other', 'usr_a', 'u', 'h', '', 1, 's', 'usr_a', 'T');
  `)
  migrate(db, all, () => 'unused')
  const from = db.get<{ at: string }>('SELECT apps_live_from AS at FROM projects')?.at ?? ''
  // Compared as text with the time of a push, which JavaScript wrote.
  expect(new Date(from).toISOString()).toBe(from)
  expect(from >= began && from <= new Date().toISOString()).toBe(true)
  expect(db.all('SELECT node_id, address, open FROM app_reach ORDER BY address')).toEqual([
    { node_id: 'nd_1', address: 'http://192.168.1.20:2283', open: 1 },
    { node_id: 'nd_1', address: 'https://tiles.example.com', open: 1 },
  ])
  expect(db.all('SELECT connection, declared_write, write FROM app_keys ORDER BY connection')).toEqual([
    { connection: 'immich', declared_write: 0, write: 0 },
    { connection: 'other', declared_write: 1, write: 1 },
  ])
  db.close()
})

test('rebuilding the table of avatars keeps every picture', () => {
  const dir = tempDir()
  const db = openDb(join(dir, 'aina.db'))
  const all = loadMigrations(srcRoot, 'aina')
  migrate(db, all.slice(0, 3), () => 'unused')
  db.run("INSERT INTO users (id, username, name, is_admin, created_at) VALUES ('usr_a', 'ann', '小安', 0, 'then')")
  db.run("INSERT INTO agents (id, owner_id, name, created_at) VALUES ('agt_a', 'usr_a', 'Rakazo', 'then')")
  db.run("INSERT INTO avatars (user_id, hash, webp, at) VALUES ('usr_a', 'h1', x'01', 'then')")
  db.run("INSERT INTO avatars (agent_id, hash, webp, at) VALUES ('agt_a', 'h2', x'02', 'then')")
  migrate(db, all, () => 'unused')
  expect(
    db.all('SELECT user_id, agent_id, persona_id, hash, hex(webp) AS webp, at FROM avatars ORDER BY hash'),
  ).toEqual([
    { user_id: 'usr_a', agent_id: null, persona_id: null, hash: 'h1', webp: '01', at: 'then' },
    { user_id: null, agent_id: 'agt_a', persona_id: null, hash: 'h2', webp: '02', at: 'then' },
  ])
  db.close()
})

test('removing the waking of agents takes those triggers and their token, and leaves every call as it was', () => {
  const path = join(tempDir(), 'aina.db')
  const db = openDb(path)
  const all = loadMigrations(srcRoot, 'aina')
  const removal = all.findIndex((m) => m.name === 'remove_wake')
  migrate(db, all.slice(0, removal), () => 'unused')
  db.exec(`
    INSERT INTO users (id, username, name, created_at) VALUES ('usr_a', 'ann', '小安', 'T');
    INSERT INTO agents (id, owner_id, name, created_at) VALUES ('agt_a', 'usr_a', '小幫手', 'T');
    INSERT INTO projects (id, name, owner_id, lifecycle, created_at) VALUES ('prj_x', '旅行', 'usr_a', 'active', 'T');
    INSERT INTO agent_wakes (agent_id, url, sealed, updated_at)
      VALUES ('agt_a', 'https://agent.example.com/wake', 'SEALED-WAKE-TOKEN', 'T');
    INSERT INTO triggers (id, project_id, name, source, cron, timezone, action, wakes, hook_hash, hook_sealed, consent,
        paused, next_at, principal, saved_by, created_at, updated_at)
      VALUES
        ('trg_call', 'prj_x', '排程', 'cron', '0 9 * * *', 'Asia/Taipei', '{"kind":"call"}', NULL, NULL, NULL, NULL,
         NULL, '2026-12-25T01:00:00.000Z', 'usr_a', '{}', 'T', 'T'),
        ('trg_paused', 'prj_x', '暫停的', 'webhook', NULL, NULL, '{"kind":"call"}', NULL, 'h1', 's1', NULL,
         'person', NULL, 'usr_a', '{}', 'T', 'T'),
        ('trg_cron', 'prj_x', '叫醒排程', 'cron', '0 9 * * *', 'Asia/Taipei', '{"kind":"wake"}', 'agt_a', NULL, NULL,
         'granted', NULL, '2026-12-25T01:00:00.000Z', 'usr_a', '{}', 'T', 'T'),
        ('trg_hook', 'prj_x', '叫醒收信', 'webhook', NULL, NULL, '{"kind":"wake"}', 'agt_a', 'h2', 's2', NULL,
         NULL, NULL, 'usr_a', '{}', 'T', 'T');
    INSERT INTO runs (id, trigger_id, project_id, source, state, next_at, created_at, ended_at)
      VALUES ('run_1', 'trg_call', 'prj_x', 'cron', 'done', NULL, 'T', 'T'),
             ('run_2', 'trg_call', 'prj_x', 'manual', 'waiting', 'T', 'T', NULL),
             ('run_3', 'trg_paused', 'prj_x', 'webhook', 'failed', NULL, 'T', 'T'),
             ('run_4', 'trg_cron', 'prj_x', 'cron', 'done', NULL, 'T', 'T'),
             ('run_5', 'trg_hook', 'prj_x', 'webhook', 'waiting', 'T', 'T', NULL);
    INSERT INTO hook_events (trigger_id, event_id, at) VALUES ('trg_paused', 'e1', 'T'), ('trg_hook', 'e2', 'T');
  `)
  const calls = () => [
    db.all(`SELECT id, name, source, cron, timezone, action, hook_hash, hook_sealed, paused, next_at, principal
      FROM triggers WHERE action = '{"kind":"call"}' ORDER BY id`),
    db.all(`SELECT * FROM runs WHERE trigger_id IN ('trg_call', 'trg_paused') ORDER BY id`),
    db.all(`SELECT * FROM hook_events WHERE trigger_id = 'trg_paused'`),
  ]
  const before = calls()
  expect(before.map((rows) => rows.length)).toEqual([2, 3, 1])
  db.checkpoint()
  expect(readFileSync(path).includes('SEALED-WAKE-TOKEN')).toBe(true)

  migrate(db, all, () => 'unused')
  expect(calls()).toEqual(before)
  for (const [table, left] of [
    ['triggers', 2],
    ['runs', 3],
    ['hook_events', 1],
  ] as const) {
    expect([table, db.get(`SELECT count(*) AS n FROM ${table}`)]).toEqual([table, { n: left }])
  }
  expect(db.all("SELECT name FROM sqlite_schema WHERE name IN ('agent_wakes', 'triggers_waking')")).toEqual([])
  expect(db.all("SELECT name FROM pragma_table_info('triggers') WHERE name IN ('wakes', 'consent')")).toEqual([])
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  db.checkpoint()
  expect(readFileSync(path).includes('SEALED-WAKE-TOKEN')).toBe(false)
  db.close()
})

test('a server from before calendar subscriptions gains their tables and keeps what it had', () => {
  const root = tempDir()
  const set = join(root, 'migrations', 'aina')
  mkdirSync(set, { recursive: true })
  const all = loadMigrations(srcRoot, 'aina')
  const feeds = all.findIndex((m) => m.name === 'calendar_feeds')
  const db = openDb(join(root, 'aina.db'))
  migrate(db, all.slice(0, feeds), () => 'unused')
  db.run(
    "INSERT INTO users (id, username, name, is_admin, created_at) VALUES ('usr_ann', 'ann', '小安', 0, '2026-01-01')",
  )
  let copied = 0

  migrate(db, all, () => `copy ${++copied}`)
  expect(copied).toBe(1)
  expect(db.all('SELECT id FROM users')).toEqual([{ id: 'usr_ann' }])
  db.run("INSERT INTO calendar_feeds VALUES ('one', 'usr_ann', NULL, 's1', 'zh-TW', '2026-01-01')")
  // One for each calendar of each person, that of all projects too, where there is no project to tell by.
  expect(() =>
    db.run("INSERT INTO calendar_feeds VALUES ('two', 'usr_ann', NULL, 's2', 'zh-TW', '2026-01-01')"),
  ).toThrow()
  db.close()
})
