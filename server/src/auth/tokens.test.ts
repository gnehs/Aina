import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { sessionFromLogin } from './logins'
import { agentSessionFromToken } from './session'
import { issueAgentToken } from './tokens'

afterEach(cleanupTempDirs)

const mcp = { kind: 'mcp' } as const

test('a token issued for an empty project list can use no project at all', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const p = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: p, role: 'use' }] })
  const s = w.agentSession(agent, { projects: [] })
  expect(await w.invoke(s, 'projects.get', { projectId: p })).toMatchObject({ ok: false, error: { code: 'not_found' } })
  expect(await w.ok(s, 'projects.list', {})).toEqual({ projects: [] })
  w.close()
})

test('an expiry that is not a time is refused when issued, and one already stored counts as expired', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const agent = w.agent(ann, 'Rakazo')
  expect(() => issueAgentToken(w.aina.aina, agent.id, { expiresAt: 'not-a-date' })).toThrow('not a time')
  const { tokenId, token } = issueAgentToken(w.aina.aina, agent.id, { expiresAt: '2999-01-01T00:00:00Z' })
  expect(agentSessionFromToken(w.aina.aina, token, mcp)).not.toBeNull()
  w.aina.aina.db.run("UPDATE tokens SET expires_at = 'garbage' WHERE id = ?", [tokenId])
  expect(agentSessionFromToken(w.aina.aina, token, mcp)).toBeNull()
  w.close()
})

test('a login whose stored times do not parse has ended', () => {
  const w = createWorld()
  const ann = w.user('小安')
  for (const column of ['expires_at', 'last_used_at']) {
    const secret = w.login(ann.id)
    expect(sessionFromLogin(w.aina.aina, secret, { kind: 'web' })).not.toBeNull()
    w.aina.aina.db.run(`UPDATE logins SET ${column} = 'garbage'`)
    expect(sessionFromLogin(w.aina.aina, secret, { kind: 'web' })).toBeNull()
  }
  w.close()
})

test('an agent allowed to create projects cannot do it with a token limited to some projects', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const p = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: p, role: 'use' }], canCreateProjects: true })
  const scoped = w.agentSession(agent, { projects: [p] })
  expect(await w.invoke(scoped, 'projects.create', { name: '新專案', reason: '測試' })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  const tools = await w.mcp(scoped)
  expect(await tools.tools()).not.toContain('create_project')
  await tools.close()
  expect(await w.invoke(w.agentSession(agent), 'projects.create', { name: '新專案', reason: '測試' })).toMatchObject({
    ok: true,
  })
  w.close()
})
