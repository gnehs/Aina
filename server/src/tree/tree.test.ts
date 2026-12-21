import { afterEach, expect, test } from 'bun:test'
import type { Session } from '../core/actor'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; parentId: string | null; title: string; pos: string; rev: number }[] }

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const projectId = await w.createProject(ann)
  w.grant(bob, projectId, 'use', ann)
  const read = (s: Session = ann.session) => w.ok<Tree>(s, 'projects.get', { projectId })
  const basis = async (s: Session = ann.session) => (await read(s)).basis
  const create = async (title: string, parentId: string | null = null, s: Session = ann.session) =>
    (
      await w.ok<{ id: string }>(s, 'tree.create_node', {
        projectId,
        basis: await basis(s),
        parentId,
        kind: 'doc',
        title,
      })
    ).id
  const titles = async (parentId: string | null = null) =>
    (await read()).tree.filter((n) => n.parentId === parentId).map((n) => n.title)
  return { w, ann, bob, projectId, read, basis, create, titles }
}

const call = (w: World, s: Session, action: string, input: object) => w.invoke(s, action, input)

test('create, rename, reorder and move keep the order the user asked for', async () => {
  const { w, ann, projectId, basis, create, titles } = await setup()
  const a = await create('第一天')
  const b = await create('第二天')
  const c = await create('第三天')
  expect(await titles()).toEqual(['第一天', '第二天', '第三天'])

  await w.ok(ann.session, 'tree.move_node', {
    projectId,
    basis: await basis(),
    nodeId: c,
    parentId: null,
    afterId: null,
  })
  expect(await titles()).toEqual(['第三天', '第一天', '第二天'])
  await w.ok(ann.session, 'tree.move_node', { projectId, basis: await basis(), nodeId: c, parentId: null, afterId: a })
  expect(await titles()).toEqual(['第一天', '第三天', '第二天'])

  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: await basis(), nodeId: b, title: '最後一天' })
  await w.ok(ann.session, 'tree.move_node', { projectId, basis: await basis(), nodeId: b, parentId: a, afterId: null })
  expect(await titles()).toEqual(['第一天', '第三天'])
  expect(await titles(a)).toEqual(['最後一天'])
  w.close()
})

