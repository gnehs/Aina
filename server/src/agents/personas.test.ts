import { afterEach, expect, test } from 'bun:test'
import { personaPolicy } from '../actions/personas'
import { mintSession, type Session } from '../core/actor'
import { scopeOf } from '../core/apps'
import type { NodeId } from '../core/ids'
import { writePng } from '../core/png'
import { text } from '../core/text'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

afterEach(cleanupTempDirs)

type Change = {
  actor: { name: string; persona?: { id: string; name: string }; image?: string }
  groupId: string
}
type Personas = { agents: { id: string; personas: { id: string; name: string; image?: string }[] }[] }

const reason = '測試'

async function setup() {
  const w = createWorld()
  const ann = w.user('小安')
  const ming = w.user('小明')
  const project = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo')
  const session = w.agentSession(agent)
  const introduce = (name: string, as_: Session = session) =>
    w.ok<{ id: string; name: string; next: string }>(as_, 'account.introduce', { name, reason })
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
  const add = async (who: Session, title: string, more: object = {}) =>
    w.invoke(who, 'tree.create_node', {
      projectId: project,
      basis: await basis(),
      parentId: null,
      kind: 'doc',
      title,
      reason,
      ...more,
    })
  const changes = async () =>
    (await w.ok<{ changes: Change[] }>(ann.session, 'history.read_changes', { projectId: project })).changes
  const listed = async () => (await w.ok<Personas>(ann.session, 'agents.list', {})).agents[0]?.personas ?? []
  return { w, ann, ming, project, agent, session, introduce, basis, add, changes, listed }
}

const asRefused = (message: string) => ({ ok: false, error: { code: 'invalid', issues: [{ path: 'as', message }] } })

test('`as` is for agents, for a registered name, and asked for once a connection has names', async () => {
  const { w, ann, project, session, introduce, add, changes } = await setup()
  // A connection with no personas is as it was.
  expect(await add(session, '沒有名字')).toMatchObject({ ok: true })
  expect((await changes())[0]?.actor).not.toHaveProperty('persona')
  // Alone on the connection: told to leave the name out, not to register one.
  expect(await add(session, 'x', { as: '絲揪' })).toMatchObject(asRefused(text.personas.unknown('絲揪', [])))
  expect(text.personas.unknown('絲揪', [])).toContain('拿掉 as 再送一次')
  expect(text.personas.unknown('絲揪', ['記帳'])).not.toContain('拿掉 as')

  await introduce('絲揪')
  expect(await add(session, 'x')).toMatchObject(asRefused(text.personas.required(['絲揪'])))
  expect(await add(session, 'x', { as: '記帳絲揪' })).toMatchObject(
    asRefused(text.personas.unknown('記帳絲揪', ['絲揪'])),
  )
  expect(await add(ann.session, 'x', { as: '絲揪' })).toMatchObject(asRefused(text.personas.agentsOnly))
  expect(await add(session, '有名字', { as: '絲揪' })).toMatchObject({ ok: true })
  expect((await changes())[0]?.actor).toMatchObject({ name: 'Rakazo', persona: { name: '絲揪' } })
  // Reading takes none.
  expect(await w.invoke(session, 'projects.get', { projectId: project, as: '絲揪' })).toMatchObject({
    error: { code: 'invalid' },
  })
  // What cannot be seen is still not there, whatever name came with it.
  expect(
    await w.invoke(session, 'tree.create_node', {
      projectId: w.unknownProjectId(),
      as: '誰',
      reason,
    }),
  ).toMatchObject({ error: { code: 'not_found' } })
  w.close()
})

test('a write through an app has nowhere to say a name, and is not asked for one', async () => {
  const { w, ann, project, session, introduce, basis } = await setup()
  const { id } = await w.ok<{ id: NodeId }>(ann.session, 'tree.create_node', {
    projectId: project,
    basis: await basis(),
    parentId: null,
    kind: 'doc',
    title: '小工具',
  })
  await introduce('絲揪')
  const page = { id, title: '小工具' }
  const app = scopeOf(project, page, { read: [], write: [id], files: false, sites: [] }, false)
  const through = mintSession(session.actor, { kind: 'app', appId: id }, app)
  const upload = { projectId: project, name: 'a.txt', size: 1, reason }
  expect(await w.invoke(through, 'files.start_own_upload', upload)).toMatchObject({ ok: true })
  w.close()
})

