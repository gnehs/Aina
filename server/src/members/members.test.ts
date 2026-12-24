import { afterEach, expect, test } from 'bun:test'
import { automationSession } from '../auth/automation'
import { mintSession } from '../core/actor'
import type { NodeId, ProjectId, TriggerId } from '../core/ids'
import { actions } from '../registry'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Listing = {
  owner: { userId: string; displayName: string }
  members: { userId: string; displayName: string; role: string }[]
  you: { userId: string; role: string }
}

async function sharedWorld() {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const ming = w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann)
  return { w, ann, ming, project }
}

const basisOf = async (w: World, u: TestUser, projectId: string) =>
  (await w.ok<{ basis: number }>(u.session, 'projects.get', { projectId })).basis

const createNode = async (w: World, u: TestUser, projectId: string, title = '行程') =>
  w.invoke(u.session, 'tree.create_node', {
    projectId,
    basis: await basisOf(w, u, projectId),
    parentId: null,
    kind: 'doc',
    title,
  })

test('the owner adds a person by username; view reads but cannot write, use can write', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  expect(await w.invoke(ming.session, 'projects.get', { projectId: project })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })

  const listed = await w.ok<Listing>(ann.session, 'members.add', { projectId: project, username: 'MING', role: 'view' })
  expect(listed.members).toEqual([expect.objectContaining({ userId: ming.id, displayName: '小明', role: 'view' })])
  expect(await w.ok(ming.session, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'view' } })
  expect(await createNode(w, ming, project)).toMatchObject({ ok: false, error: { code: 'forbidden' } })

  await w.ok(ann.session, 'members.set_role', { projectId: project, userId: ming.id, role: 'use' })
  expect(await createNode(w, ming, project)).toMatchObject({ ok: true })
  w.close()
})

test('members see the member list; only the owner changes it', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  const seen = await w.ok<Listing>(ming.session, 'members.list', { projectId: project })
  expect(seen.owner).toMatchObject({ userId: ann.id, displayName: '小安' })
  expect(seen.you).toEqual({ userId: ming.id, role: 'develop' })
  for (const [name, input] of [
    ['members.add', { username: 'ann', role: 'view' }],
    ['members.set_role', { userId: ming.id, role: 'develop' }],
    ['members.remove', { userId: ming.id }],
    ['members.transfer', { userId: ming.id }],
  ] as const) {
    expect(await w.invoke(ming.session, name, { projectId: project, ...input })).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    })
  }
  w.close()
})

test('removing a person ends their access and their agents’ on the very next request', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agentSession(w.agent(ming, 'Rakazo'))
  expect(await w.ok(agent, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'use' } })

  await w.ok(ann.session, 'members.remove', { projectId: project, userId: ming.id })
  const ghost = w.unknownProjectId()
  for (const session of [ming.session, agent]) {
    expect(await w.http(session, 'projects.get', { projectId: project })).toEqual(
      await w.http(session, 'projects.get', { projectId: ghost }),
    )
  }
  expect((await w.ok<{ projects: unknown[] }>(agent, 'projects.list', {})).projects).toEqual([])

  // What ming kept from his agents outlasts his absence.
  w.letAgents(ming, project, 'private')
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  expect(await w.invoke(agent, 'projects.get', { projectId: project })).toMatchObject({ ok: false })
  w.close()
})

test('demoting a person demotes their agents on the next request', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agentSession(w.agent(ming, 'Rakazo'))
  expect(await w.ok(agent, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'develop' } })
  await w.ok(ann.session, 'members.set_role', { projectId: project, userId: ming.id, role: 'view' })
  expect(await w.ok(agent, 'projects.get', { projectId: project })).toMatchObject({ project: { role: 'view' } })
  const write = await w.invoke(agent, 'tree.create_node', {
    projectId: project,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '不該寫進去',
    reason: '測試',
  })
  expect(write).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  w.close()
})

test('a name that is not an account and a disabled account get the same answer', async () => {
  const { w, ann, project } = await sharedWorld()
  const gone = w.user('阿寶', { username: 'bao' })
  w.aina.aina.disableUser(gone.id)
  const missing = await w.http(ann.session, 'members.add', { projectId: project, username: 'nobody', role: 'view' })
  const disabled = await w.http(ann.session, 'members.add', { projectId: project, username: 'bao', role: 'view' })
  expect(disabled).toEqual(missing)
  expect(missing.status).toBe(409)
  w.close()
})

