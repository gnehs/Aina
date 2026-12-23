import { afterEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeMetaFor } from '../actions/services'
import { commit } from '../changes/committer'
import { newId, type ProjectId, type RestorePointId } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { storeOf } from '../gate/gate'
import { loadMigrations, migrate, srcRoot } from '../migrations/migrate'
import { sha256File } from '../store/files'
import type { ProjectStore } from '../store/project-store'
import { type Db, openDb } from '../store/sqlite'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'
import { createSnapshots } from './engine'
import { extract } from './points'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; title: string }[] }
type Point = { id: string; cause: string }

/** Every row of every table, order-free, so two databases compare table by table. */
function dump(db: Db): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const { name } of db.all<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  )) {
    out[name] = db
      .all<Record<string, unknown>>(`SELECT * FROM "${name}"`)
      .map((r) => JSON.stringify(r, (_, v) => (v instanceof Uint8Array ? [...v] : v)))
      .sort()
  }
  return out
}

/** Pseudo-random CJK text from a fixed seed, so pages neither repeat nor compress to nothing. */
function filler(seed: number, length: number): string {
  let x = seed
  let s = ''
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    s += String.fromCharCode(0x4e00 + (x % 2000))
  }
  return s
}

async function setup(opts: { nodes?: number } = {}) {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const handle = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'write', role: 'use' })
    if (!h.ok) throw new Error(h.error.code)
    return h.value
  }
  const store = () => storeOf(handle())
  if (opts.nodes) {
    commit(handle(), writeMetaFor(w.aina.aina, ann.session, 'test.fill', {}), 'unchecked', (tx) => {
      for (let i = 0; i < (opts.nodes ?? 0); i++) {
        tx.put(nodesTable, {
          id: newId.node(),
          parent_id: null,
          kind: 'doc',
          title: filler(i, 300),
          icon: null,
          pos: `a${String(i).padStart(6, '0')}`,
          agent_hidden: 0,
          deleted_at: null,
        })
      }
    })
  }
  const read = () => w.ok<Tree>(ann.session, 'projects.get', { projectId })
  const titles = async () => (await read()).tree.map((n) => n.title)
  const create = async (title: string) =>
    (
      await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
        projectId,
        basis: (await read()).basis,
        parentId: null,
        kind: 'doc',
        title,
      })
    ).id
  const rename = async (nodeId: string, title: string) =>
    w.ok(ann.session, 'tree.rename_node', { projectId, basis: (await read()).basis, nodeId, title })
  const point = () => w.ok<Point>(ann.session, 'timemachine.create_restore_point', { projectId })
  return { w, ann, projectId, store, read, titles, create, rename, point }
}

/** Extracts a point straight from points.db, checked against the hash log.db recorded. */
function extracted(w: World, store: ProjectStore, id: string): { db: Db; integrity: string } {
  const row = store.log.get<{ sha256: string }>('SELECT sha256 FROM restore_points WHERE id = ?', [id])
  const dest = join(w.dir, `check-${id}.db`)
  expect(extract(store.points, id, dest, row?.sha256 ?? '')).toBe('ok')
  const db = openDb(dest, 'readonly')
  return { db, integrity: db.get<{ integrity_check: string }>('PRAGMA integrity_check')?.integrity_check ?? '' }
}

function snapshotBytes(store: ProjectStore): number {
  store.points.checkpoint()
  return readdirSync(store.paths.snapshots).reduce((n, f) => n + statSync(join(store.paths.snapshots, f)).size, 0)
}

function dataBytes(store: ProjectStore): number {
  store.db.checkpoint()
  return statSync(store.paths.dataDb).size
}

/** Files this process has open under `dir`. /proc on Linux, lsof elsewhere. */
function openFilesUnder(dir: string): number {
  const real = realpathSync(dir)
  if (existsSync('/proc/self/fd')) {
    return readdirSync('/proc/self/fd').filter((fd) => {
      try {
        return readlinkSync(`/proc/self/fd/${fd}`).startsWith(real)
      } catch {
        return false
      }
    }).length
  }
  const out = Bun.spawnSync(['lsof', '-n', '-P', '-p', String(process.pid)]).stdout.toString()
  return out.split('\n').filter((l) => l.includes(real)).length
}

