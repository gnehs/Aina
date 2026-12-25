import { afterEach, expect, test } from 'bun:test'
import { writeMetaFor } from '../actions/services'
import type { Session } from '../core/actor'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

test('a token scoped to A reads B exactly like a project that does not exist, and B is never opened', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const a = await w.createProject(ann, '旅行安排')
  const b = await w.createProject(ann, '資產管理')
  await w.ok(ann.session, 'tree.create_node', { projectId: b, parentId: null, kind: 'doc', title: '帳戶', basis: 0 })
  w.reopen()

  // The agent may write in B; only the token's scope keeps it out.
  const agent = w.agent(ann, 'Rakazo')
  const scoped = w.agentSession(agent, { projects: [a] })
  const ghost = w.unknownProjectId()

  expect(await w.invoke(scoped, 'projects.get', { projectId: b })).toEqual(
    await w.invoke(scoped, 'projects.get', { projectId: ghost }),
  )
  expect(await w.http(scoped, 'projects.get', { projectId: b })).toEqual(
    await w.http(scoped, 'projects.get', { projectId: ghost }),
  )
  const mcp = await w.mcp(scoped)
  expect(await mcp.call('get_project', { projectId: b })).toEqual(await mcp.call('get_project', { projectId: ghost }))
  await mcp.close()

  expect(await w.invoke(scoped, 'projects.list', {})).toMatchObject({ ok: true, value: { projects: [{ id: a }] } })
  expect(w.openCount(b)).toBe(0)
  expect((await w.invoke(scoped, 'projects.get', { projectId: a })).ok).toBe(true)
  w.close()
})

test("an admin cannot read another person's project", async () => {
  const w = createWorld()
  const admin = w.user('管理員', { admin: true })
  const ann = w.user('小安')
  const p = await w.createProject(ann, '資產管理')
  const asAdmin = await w.invoke(admin.session, 'projects.get', { projectId: p })
  expect(asAdmin).toEqual(await w.invoke(admin.session, 'projects.get', { projectId: w.unknownProjectId() }))
  expect(await w.ok(admin.session, 'projects.list', {})).toEqual({ projects: [], sections: [] })
  w.close()
})

test('a new account has no projects, and one it creates opens for nobody else', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const bob = w.user('阿寶', { admin: true })
  const agent = w.agent(bob, 'Rakazo')
  expect(await w.ok(ann.session, 'projects.list', {})).toEqual({ projects: [], sections: [] })
  const projectId = await w.createProject(ann, '日記')
  expect(await w.ok(ann.session, 'projects.list', {})).toEqual({
    projects: [expect.objectContaining({ id: projectId, role: 'owner', lifecycle: 'active' })],
    sections: [],
  })
  for (const s of [bob.session, w.agentSession(agent)]) {
    expect(await w.invoke(s, 'projects.get', { projectId })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
  }
  w.close()
})

test('agents must give a reason for writes, and see only the tools they may use', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const plain = w.agent(ann, 'Rakazo')
  w.aina.aina.updateAgent(plain.id, { name: 'Rakazo', canCreateProjects: false, canBrowse: true })
  const creator = w.agent(ann, 'Builder')
  const s = w.agentSession(creator)
  expect(await w.invoke(s, 'projects.create', { name: '草稿' })).toMatchObject({
    ok: false,
    error: { code: 'invalid', issues: [{ path: 'reason' }] },
  })
  const draft = await w.ok<{ id: string; lifecycle: string; owner: string }>(s, 'projects.create', {
    name: '草稿',
    reason: '使用者要我整理旅行討論',
  })
  expect(draft).toMatchObject({ lifecycle: 'draft', owner: ann.id })

  const mcpPlain = await w.mcp(w.agentSession(plain))
  expect(await mcpPlain.tools()).not.toContain('create_project')
  expect((await mcpPlain.call('create_project', { name: 'x', reason: 'y' })).text).toBe(
    JSON.stringify({ ok: false, error: { code: 'not_found', message: '找不到' } }),
  )
  await mcpPlain.close()
  w.close()
})

test('a Session made by a cast instead of auth/ opens nothing, in a project or across the account', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const forged = { actor: ann.session.actor, via: { kind: 'web' } } as Session
  expect(() => w.aina.gate.open(forged, project, { mode: 'manage', role: 'owner' })).toThrow('not a Session')
  expect(() => w.aina.gate.readable(forged)).toThrow('not a Session')
  expect(() =>
    w.aina.services.account.projects.create(forged, writeMetaFor(w.aina.aina, ann.session, 'x', {}), { name: 'x' }),
  ).toThrow('not a Session')
  for (const [action, input] of [
    ['projects.get', { projectId: project }],
    ['projects.list', {}],
    ['search.query', { query: '旅行' }],
  ] as const) {
    expect(await w.invoke(forged, action, input)).toMatchObject({ ok: false, error: { code: 'internal' } })
  }
  w.close()
})
