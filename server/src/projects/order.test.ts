import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const [a, b, c] = [
    await w.createProject(ann, '甲'),
    await w.createProject(ann, '乙'),
    await w.createProject(ann, '丙'),
  ]
  w.grant(bob, a, 'view', ann)
  w.grant(bob, b, 'view', ann)
  const listed = async (who = ann) =>
    (await w.ok<{ projects: { id: string }[] }>(who.session, 'projects.list', {})).projects.map((p) => p.id)
  const move = (projectId: string, afterId: string | null, who = ann) =>
    w.ok(who.session, 'projects.move', { projectId, afterId })
  return { w, ann, bob, a, b, c, listed, move }
}

test('each person has their own order, which holds, and a new project comes last', async () => {
  const { w, ann, bob, a, b, c, listed, move } = await setup()
  expect(await listed()).toEqual([a, b, c])

  await move(c, null)
  await move(c, null)
  expect(await listed()).toEqual([c, a, b])
  expect(await listed(bob)).toEqual([a, b])

  await move(a, b)
  await move(a, a)
  expect(await listed()).toEqual([c, b, a])

  const d = await w.createProject(ann, '丁')
  expect(await listed()).toEqual([c, b, a, d])

  // Someone who may only look still arranges their own sidebar, and nobody else's.
  await move(b, null, bob)
  expect(await listed(bob)).toEqual([b, a])
  expect(await listed()).toEqual([c, b, a, d])
  w.close()
})

test('a project someone cannot see is answered like one that does not exist, and nothing moves', async () => {
  const { w, bob, a, b, c, listed } = await setup()
  const unknown = w.unknownProjectId()
  const answer = (projectId: string, afterId: string | null) =>
    w.invoke(bob.session, 'projects.move', { projectId, afterId })

  expect(await answer(c, null)).toEqual(await answer(unknown, null))
  expect(await answer(b, c)).toEqual(await answer(b, unknown))
  expect(await answer(b, c)).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(await listed(bob)).toEqual([a, b])
  w.close()
})

test('a new order changes the version of the list, so other open pages read it', async () => {
  const { w, ann, c, move } = await setup()
  const version = async () => (await w.ok<{ list: string }>(ann.session, 'projects.versions', { trees: [] })).list
  const before = await version()
  await move(c, null)
  expect(await version()).not.toBe(before)
  w.close()
})
