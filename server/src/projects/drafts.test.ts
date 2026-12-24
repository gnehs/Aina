import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

type Project = { id: string; name: string; lifecycle: string; icon: string | null; createdByAgent: string | null }

async function draftWorld() {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const agentFacts = w.agent(ann, 'Rakazo')
  const agent = w.agentSession(agentFacts)
  return { w, ann, agent, agentId: agentFacts.id }
}

test('an agent’s project is a draft owned by its person, with the reason it gave', async () => {
  const { w, ann, agent, agentId } = await draftWorld()
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '把討論變成專案' })
  expect(draft).toMatchObject({ lifecycle: 'draft', createdByAgent: agentId })
  const listed = await w.ok<{ projects: (Project & { draft: unknown })[] }>(ann.session, 'projects.list', {})
  expect(listed.projects.find((p) => p.id === draft.id)).toMatchObject({
    lifecycle: 'draft',
    role: 'owner',
    draft: { agentName: 'Rakazo', reason: '把討論變成專案' },
  })
  w.close()
})

test('an agent is shown similar projects it can see before it makes a new one, and never ones it cannot', async () => {
  const { w, ann, agent } = await draftWorld()
  const seen = await w.createProject(ann, '東京旅行')
  w.letAgents(ann, await w.createProject(ann, '東京旅遊'), 'private')
  const refused = await w.invoke(agent, 'projects.create', { name: '東京旅程', reason: '整理行程' })
  expect(refused).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
  const message = refused.ok ? '' : refused.error.message
  expect(message).toContain(`「東京旅行」（${seen}）`)
  expect(message).not.toContain('東京旅遊')
  expect(
    await w.invoke(agent, 'projects.create', { name: '東京旅程', reason: '整理行程', ignoreSimilar: true }),
  ).toMatchObject({ ok: true })
  w.close()
})

test('an agent renaming its draft gets the same similar-projects check as creating one', async () => {
  const { w, ann, agent } = await draftWorld()
  const seen = await w.createProject(ann, '東京旅行')
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '整理行程' })
  const mcp = await w.mcp(agent)
  expect(
    await mcp.call('rename_project', { projectId: draft.id, name: '京都行程表', reason: '只和自己相似' }),
  ).toMatchObject({ isError: false })
  const refused = await mcp.call('rename_project', { projectId: draft.id, name: '東京旅程', reason: '改名' })
  expect(refused.isError).toBe(true)
  expect(refused.text).toContain(`「東京旅行」（${seen}）`)
  expect(refused.text).not.toContain(draft.id)
  expect(w.aina.aina.project(draft.id as never)?.name).toBe('京都行程表')
  const kept = await mcp.call('rename_project', {
    projectId: draft.id,
    name: '東京旅程',
    reason: '改名',
    ignoreSimilar: true,
  })
  expect(kept.isError).toBe(false)
  expect(w.aina.aina.project(draft.id as never)?.name).toBe('東京旅程')
  await mcp.close()
  w.close()
})

test('one agent has at most five drafts open; the sixth is refused with an explanation', async () => {
  const { w, ann, agent } = await draftWorld()
  for (const name of ['甲案', '乙案', '丙案', '丁案', '戊案']) {
    await w.ok(agent, 'projects.create', { name, reason: '測試', ignoreSimilar: true })
  }
  const sixth = await w.invoke(agent, 'projects.create', { name: '己案', reason: '測試', ignoreSimilar: true })
  expect(sixth).toMatchObject({
    ok: false,
    error: { code: 'not_allowed', message: expect.stringContaining('5 個草稿') },
  })
  // Neither the limit nor anything else says that a draft it made is there and kept from it now.
  const { projects } = await w.ok<{ projects: Project[] }>(agent, 'projects.list', {})
  w.letAgents(ann, projects[0]?.id as never, 'private')
  expect((await w.invoke(agent, 'projects.create', { name: '庚案', reason: '測試', ignoreSimilar: true })).ok).toBe(
    true,
  )
  w.close()
})

