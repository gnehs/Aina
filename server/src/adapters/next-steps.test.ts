import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Session } from '../core/actor'
import { createNode, overview } from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)
// The app is built for real.
setDefaultTimeout(30_000)

const office = 'https://aina.example.com'
const home = 'http://nas.example:3000'

async function twoAddresses() {
  const w = createWorld(undefined, { origins: [office, home] })
  const ann = w.user('小安')
  const agent = w.agentSession(w.agent(ann, 'Rakazo'))
  const app = w.aina.http({ authenticate: () => agent })
  /** A tool called over MCP by an agent that reaches Aina at `site`. */
  const call = async <T>(site: string, name: string, args: object): Promise<T> => {
    const res = await app.request(`${site}/mcp`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer t',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } }
    const said = result.content[0]?.text ?? ''
    if (result.isError) throw new Error(said)
    return JSON.parse(said).value as T
  }
  return { w, ann, agent, call }
}

type Made = { id: string; url?: string; next?: string }

test('an agent’s draft comes with the address where its person turns it on, at the address the agent used', async () => {
  const { w, ann, agent, call } = await twoAddresses()
  const made = await call<Made>(home, 'create_project', { name: '京都行程', reason: '整理行程' })
  expect(made.url).toBe(`${home}/p/${made.id}?draft`)
  const tools = await (await w.mcp(agent)).tools()
  for (const tool of ['get_project', 'create_node']) {
    expect(made.next).toContain(tool)
    expect(tools).toContain(tool)
  }
  // Turning it on stays a person's: the agent is offered no tool for it.
  expect(tools).not.toContain('activate_project')
  const own = await w.ok<Made>(ann.session, 'projects.create', { name: '讀書' })
  expect([own.url, own.next]).toEqual([undefined, undefined])
  w.close()
})

test('a version its person has to put live comes with an address that names the version, and looking there changes nothing', async () => {
  const { w, ann, call } = await twoAddresses()
  const draft = await call<Made>(office, 'create_project', { name: '書單', reason: '做 APP' })
  const projectId = draft.id as never
  const agent: Session = w.agentSession(w.agent(ann, '幫手'))
  const nodeId = await createNode(w, agent, projectId, 'app', '書單')
  await overview(w, agent, projectId, nodeId)
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId, on: false })
  const asked = await call<{ url: string; next: string; number: number }>(office, 'publish_app', {
    projectId,
    nodeId,
    note: '第一版',
    reason: '做好了',
  })
  expect(asked.url).toBe(`${office}/p/${projectId}/n/${nodeId}?ask=${asked.number}`)
  expect(asked.next).toContain('上線')

  const state = async () => ({
    lifecycle: w.aina.aina.project(projectId)?.lifecycle,
    basis: (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis,
    app: await overview(w, ann.session, projectId, nodeId),
  })
  const before = await state()
  // What the two pages ask for as they open.
  await w.ok(ann.session, 'projects.list', {})
  await w.ok(ann.session, 'members.list', { projectId })
  await overview(w, ann.session, projectId, nodeId)
  expect(await state()).toEqual(before)
  expect(before).toMatchObject({
    lifecycle: 'draft',
    app: { live: null, versions: [{ requested: { note: '第一版' } }] },
  })
  w.close()
})