async function points(w: World, ann: TestUser, projectId: ProjectId) {
  return (await w.ok<{ points: Point[] }>(ann.session, 'timemachine.list_restore_points', { projectId })).points
}

test('every point extracts to a database that passes integrity_check and equals, table by table, the project when it was made', async () => {
  const { w, store, create, rename, point } = await setup({ nodes: 50 })
  const a = await create('第一天')
  const expected = new Map<string, Record<string, string[]>>()
  for (let i = 0; i < 6; i++) {
    await rename(a, `第 ${i} 版`)
    await create(`新的 ${i}`)
    const p = await point()
    expected.set(p.id, dump(store().db))
  }
  for (const [id, tables] of expected) {
    const { db, integrity } = extracted(w, store(), id)
    expect(integrity).toBe('ok')
    expect(dump(db)).toEqual(tables)
    db.close()
  }
  w.close()
})

test('30 points of small edits take far less than 3 copies of the database', async () => {
  const { w, store, read, rename, point } = await setup({ nodes: 600 })
  const ids = (await read()).tree.map((n) => n.id)
  for (let i = 0; i < 30; i++) {
    await rename(ids[(i * 37) % ids.length] ?? '', `改過 ${i}`)
    await point()
  }
  const data = dataBytes(store())
  const snapshots = snapshotBytes(store())
  expect(data).toBeGreaterThan(2_000_000)
  expect(snapshots).toBeLessThan(3 * data)
  w.close()
})

test('many rewinds leave no extra open files and nothing behind in incoming/', async () => {
  const { w, ann, projectId, store, create, point, titles } = await setup()
  await create('第一天')
  const p = await point()
  await create('第二天')
  const projectDir = store().paths.dir
  const baseline = openFilesUnder(projectDir)
  let back = p.id
  for (let i = 0; i < 20; i++) {
    const r = await w.ok<{ before: string }>(ann.session, 'timemachine.rewind', { projectId, pointId: back })
    back = r.before
  }
  expect(await titles()).toEqual(['第一天', '第二天'])
  expect(openFilesUnder(projectDir)).toBe(baseline)
  expect(readdirSync(store().paths.incoming)).toEqual([])
  w.close()
})

test('after deleting points and sweeping, every remaining point still extracts with its own content', async () => {
  const { w, ann, projectId, store, create, rename, point } = await setup({ nodes: 30 })
  const a = await create('第一天')
  const made: { id: string; tables: Record<string, string[]> }[] = []
  for (let i = 0; i < 10; i++) {
    await rename(a, `第 ${i} 版`)
    await create(`節點 ${i}`)
    const p = await point()
    made.push({ id: p.id, tables: dump(store().db) })
  }
  const chunks = () => store().points.get<{ n: number }>('SELECT count(*) AS n FROM chunk')?.n ?? 0
  const before = chunks()
  for (const p of made.filter((_, i) => i % 2 === 0)) {
    await w.ok(ann.session, 'timemachine.delete_restore_point', { projectId, pointId: p.id })
  }
  expect(chunks()).toBeLessThan(before)
  expect((await points(w, ann, projectId)).length).toBe(5)
  for (const p of made.filter((_, i) => i % 2 === 1)) {
    const { db, integrity } = extracted(w, store(), p.id)
    expect(integrity).toBe('ok')
    expect(dump(db)).toEqual(p.tables)
    db.close()
  }
  w.close()
})

