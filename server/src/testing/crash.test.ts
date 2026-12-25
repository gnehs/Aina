import { afterEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SiteOptions } from '../app'
import type { ProjectId } from '../core/ids'
import { storeOf } from '../gate/gate'
import { trackedTables } from '../registry'
import type { Failpoint } from '../store/failpoint'
import { addVersion, createNode, dropPointsBefore, overview, publish, serveWorld } from './apps'
import { filesClient } from './files'
import { logInvariantProblems } from './invariant'
import { until } from './live-server'
import { cleanupTempDirs, tempDir } from './tmp'
import { createWorld, type TestUser, type World } from './world'

afterEach(cleanupTempDirs)

const upwards = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
type Tree = { basis: number; tree: { id: string; title: string }[] }

async function setup(site: SiteOptions = {}) {
  const w = createWorld(tempDir('aina-world'), site)
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const node = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '原本',
  })
  return { w, ann, projectId, node: node.id }
}

/** Runs the action in a child process that SIGKILLs itself at `point`, then reopens the data dir. */
function killAt(w: World, ann: TestUser, point: Failpoint, action: string, input: object) {
  w.close()
  const child = Bun.spawnSync(
    ['bun', join(import.meta.dir, 'crash-child.ts'), w.dir, JSON.stringify({ userId: ann.id, action, input })],
    { env: { ...process.env, AINA_FAILPOINT: point }, stderr: 'pipe' },
  )
  expect({ signal: child.signalCode, stderr: child.stderr.toString() }).toEqual({ signal: 'SIGKILL', stderr: '' })
  w.reopen()
}

function invariant(w: World, ann: TestUser, projectId: ProjectId) {
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  return logInvariantProblems(h.value, trackedTables)
}

/** No listed point is readable-but-incomplete: every one extracts, passes its hash check and shows its tree. */
async function everyPointReadable(w: World, ann: TestUser, projectId: ProjectId) {
  const { points } = await w.ok<{ points: { id: string }[] }>(ann.session, 'timemachine.list_restore_points', {
    projectId,
  })
  for (const p of points) await w.ok(ann.session, 'timemachine.tree_at', { projectId, pointId: p.id })
  return points.length
}

async function count(w: World, ann: TestUser, projectId: ProjectId, action: string) {
  const r = await w.ok<{ changes: { action: string }[] }>(ann.session, 'history.read_changes', {
    projectId,
    limit: 500,
  })
  return r.changes.filter((c) => c.action === action).length
}

for (const [point, landed] of [
  ['commit.before_commit', false],
  ['commit.after_commit', true],
  ['drain.after_log_insert', true],
] as const) {
  test(`killed at ${point}: every written row has exactly one log record after restart`, async () => {
    const { w, ann, projectId, node } = await setup()
    const { basis } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    killAt(w, ann, point, 'tree.rename_node', { projectId, basis, nodeId: node, title: '改過' })

    const { tree } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    expect({ title: tree[0]?.title, renames: await count(w, ann, projectId, 'tree.rename_node') }).toEqual(
      landed ? { title: '改過', renames: 1 } : { title: '原本', renames: 0 },
    )
    expect(invariant(w, ann, projectId)).toEqual([])
    w.close()
  })
}

for (const [point, landed] of [
  ['swap.before_rename', false],
  ['swap.after_rename', true],
] as const) {
  test(`killed mid-rewind at ${point}: the swap either happened or not, and the log agrees`, async () => {
    const { w, ann, projectId, node } = await setup()
    const p = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
    const { basis } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    await w.ok(ann.session, 'tree.rename_node', { projectId, basis, nodeId: node, title: '倒回前' })
    killAt(w, ann, point, 'timemachine.rewind', { projectId, pointId: p.id })

    const { tree } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    expect({ title: tree[0]?.title, rewinds: await count(w, ann, projectId, 'timemachine.rewind') }).toEqual(
      landed ? { title: '原本', rewinds: 1 } : { title: '倒回前', rewinds: 0 },
    )
    expect(invariant(w, ann, projectId)).toEqual([])
    expect(await everyPointReadable(w, ann, projectId)).toBe(2)

    const now = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    const after = await w.invoke(ann.session, 'tree.rename_node', {
      projectId,
      basis: now.basis,
      nodeId: node,
      title: '之後',
    })
    expect(after.ok).toBe(true)
    w.close()
  })
}