test('the owner editing a draft keeps it; the owner only reading it does not', async () => {
  const { w, ann, agent } = await draftWorld()
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '測試' })
  await w.ok(ann.session, 'projects.get', { projectId: draft.id })
  await w.ok(agent, 'tree.create_node', {
    projectId: draft.id,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: 'Agent 寫的',
    reason: '測試',
  })
  expect(w.aina.aina.project(draft.id as never)?.lifecycle).toBe('draft')
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: draft.id })
  await w.ok(ann.session, 'tree.create_node', {
    projectId: draft.id,
    basis,
    parentId: null,
    kind: 'doc',
    title: '我寫的',
  })
  expect(w.aina.aina.project(draft.id as never)?.lifecycle).toBe('active')
  w.close()
})

test('sharing a draft keeps it', async () => {
  const { w, ann, agent } = await draftWorld()
  w.user('小明', { username: 'ming' })
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '測試' })
  await w.ok(ann.session, 'members.add', { projectId: draft.id, username: 'ming', role: 'view' })
  expect(w.aina.aina.project(draft.id as never)?.lifecycle).toBe('active')
  w.close()
})

test('an agent retires only the draft it created', async () => {
  const { w, ann, agent } = await draftWorld()
  const other = w.agentSession(w.agent(ann, '另一個'))
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '測試' })
  expect(await w.invoke(other, 'projects.retire_draft', { projectId: draft.id, reason: '試' })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed' },
  })
  expect(await w.ok(agent, 'projects.retire_draft', { projectId: draft.id, reason: '不需要了' })).toMatchObject({
    lifecycle: 'retired',
  })
  w.close()
})

test('every agent of the owner renames a project and changes its icon, draft or active, with its reason on record', async () => {
  const { w, ann, agent } = await draftWorld()
  const other = w.agentSession(w.agent(ann, '另一個'))
  const draft = await w.ok<Project>(agent, 'projects.create', { name: '京都行程', reason: '測試' })
  const made = await w.createProject(ann, '旅行安排')
  expect(await w.ok(other, 'projects.rename', { projectId: draft.id, name: '京都五日', reason: '草稿' })).toMatchObject(
    {
      name: '京都五日',
      lifecycle: 'draft',
    },
  )
  expect(await w.ok(other, 'projects.set_icon', { projectId: made, icon: 'suitcase', reason: '好認' })).toMatchObject({
    icon: 'suitcase',
    lifecycle: 'active',
  })
  expect(await w.ok(agent, 'projects.rename', { projectId: made, name: '東京賞櫻', reason: '更清楚' })).toMatchObject({
    name: '東京賞櫻',
  })
  const { changes } = await w.ok<{ changes: unknown[] }>(ann.session, 'history.list_changes', { projectId: made })
  expect(changes).toContainEqual(
    expect.objectContaining({
      reason: '更清楚',
      detail: { change: 'renamed', from: '旅行安排', to: '東京賞櫻' },
    }),
  )
  w.close()
})

test('the history people see lists a project renamed or given another icon, by a person or an agent, with the edits', async () => {
  const { w, ann, agent } = await draftWorld()
  w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann, '旅行安排')
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'use' })
  await w.ok(ann.session, 'projects.set_icon', { projectId: project, icon: 'suitcase' })
  await w.ok(agent, 'projects.rename', { projectId: project, name: '東京賞櫻', reason: '更清楚' })
  type Listed = { changes: { detail: { change: string } | null; actor: { kind: string }; reason: string | null }[] }
  const { changes } = await w.ok<Listed>(ann.session, 'history.recent', { projectId: project })
  // Not the other things that are no edit, such as the project made or a member added.
  expect(changes.map((c) => [c.detail?.change, c.actor.kind, c.reason])).toEqual([
    ['renamed', 'agent', '更清楚'],
    ['icon', 'human', null],
  ])
  w.close()
})