test('a damaged chunk is caught on extraction: reading and rewinding are refused and the project is untouched', async () => {
  const { w, ann, projectId, store, create, rename, point, titles } = await setup()
  const a = await create('第一天')
  const p = await point()
  await rename(a, '抵達京都')
  await point()
  const s = store()
  const manifest = s.points.get<{ manifest: Uint8Array }>('SELECT manifest FROM point WHERE id = ?', [p.id])
  const bytes = Bun.zstdDecompressSync(manifest?.manifest ?? new Uint8Array())
  const mine = new Set(new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)))
  const shared = new Set<number>()
  for (const r of s.points.all<{ id: string; manifest: Uint8Array }>('SELECT id, manifest FROM point WHERE id != ?', [
    p.id,
  ])) {
    const b = Bun.zstdDecompressSync(r.manifest)
    for (const c of new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))) shared.add(c)
  }
  const victim = [...mine].find((c) => !shared.has(c)) ?? 0
  const chunk = s.points.get<{ data: Uint8Array }>('SELECT data FROM chunk WHERE id = ?', [victim])
  const broken = new Uint8Array(chunk?.data ?? [])
  broken[Math.floor(broken.length / 2)] = (broken[Math.floor(broken.length / 2)] ?? 0) ^ 0x01
  s.points.run('UPDATE chunk SET data = ? WHERE id = ?', [broken, victim])

  const listBefore = await points(w, ann, projectId)
  const dataBefore = sha256File(s.paths.dataDb)
  expect(await w.invoke(ann.session, 'timemachine.tree_at', { projectId, pointId: p.id })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await w.invoke(ann.session, 'timemachine.rewind', { projectId, pointId: p.id })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await titles()).toEqual(['抵達京都'])
  expect(sha256File(s.paths.dataDb)).toBe(dataBefore)
  expect(await points(w, ann, projectId)).toEqual(listBefore)
  expect(readdirSync(s.paths.incoming)).toEqual([])
  w.close()
})

test('a restore point made before a migration goes through it when it is read or put back', async () => {
  const { w, ann, projectId, store, create, point } = await setup()
  await create('第一天')
  const p = await point()
  const real = loadMigrations(srcRoot, 'project')
  const version = real.filter((m) => m.set === 'project').length + 1
  const next = { set: 'project', version, name: 'next', file: 'next.sql', sha256: 'next' }
  const sql = `UPDATE _aina_nodes SET title = title || '（新）'`
  const snapshots = createSnapshots({ upgrade: (db) => migrate(db, [...real, { ...next, sql }], () => db.path) })
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'manage', role: 'owner' })
  if (!h.ok) throw new Error(h.error.code)
  const titlesOf = (db: Db) => db.all<{ title: string }>('SELECT title FROM _aina_nodes').map((r) => r.title)

  const id = p.id as RestorePointId
  const seen = await snapshots.readAt(
    h.value,
    id,
    () => h.value,
    (view) => view.nodes().map((n) => n.title),
  )
  expect(seen).toEqual(['第一天（新）'])
  expect(titlesOf(store().db)).toEqual(['第一天'])
  snapshots.rewind(h.value, writeMetaFor(w.aina.aina, ann.session, 'timemachine.rewind', {}), id)
  expect(titlesOf(store().db)).toEqual(['第一天（新）'])
  w.close()
})

test('a full-copy point from the previous engine is converted on open; one without its file leaves the list', async () => {
  const { w, ann, projectId, store, create, rename } = await setup()
  const a = await create('第一天')
  const s = store()
  s.db.checkpoint()
  const [old, gone] = [newId.restorePoint(), newId.restorePoint()]
  const legacy = join(s.paths.snapshots, `${old}.db`)
  s.db.vacuumInto(legacy)
  const by = JSON.stringify({ kind: 'human', userId: ann.id, name: '小安' })
  const insert =
    'INSERT INTO restore_points (id, at, clock, kind, cause, name, by, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  s.log.run(insert, [old, '2026-12-01T00:00:00.000Z', 1, 'manual', 'manual', '舊的', by, sha256File(legacy)])
  s.log.run(insert, [gone, '2026-12-02T00:00:00.000Z', 1, 'manual', 'manual', '不見的', by, 'x'])
  await rename(a, '抵達京都')
  w.reopen()

  expect((await points(w, ann, projectId)).map((p) => p.id)).toEqual([old])
  expect(existsSync(legacy)).toBe(false)
  expect(await w.ok(ann.session, 'timemachine.tree_at', { projectId, pointId: old })).toMatchObject({
    tree: [{ title: '第一天' }],
  })
  w.close()
})
