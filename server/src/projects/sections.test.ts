import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Listed = {
  projects: { id: string; sectionId?: string | null }[]
  sections?: { id: string; name: string }[]
}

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
  const list = (who = ann) => w.ok<Listed>(who.session, 'projects.list', {})
  /** The sidebar as this person has it: the name of each section with what is in it, and what is in none. */
  const sidebar = async (who = ann) => {
    const { projects, sections = [] } = await list(who)
    const ids = (section: string | null) => projects.filter((p) => p.sectionId === section).map((p) => p.id)
    return [...sections.map((s) => [s.name, ids(s.id)]), ['', ids(null)]]
  }
  const create = async (name: string, projectIds: string[] = [], who = ann, afterId: string | null = null) =>
    (await w.ok<{ id: string }>(who.session, 'sections.create', { name, afterId, projectIds })).id
  const file = (projectId: string, sectionId: string | null, afterId: string | null, who = ann) =>
    w.ok(who.session, 'projects.move', { projectId, afterId, sectionId })
  return { w, ann, bob, a, b, c, list, sidebar, create, file }
}

test('each person has their own sections, with their own projects in the order they put them', async () => {
  const { w, bob, a, b, c, sidebar, create, file } = await setup()
  const work = await create('工作', [b])
  const trips = await create('旅行', [], undefined, work)
  expect(await sidebar()).toEqual([
    ['工作', [b]],
    ['旅行', []],
    ['', [a, c]],
  ])

  await file(c, work, null)
  await file(a, trips, b)
  expect(await sidebar()).toEqual([
    ['工作', [c, b]],
    ['旅行', [a]],
    ['', []],
  ])
  // null takes it out.
  await file(c, null, a)
  // Someone who may only look files a shared project for themselves.
  const mine = await create('看看', [a], bob)
  expect(await sidebar(bob)).toEqual([
    ['看看', [a]],
    ['', []],
  ])
  expect(await sidebar()).toEqual([
    ['工作', [b]],
    ['旅行', [a]],
    ['', [c]],
  ])
  await file(a, null, null, bob)
  expect(await sidebar(bob)).toEqual([
    ['看看', []],
    ['', [a]],
  ])
  expect(mine).not.toBe(work)
  w.close()
})

test('a new order within the same section leaves it there, and a new project is in none', async () => {
  const { w, ann, a, b, c, sidebar, create } = await setup()
  await create('工作', [a, b])
  await w.ok(ann.session, 'projects.move', { projectId: b, afterId: null })
  const d = await w.createProject(ann, '丁')
  expect(await sidebar()).toEqual([
    ['工作', [b, a]],
    ['', [c, d]],
  ])
  w.close()
})

test('archiving and unarchiving a project brings it back to its section', async () => {
  const { w, ann, a, sidebar, create } = await setup()
  await create('工作', [a])
  const before = await sidebar()
  await w.ok(ann.session, 'projects.retire', { projectId: a })
  await w.ok(ann.session, 'projects.activate', { projectId: a })
  expect(await sidebar()).toEqual(before)
  w.close()
})

test('renaming, moving and deleting a section; deleting one keeps its projects, and one call brings it back', async () => {
  const { w, ann, a, b, c, sidebar, create } = await setup()
  const work = await create('工作', [a, c])
  const trips = await create('旅行', [b], undefined, work)
  await w.ok(ann.session, 'sections.rename', { sectionId: trips, name: '出遊' })
  await w.ok(ann.session, 'sections.move', { sectionId: trips, afterId: null })
  expect(await sidebar()).toEqual([
    ['出遊', [b]],
    ['工作', [a, c]],
    ['', []],
  ])

  await w.ok(ann.session, 'sections.delete', { sectionId: work })
  expect(await sidebar()).toEqual([
    ['出遊', [b]],
    ['', [a, c]],
  ])
  await create('工作', [a, c], ann, trips)
  expect(await sidebar()).toEqual([
    ['出遊', [b]],
    ['工作', [a, c]],
    ['', []],
  ])
  w.close()
})