test('a developer member, their agent, and an owner’s agent without write access change neither name nor icon', async () => {
  const { w, ann } = await draftWorld()
  const project = await w.createProject(ann, '旅行安排')
  const ming = w.user('小明', { username: 'ming' })
  w.grant(ming, project, 'develop', ann)
  await w.ok(ann.session, 'members.set_member_agents', { projectId: project, allowed: true })
  const readOnly = w.agent(ann, '只讀')
  w.letAgent(readOnly, project, 'read')
  const keptOut = w.agent(ann, '私人')
  w.letAgent(keptOut, project, 'private')
  const unlisted = w.agent(ann, '部分')
  await w.ok(ann.session, 'agents.set_scope', { agentId: unlisted.id, scope: 'listed' })
  w.letAgent(unlisted, project, 'private')
  const writer = w.agentSession(w.agent(ann, '可以寫入'))

  const refusedBoth = async (session: typeof writer, code: string) => {
    for (const [name, input] of [
      ['projects.rename', { name: '偷改' }],
      ['projects.set_icon', { icon: 'suitcase' }],
    ] as const) {
      expect(await w.invoke(session, name, { projectId: project, ...input, reason: '試' })).toMatchObject({
        ok: false,
        error: { code },
      })
    }
  }
  await refusedBoth(ming.session, 'not_allowed')
  await refusedBoth(w.agentSession(w.agent(ming, '小明的夥伴')), 'not_allowed')
  await refusedBoth(w.agentSession(readOnly), 'forbidden')
  await refusedBoth(w.agentSession(keptOut), 'not_found')
  await refusedBoth(w.agentSession(unlisted), 'not_found')
  w.letAgents(ann, project, 'read')
  await refusedBoth(writer, 'forbidden')
  w.letAgents(ann, project, 'private')
  await refusedBoth(writer, 'not_found')
  w.letAgents(ann, project, 'write')
  await w.ok(ann.session, 'projects.retire', { projectId: project })
  await refusedBoth(writer, 'read_only')
  expect(w.aina.aina.project(project)).toMatchObject({ name: '旅行安排', icon: null })
  w.close()
})

test('an owner’s agent that renames a project gains nothing else the owner can do with it', async () => {
  const { w, ann, agent } = await draftWorld()
  w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann, '旅行安排')
  for (const [name, input] of [
    ['projects.retire', {}],
    ['projects.delete', { name: '旅行安排' }],
    ['projects.retire_draft', {}],
    ['members.add', { username: 'ming', role: 'view' }],
    ['members.set_agent_access', { access: 'write' }],
  ] as const) {
    expect((await w.invoke(agent, name, { projectId: project, ...input, reason: '試' })).ok).toBe(false)
  }
  expect(w.aina.aina.project(project)?.lifecycle).toBe('active')
  w.close()
})

test('only the owner renames a project or changes its icon; a developer member cannot', async () => {
  const { w, ann } = await draftWorld()
  const ming = w.user('小明', { username: 'ming' })
  const project = await w.createProject(ann, '旅行安排')
  await w.ok(ann.session, 'members.add', { projectId: project, username: 'ming', role: 'develop' })
  expect(await w.ok(ann.session, 'projects.set_icon', { projectId: project, icon: 'suitcase' })).toMatchObject({
    icon: 'suitcase',
  })
  expect(await w.ok(ann.session, 'projects.rename', { projectId: project, name: '東京賞櫻' })).toMatchObject({
    name: '東京賞櫻',
  })
  expect(await w.ok(ming.session, 'projects.get', { projectId: project })).toMatchObject({
    project: { name: '東京賞櫻', icon: 'suitcase' },
  })
  for (const [name, input] of [
    ['projects.rename', { name: '偷改' }],
    ['projects.set_icon', { icon: null }],
  ] as const) {
    expect(await w.invoke(ming.session, name, { projectId: project, ...input })).toMatchObject({
      ok: false,
      error: { code: 'not_allowed' },
    })
  }
  w.close()
})