test('a person added to a project is told who added them, to which project, until they dismiss it', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  expect(await w.ok(ming.session, 'members.notices', {})).toEqual({ notices: [] })
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  const seen = await w.http(ming.session, 'members.notices', {})
  expect(JSON.parse(seen.body).value).toEqual({
    notices: [
      {
        projectId: project,
        projectName: '旅行安排',
        role: 'use',
        addedBy: { userId: ann.id, username: 'ann', displayName: '小安' },
        at: expect.any(String),
      },
    ],
  })
  expect(await w.ok(ann.session, 'members.notices', {})).toEqual({ notices: [] })
  await w.ok(ming.session, 'members.dismiss_notice', { projectId: project })
  expect(await w.ok(ming.session, 'members.notices', {})).toEqual({ notices: [] })
  await w.ok(ming.session, 'members.leave', { projectId: project })
  expect(await w.invoke(ming.session, 'projects.get', { projectId: project })).toMatchObject({ ok: false })

  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' })
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: ming.id })
  expect(await w.ok(ann.session, 'members.notices', {})).toEqual({ notices: [] })
  w.close()
})

type Candidates = { people: { userId: string; username: string; displayName: string }[]; more: boolean }
const picked = async (w: World, who: TestUser, query?: string) =>
  (await w.ok<Candidates>(who.session, 'members.candidates', query === undefined ? {} : { query })).people.map(
    (p) => p.username,
  )

test('people to pick from: those worked with most come first, then everyone else whose account is on', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  w.user('阿明', { username: 'aaron' })
  const hua = w.user('小華', { username: 'hua' })
  const gone = w.user('阿寶', { username: 'bao' })
  w.aina.aina.disableUser(gone.id)
  const second = await w.createProject(ann, '第二個')
  for (const [projectId, username] of [
    [project, 'hua'],
    [project, 'ming'],
    [second, 'ming'],
  ] as const) {
    await w.ok(ann.session, 'members.add', { projectId, username, role: 'view' })
  }
  expect(await picked(w, ann)).toEqual(['ming', 'hua', 'aaron'])
  // The names and nothing else: no email, admin mark or last use.
  expect(await w.ok(hua.session, 'members.candidates', { query: '小安' })).toEqual({
    people: [{ userId: ann.id, username: 'ann', displayName: '小安' }],
    more: false,
  })
  expect(await picked(w, ming, 'bao')).toEqual([])
  expect(await picked(w, ming, '阿寶')).toEqual([])
  w.close()
})

test('a part of a display name or a username finds anyone, and % and _ are only characters', async () => {
  const { w, ann } = await sharedWorld()
  w.user('Mina Chen', { username: 'mina.c' })
  w.user('百分之百 100%', { username: 'per_cent' })
  expect(await picked(w, ann, '小')).toEqual(['ming'])
  expect(await picked(w, ann, 'MIN')).toEqual(['mina.c', 'ming'])
  expect(await picked(w, ann, ' ｃｈｅｎ ')).toEqual(['mina.c'])
  expect(await picked(w, ann, '%')).toEqual(['per_cent'])
  expect(await picked(w, ann, '_')).toEqual(['per_cent'])
  expect(await picked(w, ann, 'ann')).toEqual([])
  w.close()
})

test('the list is capped, and a whole username is first however many others contain it', async () => {
  const { w, ann } = await sharedWorld()
  for (let i = 0; i < 31; i++) w.user(`甲${i}`, { username: `sam${i}` })
  w.user('乙', { username: 'sam' })
  const found = await w.ok<Candidates>(ann.session, 'members.candidates', { query: 'sam' })
  expect([found.people.length, found.more, found.people[0]?.username]).toEqual([30, true, 'sam'])
  w.close()
})

test('two people with one display name are each added as themselves', async () => {
  const { w, ann, project } = await sharedWorld()
  const first = w.user('阿明', { username: 'ming.a' })
  const other = w.user('阿明', { username: 'ming.b' })
  const found = await w.ok<Candidates>(ann.session, 'members.candidates', { query: '阿明' })
  expect(found.people.map((p) => p.userId).toSorted()).toEqual([first.id, other.id].toSorted())
  const listed = await w.ok<Listing>(ann.session, 'members.add', {
    projectId: project,
    username: 'ming.b',
    role: 'view',
  })
  expect(listed.members.map((m) => m.userId)).toEqual([other.id])
  w.close()
})