test('two personas writing one after another are two runs of work, under names that stay', async () => {
  const { w, ann, session, introduce, add, changes } = await setup()
  const one = await introduce('絲揪')
  await introduce('記帳絲揪')
  await add(session, '一', { as: '絲揪' })
  await add(session, '二', { as: '絲揪' })
  await add(session, '三', { as: '記帳絲揪' })
  const [third, second, first] = await changes()
  expect(second?.groupId).toBe(first?.groupId)
  expect(third?.groupId).not.toBe(second?.groupId)

  await w.ok(ann.session, 'agents.remove_persona', { personaId: one.id })
  expect((await changes())[2]?.actor.persona).toEqual({ id: one.id, name: '絲揪' })
  // It may come back, and is then a new one.
  expect((await introduce('絲揪')).id).not.toBe(one.id)
  w.close()
})

test('a name is registered once, fifty to a connection at most', async () => {
  const { w, session, introduce, listed } = await setup()
  const first = await introduce('絲揪')
  expect(await introduce('  絲揪 ')).toEqual(first)
  const mcp = await w.mcp(session)
  const again = await mcp.call('introduce', { name: '絲揪', reason })
  expect([again.isError, again.text.includes('as: \\"絲揪\\"')]).toEqual([false, true])
  await mcp.close()
  for (let i = 1; i < personaPolicy.maxPerAgent; i++) await introduce(`第 ${i} 號`)
  expect(await w.invoke(session, 'account.introduce', { name: '多一個', reason })).toMatchObject({
    ok: false,
    error: { code: 'not_allowed', message: text.personas.full(personaPolicy.maxPerAgent) },
  })
  expect(await introduce('絲揪')).toEqual(first)
  expect(await listed()).toHaveLength(50)
  w.close()
})

test('nobody else sees, uses or removes my personas', async () => {
  const { w, ann, ming, introduce, add } = await setup()
  const mine = await introduce('絲揪')
  const other = w.agentSession(w.agent(ann, 'Claude'))
  await introduce('旅行絲揪', other)
  expect(await add(other, 'x', { as: '絲揪' })).toMatchObject(asRefused(text.personas.unknown('絲揪', ['旅行絲揪'])))
  expect((await w.ok<Personas>(ming.session, 'agents.list', {})).agents).toEqual([])
  for (const action of ['agents.remove_persona', 'agents.remove_persona_avatar']) {
    expect(await w.invoke(ming.session, action, { personaId: mine.id })).toMatchObject({ error: { code: 'not_found' } })
  }
  expect(await w.invoke(other, 'agents.remove_persona', { personaId: mine.id })).toMatchObject({
    error: { code: 'not_found' },
  })
  expect(w.aina.aina.personas.get(mine.id as never)).not.toBeNull()
  w.close()
})

const colour = (w: World) => w.aina.aina.db.all<{ hash: string }>('SELECT hash FROM avatars')
/** Asks for a one-time address and sends the picture there. */
async function send(w: World, session: Session, picture: Uint8Array, who: object) {
  const asked = { image: 'upload', reason, ...who }
  const { url } = await w.ok<{ url: string }>(session, 'account.set_agent_avatar', asked)
  const res = await w.aina.http().request(url, { method: 'PUT', body: new Uint8Array(picture) })
  return { status: res.status, body: await res.text() }
}
const square = writePng(256, new Uint8Array(256 * 256 * 4).fill(200))

test('each persona has its own picture, which goes with the connection', async () => {
  const { w, ann, project, agent, session, introduce, add, changes, listed } = await setup()
  const files = filesClient(w, ann, project)
  const set = async (who: object) => (await send(w, session, square, who)).status
  expect(await set({})).toBe(200)
  const own = w.aina.aina.avatars.seenBy(ann.id).get(agent.id)
  await introduce('絲揪')
  await introduce('記帳絲揪')
  // From the first name on, leaving the name out does not fall back to the connection's own.
  const unnamed = await w.invoke(session, 'account.set_agent_avatar', { image: 'upload', reason })
  expect(unnamed).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'as' }] } })
  expect(await set({ as: '絲揪' })).toBe(200)
  expect(w.aina.aina.avatars.seenBy(ann.id).get(agent.id)).toBe(own)
  expect(colour(w)).toHaveLength(2)

  const [one, other] = (await listed()).toSorted((a, b) => (a.name < b.name ? -1 : 1)).reverse()
  const pictured = [one, other].find((p) => p?.name === '絲揪')
  expect(pictured?.image).toStartWith(`/api/avatars/${pictured?.id}/`)
  expect((await files.request(pictured?.image ?? '')).status).toBe(200)
  // Without one of its own it is not given the connection's.
  expect([one, other].find((p) => p?.name === '記帳絲揪')).not.toHaveProperty('image')
  await add(session, 'x', { as: '記帳絲揪' })
  expect((await changes())[0]?.actor).not.toHaveProperty('image')
  await add(session, 'y', { as: '絲揪' })
  expect((await changes())[0]?.actor.image).toBe(pictured?.image as string)

  await w.ok(ann.session, 'agents.remove_persona_avatar', { personaId: pictured?.id })
  expect(colour(w)).toHaveLength(1)
  await set({ as: '絲揪' })
  await w.ok(ann.session, 'agents.revoke', { agentId: agent.id })
  expect(colour(w)).toEqual([])
  expect(w.aina.aina.db.all('SELECT id FROM personas')).toEqual([])
  w.close()
})