for (const point of ['snapshot.before_points_commit', 'snapshot.after_points_commit'] as const) {
  test(`killed mid-create at ${point}: the half-made point is not listed and the others still read`, async () => {
    const { w, ann, projectId, node } = await setup()
    await w.ok(ann.session, 'timemachine.create_restore_point', { projectId, name: '之前' })
    const { basis } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    await w.ok(ann.session, 'tree.rename_node', { projectId, basis, nodeId: node, title: '改過' })
    killAt(w, ann, point, 'timemachine.create_restore_point', { projectId, name: '被打斷' })

    expect(await everyPointReadable(w, ann, projectId)).toBe(1)
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    expect(storeOf(h.value).points.get<{ n: number }>('SELECT count(*) AS n FROM point')?.n).toBe(1)
    await w.ok(ann.session, 'timemachine.create_restore_point', { projectId, name: '之後' })
    expect(await everyPointReadable(w, ann, projectId)).toBe(2)
    w.close()
  })
}

test('killed mid-sweep: the deleted point stays deleted and every other point still reads', async () => {
  const { w, ann, projectId, node } = await setup()
  const ids: string[] = []
  for (const title of ['一', '二', '三']) {
    const { basis } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
    await w.ok(ann.session, 'tree.rename_node', { projectId, basis, nodeId: node, title })
    ids.push((await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })).id)
  }
  killAt(w, ann, 'collect.before_commit', 'timemachine.delete_restore_point', { projectId, pointId: ids[1] })

  expect(await everyPointReadable(w, ann, projectId)).toBe(2)
  await w.ok(ann.session, 'timemachine.delete_restore_point', { projectId, pointId: ids[0] })
  expect(await everyPointReadable(w, ann, projectId)).toBe(1)
  w.close()
})

/** A project with an app whose live version is the first, a restore point of that, and `more` that were live since. */
async function withApp(more: number) {
  const { w, ann, projectId } = await setup()
  const page = await createNode(w, ann.session, projectId, 'app', '地圖')
  const store = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return storeOf(h.value)
  }
  const publishNext = async (n: number) => {
    const done = await publish(w, ann, projectId, page, addVersion(store(), page, `第 ${n} 版`).id)
    if (!done.ok) throw new Error(done.error.message)
    await dropPointsBefore(w, ann, projectId)
  }
  await publishNext(1)
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  for (let n = 2; n <= more + 1; n++) await publishNext(n)
  return {
    ...{ w, ann, projectId, page, pointId: point.id },
    build: (n: number) => addVersion(store(), page, `第 ${n} 版`).id,
    keptAt: (id: string) =>
      store().log.get<{ kept_at: string | null }>('SELECT kept_at FROM app_builds WHERE id = ?', [id])?.kept_at,
    /** The numbers there are, the one that is live, and whether every version has its files and there are no others. */
    async versions() {
      const { log, db, paths } = store()
      const rows = log.all<{ id: string; number: number }>('SELECT id, number FROM app_builds ORDER BY number')
      const { live } = db.get<{ live: string }>('SELECT live FROM _aina_apps') ?? {}
      const folders = existsSync(paths.appBuilds) ? readdirSync(paths.appBuilds).sort() : []
      return {
        numbers: rows.map((r) => r.number),
        live: rows.find((r) => r.id === live)?.number,
        whole: JSON.stringify(folders) === JSON.stringify(rows.map((r) => r.id).sort()),
      }
    },
  }
}

test('killed between the row and the files of an old version: the next round ends as if nothing had happened', async () => {
  const { w, ann, projectId, pointId, versions } = await withApp(23)
  expect(await versions()).toMatchObject({ numbers: [1, ...upwards(3, 24)], whole: true })
  killAt(w, ann, 'prune.row_gone', 'timemachine.delete_restore_point', { projectId, pointId })
  expect(await versions()).toEqual({ numbers: upwards(3, 24), live: 24, whole: false })
  for (let i = 0; i < 2; i++) {
    expect(await w.aina.tidyApps()).toEqual([])
    expect(await versions()).toEqual({ numbers: upwards(3, 24), live: 24, whole: true })
  }
  w.close()
})