test('adding someone already in is refused and leaves their role alone', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  expect(
    await w.invoke(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' }),
  ).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  expect(await w.ok(ming.session, 'projects.get', { projectId: project })).toMatchObject({
    project: { role: 'develop' },
  })
  w.close()
})

test('nobody but a signed-in person can look people up', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agentSession(w.agent(ming, 'Rakazo'))
  expect(await w.invoke(agent, 'members.candidates', { query: '小' })).toMatchObject({ ok: false })
  const mcp = await w.mcp(agent)
  expect((await mcp.tools()).filter((t) => t.includes('candidate') || t.includes('member'))).toEqual([])
  await mcp.close()
  // A holder of a view link has no login, and nothing but an action of the guest page is open to them.
  const anonymous = await w.aina.http().request('http://localhost:3000/api/actions/members.candidates', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: '{}',
  })
  expect(anonymous.status).toBe(401)
  // An app runs with the rights of whoever opened it, and an automation with those of who set it up.
  const { actor } = ann.session
  if (actor.kind !== 'human') throw new Error('a person')
  const app = mintSession(
    actor,
    { kind: 'app', appId: 'nod_app' },
    {
      project: project as ProjectId,
      page: { id: 'nod_app' as NodeId, title: null },
      nodes: new Map(),
      files: false,
      preview: false,
    },
  )
  const cron = automationSession({
    triggerId: 'trg_1' as TriggerId,
    projectId: project as ProjectId,
    source: 'cron',
    person: ann.id,
  })
  for (const session of [app, cron]) {
    expect(await w.invoke(session, 'members.candidates', {})).toMatchObject({ error: { code: 'not_found' } })
  }
  w.close()
})

test('a member leaves with their agents; the owner cannot leave', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const agent = w.agentSession(w.agent(ming, 'Rakazo'))
  expect((await w.invoke(agent, 'projects.get', { projectId: project })).ok).toBe(true)
  await w.ok(ming.session, 'members.leave', { projectId: project })
  expect(await w.invoke(ming.session, 'projects.get', { projectId: project })).toMatchObject({ ok: false })
  expect(await w.invoke(agent, 'projects.get', { projectId: project })).toMatchObject({ ok: false })
  expect(await w.invoke(ann.session, 'members.leave', { projectId: project })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  w.close()
})

test('ownership moves to a member; the old owner stays as a developer', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  expect(await w.invoke(ann.session, 'members.transfer', { projectId: project, userId: ming.id })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' })
  await w.ok(ann.session, 'members.transfer', { projectId: project, userId: ming.id })
  expect(await w.ok(ming.session, 'projects.get', { projectId: project })).toMatchObject({
    project: { owner: ming.id, role: 'owner' },
  })
  const listed = await w.ok<Listing>(ming.session, 'members.list', { projectId: project })
  expect(listed.members).toEqual([expect.objectContaining({ userId: ann.id, role: 'develop' })])
  expect(
    await w.invoke(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' }),
  ).toMatchObject({ ok: false, error: { code: 'forbidden' } })
  w.close()
})

test('sharing changes are logged in the project, by whom and what', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' })
  await w.ok(ann.session, 'members.remove', { projectId: project, userId: ming.id })
  const log = await w.ok<{ changes: { kind: string; action: string; actor: { name: string }; detail: unknown }[] }>(
    ann.session,
    'history.read_changes',
    { projectId: project },
  )
  const events = log.changes.filter((c) => c.kind === 'event' && c.action.startsWith('members.'))
  expect(events.map((c) => [c.action, c.actor.name, c.detail])).toEqual([
    ['members.remove', '小安', { change: 'member_removed', userId: ming.id, name: '小明' }],
    ['members.add', '小安', { change: 'member_set', userId: ming.id, name: '小明', role: 'view' }],
  ])
  w.close()
})

