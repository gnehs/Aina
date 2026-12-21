import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'

afterEach(cleanupTempDirs)

const rpc = (method: string, params: object, id = 1) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
const headers = (token: string) => ({
  authorization: `Bearer ${token}`,
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
})

test('an agent token works end to end over the production HTTP and MCP paths', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const p = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project: p, role: 'use' }] })
  const token = w.agentToken(agent)
  const app = w.aina.http()

  const http = await app.request('/api/actions/projects.get', {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ projectId: p }),
  })
  expect(http.status).toBe(200)
  expect(await http.json()).toMatchObject({ ok: true, value: { project: { id: p, role: 'use' } } })

  const init = await app.request('/mcp', {
    method: 'POST',
    headers: headers(token),
    body: rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '0' },
    }),
  })
  expect(init.status).toBe(200)
  const call = await app.request('/mcp', {
    method: 'POST',
    headers: headers(token),
    body: rpc('tools/call', { name: 'get_project', arguments: { projectId: p } }, 2),
  })
  const body = (await call.json()) as { result: { content: { text: string }[]; isError: boolean } }
  expect(body.result.isError).toBe(false)
  expect(JSON.parse(body.result.content[0]?.text ?? '')).toMatchObject({ ok: true, value: { project: { id: p } } })

  const bad = await app.request('/api/actions/projects.list', {
    method: 'POST',
    headers: headers('aina_nope'),
    body: '{}',
  })
  expect(bad.status).toBe(401)
  w.close()
})
