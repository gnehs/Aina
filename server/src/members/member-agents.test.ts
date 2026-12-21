import { afterEach, expect, test } from 'bun:test'
import type { AgentId } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Listing = {
  memberAgents: boolean
  agents: { agentId: string; role: string; effectiveRole: string | null; byMember: boolean }[]
  removedAgents: { agentId: string; name: string; owner: { displayName: string } }[]
}

async function world() {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const ming = w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann)
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  const { id: mings } = await w.ok<{ id: string }>(ming.session, 'agents.create', {
    name: '小明的助理',
    canCreateProjects: false,
  })
  const grant = (role: string | null) =>
    w.http(ming.session, 'agents.set_grant', { agentId: mings, projectId: project, role })
  const listing = () => w.ok<Listing>(ann.session, 'members.list', { projectId: project })
  return { w, ann, ming, project, mings, grant, listing }
}

const errorOf = (r: { body: string }) => JSON.parse(r.body).error as { code: string; message: string }

test('a member brings their own agent only after the owner allows it, never above their own role', async () => {
  const { w, ann, ming, project, grant, listing } = await world()
  const refused = await grant('use')
  expect(errorOf(refused).code).toBe('not_allowed')
  expect(errorOf(refused).message).toContain('小安')
  expect(errorOf(refused).message).toContain('成員可以帶自己的 Agent 進來')
  expect((await listing()).agents).toEqual([])

  expect(await w.http(ming.session, 'members.set_member_agents', { projectId: project, allowed: true })).toMatchObject({
    status: 403,
  })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  expect((await grant('develop')).status).toBe(200)
  expect(await listing()).toMatchObject({
    memberAgents: true,
    agents: [{ role: 'develop', effectiveRole: 'develop', byMember: true }],
  })
  await w.ok(ann.session, 'members.set_role', { projectId: project, userId: ming.id, role: 'use' })
  expect(errorOf(await grant('develop')).code).toBe('not_allowed')
  w.close()
})

test('an agent the owner took out stays out until the owner lets it back', async () => {
  const { w, ann, project, mings, grant, listing } = await world()
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  await grant('use')
  await w.ok(ann.session, 'members.remove_agent', { projectId: project, agentId: mings })
  const back = await grant('use')
  expect(errorOf(back).code).toBe('not_allowed')
  expect(errorOf(back).message).toContain('小安')
  expect((await listing()).removedAgents).toEqual([
    expect.objectContaining({
      agentId: mings,
      name: '小明的助理',
      owner: expect.objectContaining({ displayName: '小明' }),
    }),
  ])
  await w.ok(ann.session, 'members.unblock_agent', { projectId: project, agentId: mings })
  expect((await listing()).removedAgents).toEqual([])
  expect((await grant('use')).status).toBe(200)
  w.close()
})

test('turning the setting off shuts member agents out on their next MCP call; on again lets them back', async () => {
  const { w, ann, ming, project, mings, grant, listing } = await world()
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  await grant('use')
  const own = w.agent(ann, 'Rakazo', { grants: [{ project, role: 'use' }] })
  const theirs = await w.mcp(w.agentSession({ id: mings as AgentId, owner: ming.id }))
  const mine = await w.mcp(w.agentSession(own))
  expect(await theirs.call('get_project', { projectId: project })).toMatchObject({ isError: false })

  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: false })
  expect(await theirs.call('get_project', { projectId: project })).toMatchObject({ isError: true })
  expect(await mine.call('get_project', { projectId: project })).toMatchObject({ isError: false })
  expect((await listing()).agents).toEqual(
    expect.arrayContaining([expect.objectContaining({ agentId: mings, effectiveRole: null, byMember: true })]),
  )

  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  expect(await theirs.call('get_project', { projectId: project })).toMatchObject({ isError: false })
  await theirs.close()
  await mine.close()
  w.close()
})

test('after a transfer the old owner’s agents follow the member rule of the new owner’s setting', async () => {
  const { w, ann, ming, project } = await world()
  const own = w.agentSession(w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] }))
  expect(await w.ok(own, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'develop' } })
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: ming.id })
  expect(await w.invoke(own, 'projects.get', { projectId: project })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  await w.ok(ming.session, 'members.set_member_agents', { projectId: project, allowed: true })
  expect(await w.ok(own, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'develop' } })
  w.close()
})
