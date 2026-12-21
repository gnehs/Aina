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