test('what is not theirs is answered like what does not exist, and nothing changes', async () => {
  const { w, ann, bob, a, b, sidebar, create } = await setup()
  const anns = await create('工作', [a])
  const bobs = await create('看看', [], bob)
  const before = [await sidebar(), await sidebar(bob)]
  const unknown = { section: 'sct_01JUNKNOWN0000000000000000', project: w.unknownProjectId() }
  const answer = (action: string, input: unknown) => w.invoke(bob.session, action, input)
  const same = async (action: string, hidden: unknown, missing: unknown) => {
    const got = await answer(action, hidden)
    expect(got).toEqual(await answer(action, missing))
    expect(got).toMatchObject({ ok: false, error: { code: 'not_found' } })
  }

  const rename = (sectionId: string) => ({ sectionId, name: '改掉' })
  await same('sections.rename', rename(anns), rename(unknown.section))
  await same('sections.delete', { sectionId: anns }, { sectionId: unknown.section })
  await same('sections.move', { sectionId: anns, afterId: null }, { sectionId: unknown.section, afterId: null })
  await same('sections.move', { sectionId: bobs, afterId: anns }, { sectionId: bobs, afterId: unknown.section })
  const file = (sectionId: string, projectId = a) => ({ projectId, afterId: null, sectionId })
  await same('projects.move', file(anns), file(unknown.section))
  await same('projects.move', file(bobs, b), file(bobs, unknown.project))
  const make = (projectIds: string[], afterId: string | null = null) => ({ name: '新的', afterId, projectIds })
  await same('sections.create', make([a, b]), make([a, unknown.project]))
  await same('sections.create', make([a], anns), make([a], unknown.section))
  expect([await sidebar(), await sidebar(bob)]).toEqual(before)
  expect(await w.ok<Listed>(ann.session, 'projects.list', {})).toMatchObject({ sections: [{ name: '工作' }] })
  w.close()
})

test('what stays of a project someone lost access to says nothing of it', async () => {
  const { w, ann, bob, a, list, create } = await setup()
  const bobs = await create('看看', [a], bob)
  await w.ok(ann.session, 'members.remove', { projectId: a, userId: bob.id })
  expect(await list(bob)).toEqual({ projects: [], sections: [{ id: bobs, name: '看看' }] })
  w.close()
})

test('a section changes the version of the list, an empty one too, so other open pages read it', async () => {
  const { w, ann, create } = await setup()
  const version = async () => (await w.ok<{ list: string }>(ann.session, 'projects.versions', { trees: [] })).list
  const before = await version()
  const work = await create('工作')
  const made = await version()
  await w.ok(ann.session, 'sections.rename', { sectionId: work, name: '公事' })
  expect(new Set([before, made, await version()]).size).toBe(3)
  w.close()
})

test('a person has at most 50 sections', async () => {
  const { w, ann, create } = await setup()
  for (let i = 0; i < 50; i++) await create(`第 ${i} 個`)
  expect(await w.invoke(ann.session, 'sections.create', { name: '太多', afterId: null, projectIds: [] })).toMatchObject(
    { ok: false, error: { code: 'not_allowed' } },
  )
  w.close()
})

test('an agent is not told of its person’s sections and cannot change them', async () => {
  const { w, ann, a, create } = await setup()
  const work = await create('工作', [a])
  const agent = w.agentSession(w.agent(ann, 'Bot'))
  const seen = await w.ok<Listed>(agent, 'projects.list', {})
  expect(seen.sections).toBeUndefined()
  expect(JSON.stringify(seen)).not.toContain(work)
  expect(seen.projects.every((p) => !('sectionId' in p))).toBe(true)
  for (const [action, input] of [
    ['sections.create', { name: '我的', afterId: null, projectIds: [] }],
    ['sections.rename', { sectionId: work, name: '改掉' }],
    ['sections.move', { sectionId: work, afterId: null }],
    ['sections.delete', { sectionId: work }],
    ['projects.move', { projectId: a, afterId: null, sectionId: null }],
  ] as const) {
    expect(await w.invoke(agent, action, input)).toMatchObject({ ok: false, error: { code: 'not_found' } })
  }
  expect(await w.ok<Listed>(ann.session, 'projects.list', {})).toMatchObject({ sections: [{ name: '工作' }] })
  w.close()
})
