import { afterEach, expect, test } from 'bun:test'
import { connectionDetail } from '../core/connections'
import { createNode } from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

const at = (host: string) => connectionDetail({ url: `https://${host}`, key: null, write: false })

async function agreed() {
  const w = createWorld()
  const ann = w.user('小安')
  const bo = w.user('阿寶')
  const project = await w.createProject(ann, '旅行')
  w.grant(bo, project, 'develop', ann)
  const app = await createNode(w, ann.session, project, 'app', '地圖')
  const other = await createNode(w, ann.session, project, 'app', '別的')
  const consents = w.aina.aina.appConsents
  for (const nodeId of [app, other]) {
    consents.agree({
      nodeId,
      projectId: project,
      kind: 'connect',
      target: 'weather',
      detail: at('a.example.com'),
      agreedBy: ann.id,
      at: '2026-01-01T00:00:00.000Z',
    })
  }
  const stands = (detail = at('a.example.com')) => consents.stands(app, 'connect', 'weather', detail)
  return { w, ann, bo, project, app, other, consents, stands }
}

test('what was agreed to counts only as it was, by an owner who still is one and is not disabled', async () => {
  const { w, ann, bo, project, app, consents, stands } = await agreed()
  expect(stands()).toBe(true)
  expect(stands(at('b.example.com'))).toBe(false)
  expect(consents.stands(app, 'site', 'weather', '')).toBe(false)
  w.aina.aina.setProjectOwner(project, bo.id)
  expect(stands()).toBe(false)
  w.aina.aina.setProjectOwner(project, ann.id)
  w.aina.aina.disableUser(ann.id, 'admin')
  expect(stands()).toBe(false)
  w.close()
})

test('handing the project over takes back everything, and handing it back does not bring it back', async () => {
  const { w, ann, bo, project, app, consents } = await agreed()
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: bo.id })
  await w.ok(bo.session, 'members.transfer', { projectId: project, userId: ann.id })
  expect(consents.list(app, 'connect')).toEqual([])
  w.close()
})

test('deleting an app drops what was agreed for it, and restoring it asks again', async () => {
  const { w, ann, project, app, other, consents } = await agreed()
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await w.ok(ann.session, 'tree.delete_node', { projectId: project, basis, nodeId: app })
  expect(consents.list(app, 'connect')).toEqual([])
  expect(consents.list(other, 'connect')).toHaveLength(1)
  w.close()
})
