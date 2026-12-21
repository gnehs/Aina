import { afterEach, expect, test } from 'bun:test'
import { trackedTables } from '../registry'
import { logInvariantProblems } from '../testing/invariant'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; title: string }[] }
type Point = { id: string; kind: string; cause: string }

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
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
  const rename = async (nodeId: string, title: string, basis?: number) =>
    w.invoke(ann.session, 'tree.rename_node', { projectId, basis: basis ?? (await read()).basis, nodeId, title })
  const point = (name: string) => w.ok<Point>(ann.session, 'timemachine.create_restore_point', { projectId, name })
  const rewind = (pointId: string) =>
    w.ok<{ before: string; basis: number }>(ann.session, 'timemachine.rewind', { projectId, pointId })
  const invariant = () => {
    const h = w.aina.gate.open(ann.session, projectId, { mode: 'read', role: 'view' })
    if (!h.ok) throw new Error(h.error.code)
    return logInvariantProblems(h.value, trackedTables)
  }
  return { w, ann, projectId, read, titles, create, rename, point, rewind, invariant }
}

test('rewind and rewind back return exactly the content of each point, and the log stays consistent', async () => {
  const { w, titles, create, rename, point, rewind, invariant } = await setup()
  const a = await create('第一天')
  const p = await point('出發前')
  await rename(a, '抵達京都')
  await create('第二天')
  expect(await titles()).toEqual(['抵達京都', '第二天'])

  const r = await rewind(p.id)
  expect(await titles()).toEqual(['第一天'])
  expect(invariant()).toEqual([])

  await rewind(r.before)
  expect(await titles()).toEqual(['抵達京都', '第二天'])
  expect(invariant()).toEqual([])

  w.reopen()
  expect(await titles()).toEqual(['抵達京都', '第二天'])
  expect(invariant()).toEqual([])
  w.close()
})

test('a version read before a rewind is rejected after it, even for rows the rewind did not change', async () => {
  const { w, read, create, rename, point, rewind } = await setup()
  const a = await create('第一天')
  const b = await create('第二天')
  const p = await point('改之前')
  await rename(a, '抵達京都')
  const stale = (await read()).basis
  await rewind(p.id)

  expect(await rename(b, '嵐山', stale)).toMatchObject({ ok: false, error: { code: 'conflict' } })
  expect((await rename(b, '嵐山')).ok).toBe(true)
  w.close()
})

test('the tree at a point can be read without changing anything', async () => {
  const { w, ann, projectId, titles, create, rename, point } = await setup()
  const a = await create('第一天')
  const p = await point('出發前')
  await rename(a, '抵達京都')
  expect(await w.ok(ann.session, 'timemachine.tree_at', { projectId, pointId: p.id })).toMatchObject({
    tree: [{ id: a, title: '第一天' }],
  })
  expect(await titles()).toEqual(['抵達京都'])
  w.close()
})

test('retiring makes a restore point first; deleted points leave the list and can no longer be read', async () => {
  const { w, ann, projectId, point } = await setup()
  const manual = await point('手動')
  await w.ok(ann.session, 'projects.retire', { projectId })
  const list = async () =>
    (await w.ok<{ points: Point[] }>(ann.session, 'timemachine.list_restore_points', { projectId })).points
  expect((await list()).map((p) => p.cause)).toEqual(['before_retire', 'manual'])

  await w.ok(ann.session, 'timemachine.delete_restore_point', { projectId, pointId: manual.id })
  expect((await list()).map((p) => p.cause)).toEqual(['before_retire'])
  expect(await w.invoke(ann.session, 'timemachine.tree_at', { projectId, pointId: manual.id })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  w.close()
})

test('agents cannot rewind: the action does not exist for them', async () => {
  const { w, ann, projectId, point } = await setup()
  const p = await point('出發前')
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'develop' }] })
  const s = w.agentSession(agent)
  expect(await w.invoke(s, 'timemachine.rewind', { projectId, pointId: p.id, reason: '試試看' })).toEqual({
    ok: false,
    error: { code: 'not_found', message: '找不到' },
  })
  const mcp = await w.mcp(s)
  expect(await mcp.tools()).not.toContain('rewind')
  expect(await mcp.tools()).toContain('create_restore_point')
  await mcp.close()
  w.close()
})

test('a node hidden from agents now stays hidden in restore points made before it was hidden', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
  const salary = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis,
    parentId: null,
    kind: 'doc',
    title: '薪資表',
  })
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  w.hide(ann, projectId, salary.id)
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: projectId, role: 'view' }] })
  const then = await w.ok<{ tree: unknown[] }>(w.agentSession(agent), 'timemachine.tree_at', {
    projectId,
    pointId: point.id,
  })
  expect(then.tree).toEqual([])
  const owner = await w.ok<{ tree: { title: string }[] }>(ann.session, 'timemachine.tree_at', {
    projectId,
    pointId: point.id,
  })
  expect(owner.tree.map((n) => n.title)).toEqual(['薪資表'])
  w.close()
})