test('a persona can set the connection’s own picture, which is nobody else’s', async () => {
  const { w, ann, agent, session, introduce } = await setup()
  const other = w.agent(ann, 'Other')
  const { id } = await introduce('絲揪')
  const pictured = () => [...w.aina.aina.avatars.seenBy(ann.id).keys()].sort()
  const connection = { as: '絲揪', connection: true }
  expect((await send(w, session, square, connection)).status).toBe(200)
  expect(pictured()).toEqual([agent.id])
  expect((await send(w, session, square, { as: '絲揪' })).status).toBe(200)
  expect(pictured()).toEqual([agent.id, id].sort())
  await w.ok(session, 'account.set_agent_avatar', { image: null, reason, ...connection })
  expect(pictured()).toEqual([id])

  // Who did it is still asked for, and a connection without names needs neither.
  const unnamed = await w.invoke(session, 'account.set_agent_avatar', { image: 'upload', connection: true, reason })
  expect(unnamed).toMatchObject({ ok: false, error: { code: 'invalid', issues: [{ path: 'as' }] } })
  expect((await send(w, w.agentSession(other), square, { connection: true })).status).toBe(200)
  expect(pictured()).toEqual([id, other.id].sort())
  w.close()
})

test('a client with an older list of tools sends true as text, and is understood where only a boolean fits', async () => {
  const { w, session, introduce, project, basis } = await setup()
  await introduce('絲揪')
  const mcp = await w.mcp(session)
  const own = { as: '絲揪', reason }
  const set = (connection: unknown) => mcp.call('set_avatar', { ...own, image: null, connection })
  expect((await set('true')).isError).toBe(false)
  // `false` is not something `connection` takes, and no other text stands for `true`.
  for (const sent of ['false', 'True', '1', 1]) expect((await set(sent)).isError).toBe(true)

  const create = async (title: string, more: object = {}) =>
    mcp.call('create_node', {
      ...own,
      projectId: project,
      basis: await basis(),
      parentId: null,
      kind: 'doc',
      title,
      ...more,
    })
  const titles = async () => (await mcp.call('get_project', { projectId: project })).text
  expect((await create('只是試試', { dry_run: 'true' })).isError).toBe(false)
  expect(await titles()).not.toContain('只是試試')
  expect((await create('true', { dry_run: 'false' })).isError).toBe(false)
  expect(await titles()).toContain('"title":"true"')
  w.close()
})

test('new names are no way past the limit on changing pictures', async () => {
  const { w, session, introduce } = await setup()
  const nothing = new Uint8Array(1)
  const tries: string[] = []
  for (let i = 0; i < 7; i++) {
    await introduce(`${i}`)
    for (let n = 0; n < 10; n++) {
      tries.push((await send(w, session, nothing, { as: `${i}` })).body)
    }
  }
  const unreadable = tries.filter((t) => t.includes(text.avatars.unreadable.format))
  expect([unreadable.length, tries.length]).toEqual([60, 70])
  w.close()
})

test('a file sent by an upload link is listed under the persona that asked for the link', async () => {
  const { w, ann, project, session, introduce, changes } = await setup()
  await introduce('絲揪')
  const { url } = await w.ok<{ url: string }>(session, 'files.upload_url', {
    projectId: project,
    name: 'a.txt',
    as: '絲揪',
    reason,
  })
  const sent = await filesClient(w, ann, project).curl(url, { method: 'PUT', body: 'hello' })
  expect(sent.status).toBe(200)
  expect((await changes())[0]?.actor).toMatchObject({ persona: { name: '絲揪' } })
  w.close()
})
