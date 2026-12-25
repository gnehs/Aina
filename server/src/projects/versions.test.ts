import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Versions = { list: string; trees: Record<string, number>; clocks: Record<string, number> }

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const versions = (trees: string[] = [projectId], session = ann.session) =>
    w.ok<Versions>(session, 'projects.versions', { trees })
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  /** Whether a tree read before `write` is out of date after it. */
  const outdates = async (write: () => Promise<unknown>) => {
    const read = await basis()
    expect((await versions()).trees[projectId]).toBeLessThanOrEqual(read)
    await write()
    return ((await versions()).trees[projectId] ?? 0) > read
  }
  const byAgent = async <T>(action: string, input: object) =>
    w.ok<T>(agent, action, { projectId, basis: await basis(), reason: '測試', ...input })
  return { w, ann, projectId, versions, outdates, byAgent }
}

test('every way an agent changes the tree puts a tree read before it out of date, and writing in a page does not', async () => {
  const { w, ann, projectId, outdates, byAgent } = await setup()
  const made: string[] = []
  const create = async () => {
    const { id } = await byAgent<{ id: string }>('tree.create_node', { parentId: null, kind: 'doc', title: '行程' })
    made.push(id)
  }
  expect(await outdates(create)).toBe(true)
  expect(await outdates(create)).toBe(true)
  const [nodeId, other] = made
  expect(await outdates(() => byAgent('tree.rename_node', { nodeId, title: '第一天' }))).toBe(true)
  expect(await outdates(() => byAgent('tree.set_icon', { nodeId, icon: 'suitcase' }))).toBe(true)
  expect(await outdates(() => byAgent('tree.move_node', { nodeId, parentId: other, afterId: null }))).toBe(true)
  expect(await outdates(() => byAgent('tree.delete_node', { nodeId }))).toBe(true)
  expect(await outdates(() => byAgent('tree.restore_node', { nodeId }))).toBe(true)
  expect(
    await outdates(() => byAgent('doc.insert_blocks', { nodeId, afterBlockId: null, markdown: '早上去淺草' })),
  ).toBe(false)

  await create()
  const { changes } = await w.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', { projectId })
  const undo = () => w.ok(ann.session, 'history.undo', { projectId, changeId: changes[0]?.id })
  expect(await outdates(undo)).toBe(true)

  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId })
  expect(await outdates(() => w.ok(ann.session, 'timemachine.rewind', { projectId, pointId: point.id }))).toBe(true)
  w.close()
})

test('writing in a database moves the clock of its project, though its tree stays as it was', async () => {
  const { w, ann, projectId, versions, byAgent } = await setup()
  const { id: nodeId } = await byAgent<{ id: string }>('tree.create_node', {
    parentId: null,
    kind: 'database',
    title: '花費',
  })
  const { tables } = await w.ok<{ tables: { id: string }[] }>(ann.session, 'database.table_names', {
    projectId,
    nodeId,
  })
  const before = await versions()
  await byAgent('database.write_rows', { nodeId, table: tables[0]?.id, rows: [{ cells: { 名稱: '車票' } }] })
  const after = await versions()
  expect(after.trees).toEqual(before.trees)
  expect(after.clocks[projectId]).toBeGreaterThan(before.clocks[projectId] ?? Number.NaN)
  w.close()
})

test('the version of the list changes with what the list says, and not with what is in a project', async () => {
  const { w, ann, projectId, versions, byAgent } = await setup()
  const { list } = await versions()
  await byAgent('tree.create_node', { parentId: null, kind: 'doc', title: '行程' })
  expect((await versions()).list).toBe(list)
  await w.ok(ann.session, 'projects.rename', { projectId, name: '東京賞櫻' })
  expect((await versions()).list).not.toBe(list)
  w.close()
})

test('a project someone cannot open is left out like one that does not exist, and stays closed', async () => {
  const { w, projectId, versions } = await setup()
  const bob = w.user('阿寶')
  const before = w.openCount(projectId)
  const asked = await versions([projectId, w.unknownProjectId()], bob.session)
  expect(asked.trees).toEqual({})
  expect(asked.clocks).toEqual({})
  expect(asked).toEqual(await versions([], bob.session))
  expect(w.openCount(projectId)).toBe(before)
  w.close()
})

test('avatars come along only when the ones this person may see have changed', async () => {
  const { w, ann, projectId } = await setup()
  type Faces = { faces: string; images?: Record<string, string> }
  const ask = (faces?: string) =>
    w.ok<Faces>(ann.session, 'projects.versions', { trees: [projectId], ...(faces && { faces }) })
  const first = await ask()
  expect(first.images).toEqual({})
  expect(await ask(first.faces)).not.toHaveProperty('images')
  // Someone she shares nothing with and whose account is off changes theirs: none of her business.
  const bob = w.user('阿寶')
  w.aina.aina.disableUser(bob.id)
  const set = (user: typeof ann) =>
    w.aina.aina.avatars.set({ user: user.id }, { hash: 'h'.repeat(64), webp: new Uint8Array(1), at: '' })
  set(bob)
  expect(await ask(first.faces)).not.toHaveProperty('images')
  set(ann)
  expect((await ask(first.faces)).images).toEqual({ [ann.id]: `/api/avatars/${ann.id}/${'h'.repeat(64)}` })
  w.close()
})
