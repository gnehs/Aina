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

  await w.ok(ann.session, 'tree.set_icon', { projectId, basis: stale, nodeId: id, icon: '🗺️' })
  expect(await iconOf(id)).toBe('🗺️')

  const late = await w.invoke(ann.session, 'tree.set_icon', { projectId, basis: stale, nodeId: id, icon: '⭐' })
  expect(late).toMatchObject({ ok: false, error: { code: 'conflict' } })
  expect(await iconOf(id)).toBe('🗺️')

  await w.ok(ann.session, 'tree.set_icon', { projectId, basis: (await read()).basis, nodeId: id, icon: null })
  expect(await iconOf(id)).toBeNull()

  const [latest] = (await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.list_changes', { projectId }))
    .changes
  await w.ok(ann.session, 'history.undo', { projectId, changeId: latest?.id })
  expect(await iconOf(id)).toBe('🗺️')
  w.close()
})

test('a blank icon is refused', async () => {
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
  const r = await w.invoke(ann.session, 'tree.set_icon', { projectId, basis: basis + 1, nodeId: id, icon: '  ' })
  expect(r).toMatchObject({ ok: false, error: { code: 'invalid' } })
  w.close()
})
