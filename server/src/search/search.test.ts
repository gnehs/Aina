import { afterEach, expect, test } from 'bun:test'
import type { Session } from '../core/actor'
import type { ProjectId } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Hit = { projectId: string; nodeId: string; title: string }

async function node(w: World, s: Session, projectId: ProjectId, title: string) {
  const { basis } = await w.ok<{ basis: number }>(s, 'projects.get', { projectId })
  return (await w.ok<{ id: string }>(s, 'tree.create_node', { projectId, basis, parentId: null, kind: 'doc', title }))
    .id
}
const find = async (w: World, s: Session, query: string) =>
  (await w.ok<{ hits: Hit[] }>(s, 'search.query', { query })).hits.map((h) => h.title).sort()

test('a two-character word finds titles that contain it, across every project the person can open', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const trip = await w.createProject(ann, '旅行安排')
  await node(w, ann.session, trip, '東京飯店比較')
  await node(w, ann.session, trip, '京都行程')
  await node(w, ann.session, ann.notes, '想住的飯店')
  expect(await find(w, ann.session, '飯店')).toEqual(['想住的飯店', '東京飯店比較'])
  expect(await find(w, ann.session, '京都')).toEqual(['京都行程'])
  expect(await find(w, ann.session, '大阪')).toEqual([])
  w.close()
})

test("an admin cannot find another person's content", async () => {
  const w = createWorld()
  const admin = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const p = await w.createProject(ann, '資產管理')
  await node(w, ann.session, p, '飯店訂金')
  await node(w, ann.session, ann.notes, '飯店清單')
  expect(await find(w, admin.session, '飯店')).toEqual([])
  expect(await find(w, ann.session, '飯店')).toEqual(['飯店清單', '飯店訂金'])
  w.close()
})

test('an agent finds only projects its token covers, and deleted nodes are never found', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const a = await w.createProject(ann, '旅行安排')
  const b = await w.createProject(ann, '資產管理')
  await node(w, ann.session, a, '飯店比較')
  const gone = await node(w, ann.session, a, '舊的飯店')
  await node(w, ann.session, b, '飯店訂金')
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: a })
  await w.ok(ann.session, 'tree.delete_node', { projectId: a, basis, nodeId: gone })

  const agent = w.agent(ann, 'Rakazo', {
    grants: [
      { project: a, role: 'use' },
      { project: b, role: 'use' },
    ],
  })
  expect(await find(w, w.agentSession(agent, { projects: [a] }), '飯店')).toEqual(['飯店比較'])
  w.close()
})

test('a retired project is still searchable', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const p = await w.createProject(ann, '舊旅行')
  await node(w, ann.session, p, '飯店收據')
  await w.ok(ann.session, 'projects.retire', { projectId: p })
  expect(await find(w, ann.session, '飯店')).toEqual(['飯店收據'])
  w.close()
})

test('the limit counts only nodes the caller can see, and hidden nodes do not change the answer', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const p = await w.createProject(ann, '旅行安排')
  await node(w, ann.session, p, '第三季的營運檢討與報告整理備忘')
  for (let i = 0; i < 3; i++) {
    const gone = await node(w, ann.session, p, '報告 報告 報告')
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })
    await w.ok(ann.session, 'tree.delete_node', { projectId: p, basis, nodeId: gone })
  }
  const one = await w.ok<{ hits: Hit[] }>(ann.session, 'search.query', { query: '報告', limit: 1 })
  expect(one.hits.map((h) => h.title)).toEqual(['第三季的營運檢討與報告整理備忘'])
  expect(Object.keys(one.hits[0] ?? {}).sort()).toEqual(['match', 'nodeId', 'projectId', 'projectName', 'title'])

  const agent = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project: p, role: 'use' }] }))
  const before = await w.ok(agent, 'search.query', { query: '營運' })
  const secret = await node(w, ann.session, p, '營運 營運 機密')
  w.hide(ann, p, secret)
  expect(await w.ok(agent, 'search.query', { query: '營運' })).toEqual(before)
  expect(await w.ok(agent, 'search.query', { query: '營運', limit: 1 })).toEqual(before)
  w.close()
})
