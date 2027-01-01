import { afterEach, expect, test } from 'bun:test'
import { pinLimit } from '../actions/home'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Page = { projectId: string; nodeId: string }
type Home = {
  pins: (Page & { title: string; kind: string })[]
  recent: (Page & { title: string })[]
  watch: { projectId: string; basis: number }[]
}

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶')
  const project = await w.createProject(ann, '京都旅行')
  const basis = async (projectId: string) =>
    (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
  const node = async (title: string, projectId = project, kind = 'doc'): Promise<Page> => {
    const input = { projectId, basis: await basis(projectId), parentId: null, kind, title }
    return { projectId, nodeId: (await w.ok<{ id: string }>(ann.session, 'tree.create_node', input)).id }
  }
  const home = (who = ann, recent: Page[] = []) => w.ok<Home>(who.session, 'home.read', { recent })
  const titles = async (who = ann) => (await home(who)).pins.map((p) => p.title)
  const pin = (page: Page, who = ann) => w.ok(who.session, 'pins.add', page)
  const move = (page: Page, after: Page | null, who = ann) =>
    w.ok(who.session, 'pins.move', { ...page, afterId: after?.nodeId ?? null })
  return { w, ann, bob, project, basis, node, home, titles, pin, move }
}

const refused = { ok: false, error: { code: 'not_found' } }

test('pins keep the order the person puts them in, and asking twice changes nothing more', async () => {
  const { w, node, home, titles, pin, move, ann } = await setup()
  const [a, b, c] = [await node('行程'), await node('花費', undefined, 'database'), await node('住宿')]
  await pin(a)
  await pin(b)
  await pin(c)
  await pin(a)
  expect(await titles()).toEqual(['行程', '花費', '住宿'])
  expect((await home()).pins[1]).toMatchObject({ ...b, kind: 'database', title: '花費', icon: null })
  await move(c, null)
  await move(c, null)
  expect(await titles()).toEqual(['住宿', '行程', '花費'])
  await move(c, a)
  expect(await titles()).toEqual(['行程', '住宿', '花費'])
  await w.ok(ann.session, 'pins.remove', c)
  await w.ok(ann.session, 'pins.remove', c)
  expect(await titles()).toEqual(['行程', '花費'])
  w.close()
})

test('each person has their own pins', async () => {
  const { w, ann, bob, project, node, titles, pin } = await setup()
  const a = await node('行程')
  const b = await node('花費')
  w.grant(bob, project, 'view', ann)
  await pin(a)
  await pin(b, bob)
  expect(await titles()).toEqual(['行程'])
  expect(await titles(bob)).toEqual(['花費'])
  // Another's pin is no pin of theirs to move or to put one after.
  expect(await w.invoke(bob.session, 'pins.move', { ...a, afterId: null })).toMatchObject(refused)
  expect(await w.invoke(bob.session, 'pins.move', { ...b, afterId: a.nodeId })).toMatchObject(refused)
  await w.ok(bob.session, 'pins.remove', a)
  expect(await titles()).toEqual(['行程'])
  w.close()
})

test('a page the person can no longer see is not named or told apart, and its pin comes back with it', async () => {
  const { w, ann, bob, project, basis, node, home, titles, pin } = await setup()
  const kept = await node('行程')
  const gone = await node('花費')
  const other = await w.createProject(ann, '展覽')
  const away = await node('展品', other)
  w.grant(bob, project, 'view', ann)
  w.grant(bob, other, 'view', ann)
  for (const page of [kept, gone, away]) await pin(page, bob)
  const recent = [kept, gone, away]

  await w.ok(ann.session, 'tree.delete_node', { ...gone, basis: await basis(project) })
  await w.ok(ann.session, 'members.remove', { projectId: other, userId: bob.id })
  const now = await home(bob, recent)
  expect(now.pins.map((p) => p.title)).toEqual(['行程'])
  expect(now.recent.map((p) => p.title)).toEqual(['行程'])
  expect(JSON.stringify(now)).not.toMatch(/花費|展品/)
  const never = { projectId: w.unknownProjectId(), nodeId: 'nd_01JNEVER000000000000000000' }
  for (const page of [gone, away]) {
    for (const action of ['pins.add', 'pins.remove'] as const) {
      expect(await w.invoke(bob.session, action, page)).toEqual(await w.invoke(bob.session, action, never))
    }
    expect(await w.invoke(bob.session, 'pins.move', { ...kept, afterId: page.nodeId })).toMatchObject(refused)
  }

  await w.ok(ann.session, 'tree.restore_node', { ...gone, basis: await basis(project) })
  w.grant(bob, other, 'view', ann)
  expect(await titles(bob)).toEqual(['行程', '花費', '展品'])
  w.close()
})

