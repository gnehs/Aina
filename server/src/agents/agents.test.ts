import { afterEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { agentSessionFromToken } from '../auth/session'
import { issueAgentToken } from '../auth/tokens'
import type { Session } from '../core/actor'
import type { AgentId, ProjectId } from '../core/ids'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Listing = {
  mcpUrl: string
  agents: {
    id: string
    name: string
    canCreateProjects: boolean
    canBrowse: boolean
    tokens: {
      id: string
      name: string | null
      projects: 'all' | { id: string; name: string | null }[]
      expiresAt: string | null
      lastUsedAt: string | null
      lastUsedFrom: string | null
    }[]
  }[]
}
type Issued = { tokenId: string; token: string; mcpUrl: string }

const asAgent = (w: World, token: string): Session | null => agentSessionFromToken(w.aina.aina, token, { kind: 'mcp' })

async function agentWorld() {
  const w = createWorld(undefined, { origins: ['https://aina.example'] })
  const ann = w.user('小安', { username: 'ann' })
  const travel = await w.createProject(ann, '旅行安排')
  const money = await w.createProject(ann, '資產管理')
  const { id } = await w.ok<{ id: string }>(ann.session, 'agents.create', { name: 'Rakazo' })
  return { w, ann, travel, money, agentId: id }
}

const issue = (w: World, u: TestUser, input: Record<string, unknown>) =>
  w.ok<Issued>(u.session, 'agents.issue_token', { name: null, expiresAt: null, ...input })

/** A token of the kind that could once be made, for some projects only. Those already out stay as they are. */
const madeForSome = (w: World, agentId: string, projects: ProjectId[]) =>
  issueAgentToken(w.aina.aina, agentId as AgentId, { name: '筆電', projects })

test('a token already made for one project works there and nowhere else, and no new one is made', async () => {
  const { w, ann, travel, money, agentId } = await agentWorld()
  expect((await issue(w, ann, { agentId })).mcpUrl).toBe('https://aina.example/mcp')
  expect(
    await w.invoke(ann.session, 'agents.issue_token', { agentId, name: null, projects: [travel], expiresAt: null }),
  ).toMatchObject({ error: { code: 'invalid' } })

  const agent = asAgent(w, madeForSome(w, agentId, [travel]).token)
  if (!agent) throw new Error('token did not authenticate')
  expect(await w.ok(agent, 'projects.get', { projectId: travel })).toMatchObject({ project: { role: 'develop' } })
  expect(await w.http(agent, 'projects.get', { projectId: money })).toEqual(
    await w.http(agent, 'projects.get', { projectId: w.unknownProjectId() }),
  )

  const listed = await w.ok<Listing>(ann.session, 'agents.list', {})
  expect(listed.agents).toEqual([
    expect.objectContaining({
      id: agentId,
      name: 'Rakazo',
      canCreateProjects: true,
      canBrowse: true,
      tokens: expect.arrayContaining([
        expect.objectContaining({ name: '筆電', projects: [{ id: travel, name: '旅行安排' }] }),
      ]),
    }),
  ])
  w.close()
})

test('the token secret is shown once and stored nowhere: not in aina.db, logs, or any listing', async () => {
  const { w, ann, travel, agentId } = await agentWorld()
  const issued = await issue(w, ann, { agentId })
  const agent = asAgent(w, issued.token)
  if (!agent) throw new Error('token did not authenticate')
  await w.ok(agent, 'tree.create_node', {
    projectId: travel,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '行程',
    reason: '整理行程',
  })
  expect(JSON.stringify(await w.ok(ann.session, 'agents.list', {}))).not.toContain(issued.token)
  expect(JSON.stringify(await w.ok(ann.session, 'history.read_changes', { projectId: travel }))).not.toContain(
    issued.token,
  )
  w.close()
  const secret = Buffer.from(issued.token)
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
  for (const file of files(w.dir))
    expect({ file, found: readFileSync(file).includes(secret) }).toEqual({ file, found: false })
})

test('nobody touches another person’s agent', async () => {
  const { w, ann, agentId } = await agentWorld()
  const ming = w.user('小明', { username: 'ming' })
  const shared = await w.createProject(ann, '共用')
  await w.ok(ann.session, 'members.add', { projectId: shared, username: 'ming', role: 'develop' })
  for (const [name, input] of [
    ['agents.issue_token', { agentId, name: null, expiresAt: null }],
    ['agents.update', { agentId, name: 'x', canCreateProjects: true, canBrowse: true }],
    ['agents.revoke', { agentId }],
  ] as const) {
    expect([name, await w.invoke(ming.session, name, input)]).toMatchObject([name, { error: { code: 'not_found' } }])
  }
  w.close()
})

test('revoking a token or the agent refuses its very next call', async () => {
  const { w, ann, agentId } = await agentWorld()
  const first = await issue(w, ann, { agentId })
  const second = await issue(w, ann, { agentId })
  expect(asAgent(w, first.token)).not.toBeNull()
  await w.ok(ann.session, 'agents.revoke_token', { tokenId: first.tokenId })
  expect(asAgent(w, first.token)).toBeNull()
  expect(asAgent(w, second.token)).not.toBeNull()
  await w.ok(ann.session, 'agents.revoke', { agentId })
  expect(asAgent(w, second.token)).toBeNull()
  expect(await w.ok(ann.session, 'agents.list', {})).toMatchObject({ agents: [] })
  expect(await w.invoke(ann.session, 'agents.revoke_token', { tokenId: second.tokenId })).toMatchObject({
    ok: false,
    error: { code: 'not_found' },
  })
  w.close()
})

test('a token expires at its time; a past or malformed expiry is refused when issuing', async () => {
  const { w, ann, agentId } = await agentWorld()
  for (const expiresAt of ['2001-01-01T00:00:00Z', '下週']) {
    expect(await w.invoke(ann.session, 'agents.issue_token', { agentId, name: null, expiresAt })).toMatchObject({
      ok: false,
      error: { code: 'invalid', issues: [{ path: 'expiresAt' }] },
    })
  }
  const soon = new Date(Date.now() + 60_000).toISOString()
  const issued = await issue(w, ann, { agentId, expiresAt: soon })
  expect(asAgent(w, issued.token)).not.toBeNull()
  expect(agentSessionFromToken(w.aina.aina, issued.token, { kind: 'mcp' }, new Date(Date.now() + 120_000))).toBeNull()
  w.close()
})

test('the token list says when and from where each token was last used', async () => {
  const { w, ann, agentId } = await agentWorld()
  const issued = await issue(w, ann, { agentId })
  const app = w.aina.http()
  const request = new Request('https://aina.example/api/actions/projects.list', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${issued.token}`,
      'content-type': 'application/json',
      'user-agent': 'claude-code/2.1 (cli)',
    },
    body: '{}',
  })
  w.aina.rememberClientIp(request, '203.0.113.5')
  expect((await app.fetch(request)).status).toBe(200)
  const listed = await w.ok<Listing>(ann.session, 'agents.list', {})
  expect(listed.agents[0]?.tokens[0]).toMatchObject({ lastUsedFrom: 'API · 203.0.113.5 · claude-code/2.1' })
  expect(listed.agents[0]?.tokens[0]?.lastUsedAt).toEqual(expect.any(String))
  w.close()
})

test('an agent’s change shows which agent of whose, with its reason marked as its own claim', async () => {
  const { w, ann, travel, agentId } = await agentWorld()
  const agent = asAgent(w, (await issue(w, ann, { agentId })).token)
  if (!agent) throw new Error('token did not authenticate')
  await w.ok(agent, 'tree.create_node', {
    projectId: travel,
    basis: 0,
    parentId: null,
    kind: 'doc',
    title: '行程',
    reason: '把討論整理成行程',
  })
  const log = await w.ok<{ changes: { actor: unknown; reason: string; reasonIsClaim: boolean; via: unknown }[] }>(
    ann.session,
    'history.read_changes',
    { projectId: travel },
  )
  expect(log.changes[0]).toMatchObject({
    actor: { kind: 'agent', agentId, name: 'Rakazo', onBehalfOf: { userId: ann.id, name: '小安' } },
    reason: '把討論整理成行程',
    reasonIsClaim: true,
    via: { kind: 'mcp' },
  })
  w.close()
})
