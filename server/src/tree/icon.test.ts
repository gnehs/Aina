import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Tree = { basis: number; tree: { id: string; icon: string | null }[] }

test('a node icon can be set, cleared and undone, and a stale basis conflicts', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const read = () => w.ok<Tree>(ann.session, 'projects.get', { projectId })
  const iconOf = async (id: string) => (await read()).tree.find((n) => n.id === id)?.icon
  const { id } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis: (await read()).basis,
    parentId: null,
    kind: 'doc',
    title: '行程',
  })
  const stale = (await read()).basis

  await w.ok(ann.session, 'tree.set_icon', { projectId, basis: stale, nodeId: id, icon: 'map-point' })
  expect(await iconOf(id)).toBe('map-point')

  const late = await w.invoke(ann.session, 'tree.set_icon', { projectId, basis: stale, nodeId: id, icon: 'star' })
  expect(late).toMatchObject({ ok: false, error: { code: 'conflict' } })
  expect(await iconOf(id)).toBe('map-point')

  await w.ok(ann.session, 'tree.set_icon', { projectId, basis: (await read()).basis, nodeId: id, icon: null })
  expect(await iconOf(id)).toBeNull()

  const [latest] = (await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId }))
    .changes
  await w.ok(ann.session, 'history.undo', { projectId, changeId: latest?.id })
  expect(await iconOf(id)).toBe('map-point')
  w.close()
})

test('a blank icon, an emoji or an unknown name is refused, and close names are listed', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const basis = (await w.ok<Tree>(ann.session, 'projects.get', { projectId })).basis
  const { id } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis,
    parentId: null,
    kind: 'doc',
    title: '行程',
  })
  for (const icon of ['  ', '🗺️', 'map-pin']) {
    const r = await w.invoke(ann.session, 'tree.set_icon', { projectId, basis: basis + 1, nodeId: id, icon })
    expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
    if (icon === 'map-pin') expect(JSON.stringify(r)).toContain('map-point')
  }
  w.close()
})