test('killed right after a version went live: it still counts as one that was, whatever takes its place', async () => {
  const { w, ann, projectId, page, build, keptAt } = await withApp(0)
  const [first, second] = [build(0), build(0)]
  const { basis } = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
  killAt(w, ann, 'commit.after_commit', 'apps.publish', { projectId, nodeId: page, basis, buildId: second })
  expect(keptAt(second)).toBeNull()
  // The app's page, which would write it down, was not opened meanwhile.
  expect((await publish(w, ann, projectId, page, first)).ok).toBe(true)
  expect(keptAt(second)).not.toBeNull()
  w.close()
})

for (const [point, live] of [
  ['swap.before_rename', 24],
  ['swap.after_rename', 1],
] as const) {
  test(`killed mid-rewind at ${point}: the version that is live then is there, also after a round of cleaning`, async () => {
    const { w, ann, projectId, pointId, versions } = await withApp(23)
    killAt(w, ann, point, 'timemachine.rewind', { projectId, pointId })
    await w.aina.tidyApps()
    expect(await versions()).toEqual({ numbers: [1, ...upwards(3, 24)], live, whole: true })
    w.close()
  })
}

test('aina.db, data.db and log.db all sync every commit to disk, since a killed process cannot show a lost fsync', async () => {
  // Opened the way a real server opens them; every other test world leaves this out (quick-db.ts).
  const { w, ann, projectId } = await setup({ openDb: undefined })
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  const store = storeOf(h.value)
  for (const db of [w.aina.aina.db, store.db, store.log]) {
    expect(db.get<{ synchronous: number }>('PRAGMA synchronous')?.synchronous).toBe(2)
    expect(db.get<{ fullfsync: number }>('PRAGMA fullfsync')?.fullfsync).toBe(1)
  }
  w.close()
})

for (const [point, listed] of [
  ['blob.before_rename', false],
  ['blob.after_rename', false],
  ['commit.before_commit', false],
  ['commit.after_commit', true],
] as const) {
  test(`killed at ${point} while finishing an upload: asking again lists one complete file`, async () => {
    const { w, ann, projectId } = await setup()
    const files = filesClient(w, ann, projectId)
    const { uploadId } = await files.start('報告.txt', 6)
    await files.send(uploadId, 0, 'abc')
    w.close()
    // The last piece is on disk and recorded, and the server dies while turning it into a file.
    const dir = join(w.dir, 'projects', projectId, 'uploads')
    const record = JSON.parse(readFileSync(join(dir, `${uploadId}.json`), 'utf8'))
    writeFileSync(join(dir, `${uploadId}.part`), 'abcdef')
    writeFileSync(join(dir, `${uploadId}.json`), JSON.stringify({ ...record, state: { kind: 'open', received: 6 } }))
    w.reopen()
    const { basis } = await files.list()
    killAt(w, ann, point, 'files.upload', { projectId, basis, uploadId })

    const before = await files.list()
    expect(before.total).toBe(listed ? 1 : 0)
    for (const f of before.files) expect(await files.text(f)).toBe('abcdef')
    const again = await files.send(uploadId, 6, '')
    expect(again.body.value).toMatchObject({ name: '報告.txt', version: 1, size: 6 })
    expect((await files.list()).total).toBe(1)
    expect(await files.text(again.body.value ?? { id: '', version: 0 })).toBe('abcdef')
    expect(invariant(w, ann, projectId)).toEqual([])
    w.close()
  })
}

test('killed after the point an app goes live after is made: what was there stays, and it can go live', async () => {
  const site = serveWorld()
  const ann = site.world.user('小安')
  const projectId = await site.world.createProject(ann)
  const nodeId = await createNode(site.world, ann.session, projectId, 'app', '地圖')
  const app = () => overview(site.world, ann.session, projectId, nodeId)
  await until(async () => (await app()).latest?.number === 1)
  const { basis, versions } = await app()
  const buildId = versions[0]?.buildId ?? ''
  killAt(site.world, ann, 'publish.after_point', 'apps.publish', { projectId, nodeId, basis, buildId })

  expect([(await app()).live, (await app()).rewind]).toEqual([null, null])
  expect(invariant(site.world, ann, projectId)).toEqual([])
  expect(await everyPointReadable(site.world, ann, projectId)).toBe(1)
  expect(await publish(site.world, ann, projectId, nodeId, buildId)).toMatchObject({ ok: true })
  // Nothing was written since that point, so it is the one gone back to.
  expect(await everyPointReadable(site.world, ann, projectId)).toBe(1)
  await site.close()
})