test('a node cannot be moved under itself or its descendants', async () => {
  const { w, ann, projectId, basis, create } = await setup()
  const a = await create('京都')
  const b = await create('嵐山', a)
  for (const parentId of [a, b]) {
    expect(
      await call(w, ann.session, 'tree.move_node', {
        projectId,
        basis: await basis(),
        nodeId: a,
        parentId,
        afterId: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  }
  w.close()
})

test('two moves that would form a cycle from the same basis: the later one is rejected and the tree stays a tree', async () => {
  const { w, ann, bob, projectId, basis, create } = await setup()
  const x = await create('X')
  const y = await create('Y')
  const b = await basis()
  await w.ok(ann.session, 'tree.move_node', { projectId, basis: b, nodeId: x, parentId: y, afterId: null })
  const second = await call(w, bob.session, 'tree.move_node', {
    projectId,
    basis: b,
    nodeId: y,
    parentId: x,
    afterId: null,
  })
  expect(second.ok).toBe(false)
  const tree = await w.ok<Tree>(ann.session, 'projects.get', { projectId })
  expect(tree.tree.map((n) => [n.title, n.parentId])).toEqual([
    ['Y', null],
    ['X', y],
  ])
  w.close()
})

test('deleting hides the whole subtree; restoring brings it back', async () => {
  const { w, ann, projectId, basis, create, read } = await setup()
  const a = await create('京都')
  await create('嵐山', a)
  await w.ok(ann.session, 'tree.delete_node', { projectId, basis: await basis(), nodeId: a })
  expect((await read()).tree).toEqual([])
  expect(
    await call(w, ann.session, 'tree.rename_node', { projectId, basis: await basis(), nodeId: a, title: 'x' }),
  ).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  await w.ok(ann.session, 'tree.restore_node', { projectId, basis: await basis(), nodeId: a })
  expect((await read()).tree.map((n) => n.title)).toEqual(['京都', '嵐山'])
  expect(await call(w, ann.session, 'tree.restore_node', { projectId, basis: await basis(), nodeId: a })).toMatchObject(
    {
      ok: false,
      error: { code: 'not_allowed' },
    },
  )
  w.close()
})

test('different nodes edited from the same basis both land; the same node twice rejects the later one with what it holds now', async () => {
  const { w, ann, bob, projectId, basis, create } = await setup()
  const a = await create('第一天')
  const b = await create('第二天')
  const seen = await basis()
  await w.ok(ann.session, 'tree.rename_node', { projectId, basis: seen, nodeId: a, title: '抵達京都' })
  await w.ok(bob.session, 'tree.rename_node', { projectId, basis: seen, nodeId: b, title: '嵐山' })

  const late = await call(w, bob.session, 'tree.rename_node', { projectId, basis: seen, nodeId: a, title: '寶的版本' })
  expect(late).toMatchObject({
    ok: false,
    error: { code: 'conflict', rows: [{ table: '_aina_nodes', key: [a], current: { title: '抵達京都' } }] },
  })
  w.close()
})

test('a retired project is read-only but still readable; activating it makes it writable again', async () => {
  const { w, ann, projectId, basis, create, read } = await setup()
  const a = await create('京都')
  await w.ok(ann.session, 'projects.retire', { projectId })
  const rename = async () =>
    call(w, ann.session, 'tree.rename_node', { projectId, basis: await basis(), nodeId: a, title: '大阪' })
  expect(await rename()).toMatchObject({ ok: false, error: { code: 'read_only' } })
  expect((await read()).tree.map((n) => n.title)).toEqual(['京都'])
  w.reopen()
  expect(await rename()).toMatchObject({ ok: false, error: { code: 'read_only' } })
  await w.ok(ann.session, 'projects.activate', { projectId })
  expect((await rename()).ok).toBe(true)
  w.close()
})

test('lifecycle follows the transition table, and notes can never be retired', async () => {
  const { w, ann, bob, projectId } = await setup()
  expect(await call(w, ann.session, 'projects.activate', { projectId })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await call(w, bob.session, 'projects.retire', { projectId })).toMatchObject({
    ok: false,
    error: { code: 'forbidden' },
  })
  expect(await call(w, ann.session, 'projects.retire', { projectId: ann.notes })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })

  const builder = w.agent(ann, 'Builder', { canCreateProjects: true })
  const draft = await w.ok<{ id: string; lifecycle: string }>(w.agentSession(builder), 'projects.create', {
    name: '草稿',
    reason: '整理討論',
  })
  expect(draft.lifecycle).toBe('draft')
  expect(await w.ok(ann.session, 'projects.activate', { projectId: draft.id })).toMatchObject({ lifecycle: 'active' })
  w.close()
})

test('a node restored onto a position someone took meanwhile gets its own, and inserting between them works', async () => {
  const { w, ann, projectId, basis, create, titles, read } = await setup()
  await create('A')
  const b = await create('B')
  await w.ok(ann.session, 'tree.delete_node', { projectId, basis: await basis(), nodeId: b })
  await create('C')
  await w.ok(ann.session, 'tree.restore_node', { projectId, basis: await basis(), nodeId: b })
  const positions = (await read()).tree.map((n) => n.pos)
  expect(new Set(positions).size).toBe(positions.length)

  const first = (await read()).tree.find((n) => n.title !== 'A')?.id
  const res = await w.http(ann.session, 'tree.create_node', {
    projectId,
    basis: await basis(),
    parentId: null,
    kind: 'doc',
    title: 'D',
    afterId: first,
  })
  expect(res.status).toBe(200)
  expect((await titles()).length).toBe(4)
  w.close()
})

test('inserting next to two siblings an undo left on the same position keeps the asked order', async () => {
  const { w, ann, projectId, basis, create, titles } = await setup()
  await create('A')
  const b = await create('B')
  await w.ok(ann.session, 'tree.delete_node', { projectId, basis: await basis(), nodeId: b })
  await create('C')
  const changes = await w.ok<{ changes: { id: string; action: string }[] }>(ann.session, 'history.list_changes', {
    projectId,
  })
  const del = changes.changes.find((ch) => ch.action === 'tree.delete_node')
  await w.ok(ann.session, 'history.undo', { projectId, changeId: del?.id })
  const [, second = '', third = ''] = await titles()
  const ids = (await w.ok<Tree>(ann.session, 'projects.get', { projectId })).tree
  const secondId = ids.find((n) => n.title === second)?.id
  const r = await w.http(ann.session, 'tree.create_node', {
    projectId,
    basis: await basis(),
    parentId: null,
    kind: 'doc',
    title: 'D',
    afterId: secondId,
  })
  expect(r.status).toBe(200)
  expect(await titles()).toEqual(['A', second, 'D', third])
  w.close()
})
