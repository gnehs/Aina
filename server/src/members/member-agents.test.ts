import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser } from '../testing/world'

afterEach(cleanupTempDirs)

async function world() {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const ming = w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann)
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  const [anns, mings] = [w.agentSession(w.agent(ann, 'Rakazo')), w.agentSession(w.agent(ming, '小明的助理'))]
  const bring = (allowed: boolean, by = ann) =>
    w.ok(by.session, 'members.set_member_agents', { projectId: project, allowed })
  const access = (who: TestUser, to: string) =>
    w.ok(who.session, 'members.set_agent_access', { projectId: project, access: to })
  /** The role each of the two agents has: Ann's, who owns the project, then Ming's. */
  const roles = async () => {
    const out: string[] = []
    for (const session of [anns, mings]) {
      const r = await w.invoke(session, 'projects.get', { projectId: project })
      out.push(r.ok ? (r.value as { project: { role: string } }).project.role : r.error.code)
    }
    return out
  }
  return { w, ann, ming, project, anns, mings, bring, access, roles }
}

test('a member’s agents come in only while the owner lets members bring them, and then up to their own role', async () => {
  const { w, ann, ming, project, bring, roles } = await world()
  expect(await roles()).toEqual(['develop', 'not_found'])
  expect(await w.http(ming.session, 'members.set_member_agents', { projectId: project, allowed: true })).toMatchObject({
    status: 403,
  })
  await bring(true)
  expect(await roles()).toEqual(['develop', 'develop'])
  await w.ok(ann.session, 'members.set_role', { projectId: project, userId: ming.id, role: 'use' })
  expect(await roles()).toEqual(['develop', 'use'])
  await bring(false)
  expect(await roles()).toEqual(['develop', 'not_found'])
  w.close()
})

test('a person’s setting is for their own agents, the owner’s for all, and the strictest of them holds', async () => {
  const { w, ann, ming, bring, access, roles } = await world()
  await bring(true)
  for (const [owner, member, expected] of [
    ['write', 'read', ['develop', 'view']],
    ['write', 'private', ['develop', 'not_found']],
    ['read', 'write', ['view', 'view']],
    ['read', 'private', ['view', 'not_found']],
    ['private', 'write', ['not_found', 'not_found']],
    ['private', 'read', ['not_found', 'not_found']],
    ['write', 'write', ['develop', 'develop']],
  ] as const) {
    await access(ann, owner)
    await access(ming, member)
    expect([owner, member, await roles()]).toEqual([owner, member, [...expected]])
  }
  w.close()
})

test('people see what they set and what the owner did; an agent is told nothing of it, nor may it change it', async () => {
  const { w, ann, ming, project, anns, mings, bring, access } = await world()
  await bring(true)
  await access(ann, 'read')
  await access(ming, 'private')
  const listed = async (who: TestUser) => JSON.stringify(await w.ok(who.session, 'projects.list', {}))
  expect(await listed(ann)).toContain('"agentAccess":{"mine":"read","owner":"read"}')
  expect(await listed(ming)).toContain('"agentAccess":{"mine":"private","owner":"read"}')
  for (const [action, input] of [
    ['projects.list', {}],
    ['projects.get', { projectId: project }],
  ] as const) {
    expect(JSON.stringify(await w.ok(anns, action, input))).not.toContain('agentAccess')
  }
  for (const session of [anns, mings]) {
    const change = { projectId: project, access: 'write', reason: '我想寫' }
    expect(await w.invoke(session, 'members.set_agent_access', change)).toMatchObject({ error: { code: 'not_found' } })
  }
  w.close()
})

test('after a transfer the new owner’s setting holds for all, and nothing the old one closed is opened by it', async () => {
  const { w, ann, ming, project, bring, access, roles } = await world()
  await access(ann, 'read')
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: ming.id })
  expect(await roles()).toEqual(['not_found', 'view'])
  await bring(true, ming)
  await access(ming, 'write')
  expect(await roles()).toEqual(['view', 'develop'])
  await access(ann, 'write')
  expect(await roles()).toEqual(['develop', 'develop'])
  w.close()
})

test('the list of members names the agents that get in, and tells nobody else that someone keeps theirs out', async () => {
  const { w, ann, ming, project, bring, access } = await world()
  type Listed = { username: string; agentAccess: string | null; agents: { name: string }[] }
  const seenBy = async (who: TestUser) => {
    const r = await w.ok<{ owner: Listed; members: Listed[] }>(who.session, 'members.list', { projectId: project })
    return [r.owner, ...r.members].map((p) => [p.username, p.agentAccess, ...p.agents.map((a) => a.name)])
  }
  const anns = ['ann', 'write', 'Rakazo']
  expect(await seenBy(ann)).toEqual([anns, ['ming', null]])
  expect(await seenBy(ming)).toEqual([anns, ['ming', null, '小明的助理']])
  await bring(true)
  await access(ming, 'read')
  expect(await seenBy(ann)).toEqual([anns, ['ming', 'read', '小明的助理']])
  await access(ming, 'private')
  expect(await seenBy(ann)).toEqual([anns, ['ming', null]])
  await access(ann, 'private')
  expect(await seenBy(ann)).toEqual([
    ['ann', null, 'Rakazo'],
    ['ming', null],
  ])
  expect(await seenBy(ming)).toEqual([
    ['ann', null],
    ['ming', null, '小明的助理'],
  ])
  w.close()
})

test('one agent kept out by its own person is named to that person only', async () => {
  const { w, ann, ming, project, bring } = await world()
  await bring(true)
  const secret = w.agent(ming, '小明的秘書')
  type Listed = { agents: { name: string; access: string | null }[] }
  const mingsAsSeenBy = async (who: TestUser) => {
    const r = await w.ok<{ members: Listed[] }>(who.session, 'members.list', { projectId: project })
    return r.members[0]?.agents.map((a) => [a.name, a.access])
  }
  const other = ['小明的助理', 'write']
  await w.ok(ming.session, 'agents.set_project_access', { agentId: secret.id, projectId: project, access: 'private' })
  expect(await mingsAsSeenBy(ann)).toEqual([other])
  expect(await mingsAsSeenBy(ming)).toEqual([other, ['小明的秘書', null]])
  const answer = JSON.stringify(await w.ok(ann.session, 'members.list', { projectId: project }))
  expect([answer.includes('小明的秘書'), answer.includes(secret.id)]).toEqual([false, false])
  // Kept to some projects, and this one is not among them.
  await w.ok(ming.session, 'agents.set_scope', { agentId: secret.id, scope: 'listed' })
  expect(await mingsAsSeenBy(ann)).toEqual([other])
  await w.ok(ming.session, 'agents.set_project_access', { agentId: secret.id, projectId: project, access: 'read' })
  expect(await mingsAsSeenBy(ann)).toEqual([other, ['小明的秘書', 'read']])
  w.close()
})