test('an archived project’s pins are left out until it is active again', async () => {
  const { w, ann, project, node, home, titles, pin } = await setup()
  const a = await node('行程')
  await pin(a)
  await w.ok(ann.session, 'projects.retire', { projectId: project })
  expect(await home(ann, [a])).toEqual({ pins: [], recent: [], watch: [] })
  expect(await w.invoke(ann.session, 'pins.remove', a)).toMatchObject(refused)
  await w.ok(ann.session, 'projects.activate', { projectId: project })
  expect(await titles()).toEqual(['行程'])
  w.close()
})

test('a page kept from agents is still its person’s to pin, and agents reach none of this', async () => {
  const { w, ann, project, node, titles, pin } = await setup()
  const a = await node('私事清單')
  w.hide(ann, project, a.nodeId)
  await pin(a)
  expect(await titles()).toEqual(['私事清單'])
  const agent = w.agentSession(w.agent(ann, 'Bot'))
  for (const [action, input] of [
    ['home.read', { recent: [a] }],
    ['pins.add', a],
    ['pins.remove', a],
    ['pins.move', { ...a, afterId: null }],
  ] as const) {
    expect(await w.invoke(agent, action, input)).toMatchObject(refused)
  }
  expect(await titles()).toEqual(['私事清單'])
  w.close()
})

test('a person pins at most 50 pages, not counting those out of sight', async () => {
  const { w, ann, basis, node, pin } = await setup()
  const other = await w.createProject(ann, '展覽')
  const hidden = await node('展品', other)
  await pin(hidden)
  await w.ok(ann.session, 'projects.retire', { projectId: other })
  for (let i = 0; i < pinLimit; i++) await pin(await node(`第 ${i} 頁`))
  const more = await node('太多')
  expect(await w.invoke(ann.session, 'pins.add', more)).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(await basis(more.projectId)).toBeGreaterThan(0)
  w.close()
})

test('deleting a project leaves no pin of it', async () => {
  const { w, ann, project, node, pin } = await setup()
  await pin(await node('行程'))
  await w.ok(ann.session, 'projects.retire', { projectId: project })
  await w.ok(ann.session, 'projects.delete', { projectId: project, name: '京都旅行' })
  expect(w.aina.aina.db.all('SELECT * FROM pins')).toEqual([])
  w.close()
})

test('what to watch covers a page out of sight, so that it comes back, and no project that is not theirs', async () => {
  const { w, ann, bob, project, node, pin } = await setup()
  const other = await w.createProject(ann, '週末露營')
  await w.createProject(ann, '讀書會')
  w.grant(bob, project, 'view', ann)
  const gone = await node('行程')
  const theirs = await node('裝備', other)
  await pin(gone)
  await pin(theirs)
  await pin(gone, bob)
  const watch = async (who = ann) => (await w.ok<Home>(who.session, 'home.read', { recent: [] })).watch
  const ids = async (who = ann) => (await watch(who)).map((p) => p.projectId)
  expect(await ids()).toEqual([project, other])
  const before = (await watch())[0]?.basis ?? 0
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await w.ok(ann.session, 'tree.delete_node', { ...gone, basis })
  expect(await ids()).toEqual([project, other])
  expect((await watch())[0]?.basis).toBeGreaterThan(before)
  expect(JSON.stringify(await watch(bob))).not.toContain(gone.nodeId)
  await w.ok(ann.session, 'members.remove', { projectId: project, userId: bob.id })
  expect(await ids(bob)).toEqual([])
  w.close()
})
