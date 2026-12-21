import { afterEach, expect, test } from 'bun:test'
import { issueLink } from '../auth/logins'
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

test('every route that can change state refuses a browser from another site, or one that names no site', async () => {
  const w = createWorld()
  w.user('管理員', { admin: true, username: 'root' })
  const app = w.aina.http()
  const writes = [
    ...new Set(app.routes.filter((r) => r.method !== 'GET' && r.path !== '*' && r.path !== '/*').map((r) => r.path)),
  ]
  expect(writes).toContain('/auth/password')
  expect(writes).toContain('/auth/setup/:token')
  expect(writes).toContain('/auth/invite/:token')
  expect(writes).toContain('/auth/reset/:token')
  expect(writes).toContain('/auth/login/:token')
  for (const path of writes) {
    for (const origin of ['https://evil.example', 'null', undefined]) {
      const res = await app.request(`http://aina.test${path.replaceAll(/:\w+/g, 'x')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) },
        body: 'username=root&displayName=x&password=0123456789&timezone=UTC',
      })
      expect([path, origin, res.status]).toEqual([path, origin, 403])
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(await res.json()).toMatchObject({ ok: false, error: { code: 'bad_origin' } })
    }
  }
  w.close()
})

test('a first-admin form posted from another site creates nobody and sets no cookie', async () => {
  const w = createWorld()
  const link = w.aina.setupLink('http://aina.test') ?? ''
  const res = await w.aina.http().request(link, {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
    body: new URLSearchParams({ username: 'root', displayName: '管理員', timezone: 'UTC' }),
  })
  expect(res.status).toBe(403)
  expect(res.headers.get('set-cookie')).toBeNull()
  expect(w.aina.aina.userCount()).toBe(0)
  w.close()
})

test('every answer carries the security headers, and no page runs or styles anything inline', async () => {
  const w = createWorld()
  const ann = w.user('小安')
  const app = w.aina.http()
  const setup = new URL(w.aina.setupLink('http://aina.test') ?? 'http://aina.test/auth/setup/x').pathname
  const login = `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`
  for (const path of [setup, login, '/auth/reset/nope', '/auth/invite/nope', '/auth/methods', '/healthz']) {
    const res = await app.request(`http://aina.test${path}`)
    const csp = res.headers.get('content-security-policy') ?? ''
    expect([path, csp]).toEqual([path, expect.stringContaining("frame-ancestors 'none'")])
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain('unsafe-inline')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('same-origin')
    const body = await res.text()
    expect(body).not.toMatch(/<style|<script>|<script(?![^>]*\ssrc=)|\sstyle=|\son[a-z]+=/)
  }
  const script = await app.request('http://aina.test/auth/page.js')
  expect(script.headers.get('content-type')).toContain('text/javascript')
  const style = await app.request('http://aina.test/auth/page.css')
  expect(style.headers.get('content-type')).toContain('text/css')

  const redeemed = await app.request(`http://aina.test${login}`, {
    method: 'POST',
    headers: { origin: 'http://aina.test' },
  })
  expect(redeemed.status).toBe(303)
  expect(redeemed.headers.get('referrer-policy')).toBe('no-referrer')
  w.close()
})