test('an agent reading the log over MCP learns nothing about members or other agents; people see it all', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  const mings = w.agent(ming, '小明的私人助理')
  await w.ok(ann.session, 'members.set_role', { projectId: project, userId: ming.id, role: 'develop' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  await w.ok(w.agentSession(mings), 'projects.get', { projectId: project })
  await w.ok(ming.session, 'members.set_agent_access', { projectId: project, access: 'read' })
  await w.ok(ann.session, 'projects.rename', { projectId: project, name: '東京賞櫻' })
  const reader = w.agent(ann, 'Rakazo')
  const mcp = await w.mcp(w.agentSession(reader))
  const seen = await mcp.call('list_changes', { projectId: project })
  await mcp.close()
  expect(seen.isError).toBe(false)
  for (const secret of ['小明', ming.id, mings.id, '私人助理', 'member_', 'agent_'])
    expect(seen.text).not.toContain(secret)
  expect(seen.text).toContain('東京賞櫻')

  const people = await w.http(ming.session, 'history.read_changes', { projectId: project })
  expect(people.status).toBe(200)
  for (const shown of ['member_set', 'agent_access', '東京賞櫻']) expect(people.body).toContain(shown)
  w.close()
})

test('a view member cannot read the history (spec §11): not the log, not the restore points', async () => {
  const { w, ann, ming, project } = await sharedWorld()
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'view' })
  const point = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', { projectId: project })
  for (const [name, input] of [
    ['history.list_changes', {}],
    ['timemachine.list_restore_points', {}],
    ['timemachine.tree_at', { pointId: point.id }],
  ] as const) {
    const r = await w.http(ming.session, name, { projectId: project, ...input })
    expect([name, r.status, JSON.parse(r.body).error?.code]).toEqual([name, 403, 'forbidden'])
  }
  w.letAgents(ann, project, 'read')
  const viewer = w.agentSession(w.agent(ann, 'Rakazo'))
  const mcp = await w.mcp(viewer)
  expect(await mcp.call('list_changes', { projectId: project })).toMatchObject({ isError: true })
  await mcp.close()
  w.close()
})

test('an admin gets nothing about other people’s projects from the sharing actions', async () => {
  const { w, project } = await sharedWorld()
  const admin = w.user('管理員', { admin: true, username: 'root' })
  const ghost = w.unknownProjectId()
  for (const name of ['members.list', 'members.leave']) {
    expect(await w.http(admin.session, name, { projectId: project })).toEqual(
      await w.http(admin.session, name, { projectId: ghost }),
    )
  }
  expect(await w.ok(admin.session, 'agents.list', {})).toMatchObject({ agents: [] })
  w.close()
})

test('no sharing or agent action is an MCP tool, and agents get not_found for all of them', async () => {
  const { w, ann } = await sharedWorld()
  const sharing = actions.filter((a) => a.name.startsWith('members.') || a.name.startsWith('agents.'))
  expect(sharing.length).toBeGreaterThan(10)
  expect(sharing.filter((a) => a.mcp !== null || !a.humanOnly).map((a) => a.name)).toEqual([])
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const tools = await (await w.mcp(agent)).tools()
  expect(tools.filter((t) => /member|agent|token|grant/.test(t))).toEqual([])
  for (const a of sharing) {
    expect(await w.invoke(agent, a.name, { ...(a.example as object), reason: '探測' })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    })
  }
  w.close()
})

test("the list says whose a project is, to people and only of someone else's", async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const zhe = w.user('阿哲', { username: 'zhe' })
  const projectId = await w.createProject(ann, '旅行')
  await w.ok(ann.session, 'members.add', { projectId, username: 'zhe', role: 'use' })
  await w.ok(ann.session, 'members.set_member_agents', { projectId, allowed: true })
  const ownerIn = async (session: TestUser['session']) => {
    const { projects } = await w.ok<{ projects: { id: string; ownerName?: string }[] }>(session, 'projects.list', {})
    return projects.find((p) => p.id === projectId)
  }
  expect((await ownerIn(zhe.session))?.ownerName).toBe('小安')
  expect(await ownerIn(ann.session)).not.toHaveProperty('ownerName')
  const seenByAgent = await ownerIn(w.agentSession(w.agent(zhe, 'Momo')))
  expect(seenByAgent).toBeDefined()
  expect(seenByAgent).not.toHaveProperty('ownerName')
  w.close()
})
