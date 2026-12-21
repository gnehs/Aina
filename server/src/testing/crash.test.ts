import { afterEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { ProjectId } from '../core/ids'
import { storeOf } from '../gate/gate'
import { trackedTables } from '../registry'
import type { Failpoint } from '../store/failpoint'
import { logInvariantProblems } from './invariant'
import { cleanupTempDirs } from './tmp'
import { createWorld, type TestUser, type World } from './world'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; title: string }[] }

async function setup() {
  const w = createWorld()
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
  const r = await w.ok<{ changes: { action: string }[] }>(ann.session, 'history.list_changes', {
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

test('aina.db, data.db and log.db all sync every commit to disk, since a killed process cannot show a lost fsync', async () => {
  const { w, ann, projectId } = await setup()
  const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
  if (!h.ok) throw new Error(h.error.code)
  const store = storeOf(h.value)
  for (const db of [w.aina.aina.db, store.db, store.log]) {
    expect(db.get<{ synchronous: number }>('PRAGMA synchronous')?.synchronous).toBe(2)
    expect(db.get<{ fullfsync: number }>('PRAGMA fullfsync')?.fullfsync).toBe(1)
  }
  w.close()
})
