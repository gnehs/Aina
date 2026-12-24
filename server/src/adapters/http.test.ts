import { afterEach, expect, test } from 'bun:test'
import { issueLink } from '../auth/logins'
import { text } from '../core/text'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'
import type { StaticHandler } from './http'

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
  const agent = w.agent(ann, 'Rakazo')
  const token = w.agentToken(agent)
  const app = w.aina.http()
  const base = 'http://localhost:3000'

  const http = await app.request(`${base}/api/actions/projects.get`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ projectId: p }),
  })
  expect(http.status).toBe(200)
  expect(await http.json()).toMatchObject({ ok: true, value: { project: { id: p, role: 'develop' } } })

  const init = await app.request(`${base}/mcp`, {
    method: 'POST',
    headers: headers(token),
    body: rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '0' },
    }),
  })
  expect(init.status).toBe(200)
  const { result } = (await init.json()) as { result: { instructions: string } }
  expect(result.instructions).toBe(text.skills.instructions)
  // Claude Code cuts what runs past this, and the end is what names the skills.
  expect(result.instructions.length).toBeLessThan(4096)
  const call = await app.request(`${base}/mcp`, {
    method: 'POST',
    headers: headers(token),
    body: rpc('tools/call', { name: 'get_project', arguments: { projectId: p } }, 2),
  })
  const body = (await call.json()) as { result: { content: { text: string }[]; isError: boolean } }
  expect(body.result.isError).toBe(false)
  expect(JSON.parse(body.result.content[0]?.text ?? '')).toMatchObject({ ok: true, value: { project: { id: p } } })

  const bad = await app.request(`${base}/api/actions/projects.list`, {
    method: 'POST',
    headers: headers('aina_nope'),
    body: '{}',
  })
  expect(bad.status).toBe(401)
  w.close()
})

/** Other services send here, and name no site. What it takes goes by the secret in its path. */
const webhook = '/hooks/:id/:secret'

test('every route that can change state refuses a browser from another site, or one that names no site', async () => {
  const w = createWorld()
  w.user('管理員', { admin: true, username: 'root' })
  const app = w.aina.http({ origins: ['http://aina.test'] })
  const writes = [
    ...new Set(app.routes.filter((r) => r.method !== 'GET' && r.path !== '*' && r.path !== '/*').map((r) => r.path)),
  ]
  expect(writes).toContain('/auth/password')
  expect(writes).toContain('/auth/setup/:token')
  expect(writes).toContain('/auth/invite/:token')
  expect(writes).toContain('/auth/reset/:token')
  expect(writes).toContain('/auth/login/:token')
  expect(writes).toContain('/auth/sso/start')
  // An agent or a tool without a token yet is no browser and names no site. No cookie is read or set there.
  const forAgents = ['/api/connect', '/api/connect/token', '/oauth/register', '/mcp']
  expect(writes).toEqual(expect.arrayContaining(forAgents))
  expect(writes).toContain(webhook)
  for (const path of writes.filter((path) => path !== webhook)) {
    for (const origin of ['https://evil.example', 'null', ...(forAgents.includes(path) ? [] : [undefined])]) {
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

test('a webhook goes by the secret in its address alone: a login that comes along changes nothing', async () => {
  const w = createWorld()
  const cookie = `aina_login=${w.login(w.user('小安').id)}`
  const app = w.aina.http({ origins: ['http://aina.test'] })
  const send = (headers: Record<string, string>) =>
    app.request('http://aina.test/hooks/trg_01JEXAMPLE0000000000000000/nope', { method: 'POST', headers, body: '{}' })
  for (const res of [await send({}), await send({ cookie, origin: 'http://aina.test' })]) {
    expect([res.status, await res.json()]).toEqual([404, { ok: false }])
    expect(res.headers.get('set-cookie')).toBeNull()
  }
  w.close()
})

test('a first-admin form posted from another site creates nobody and sets no cookie', async () => {
  const w = createWorld()
  const link = w.aina.setupLink('http://aina.test') ?? ''
  const res = await w.aina.http({ origins: ['http://aina.test'] }).request(link, {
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
  const app = w.aina.http({ origins: ['http://aina.test'] })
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

/** A request as a browser sends it: Host and Origin both name the address it opened. */
const opened = (app: ReturnType<World['aina']['http']>, at: string, path: string, init: RequestInit = {}) => {
  const url = new URL(path, at)
  const headers = new Headers(init.headers)
  headers.set('host', url.host)
  if (init.method === 'POST') headers.set('origin', url.origin)
  return app.request(url.href, { ...init, headers })
}
const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }

test('without AINA_ORIGIN, a name rebound to this machine reads and writes nothing; localhost on the port works', async () => {
  const w = createWorld()
  const ann = w.user('小安', { username: 'ann' })
  const app = w.aina.http()
  const link = `/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`
  for (const [path, init] of [
    ['/', {}],
    ['/auth/methods', {}],
    [link, {}],
    ['/api/actions/account.me', post],
    ['/auth/password', { ...post, body: JSON.stringify({ username: 'ann', password: 'x'.repeat(12) }) }],
    [link, { method: 'POST' }],
  ] as const) {
    for (const at of [
      'http://evil.example',
      'http://evil.example:3000',
      'http://192.168.1.10:3000',
      'http://localhost:4000',
    ]) {
      const res = await opened(app, at, path, init)
      expect([at, path, res.status]).toEqual([at, path, 403])
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(await res.text()).toContain('AINA_ORIGIN')
    }
  }
  expect(w.aina.aina.loginsOf(ann.id)).toHaveLength(1)
  for (const at of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    expect([at, (await opened(app, at, '/auth/methods')).status]).toEqual([at, 200])
  }
  const redeemed = await opened(app, 'http://localhost:3000', link, { method: 'POST' })
  expect(redeemed.status).toBe(303)
  expect(await (await opened(app, 'http://evil.example', '/healthz')).text()).toBe('ok')
  w.close()
})

test('with AINA_ORIGIN, only the hosts it names are served', async () => {
  const w = createWorld(undefined, { origins: ['https://aina.example', 'http://192.168.1.10:3000'] })
  const app = w.aina.http()
  for (const at of ['https://aina.example', 'http://192.168.1.10:3000']) {
    expect([at, (await opened(app, at, '/auth/methods')).status]).toEqual([at, 200])
    expect([at, (await opened(app, at, '/api/actions/account.me', post)).status]).toEqual([at, 401])
  }
  for (const at of [
    'http://evil.example',
    'http://localhost:3000',
    'http://192.168.1.10:8080',
    'https://aina.example.evil',
  ]) {
    const res = await opened(app, at, '/auth/methods')
    expect([at, res.status]).toEqual([at, 403])
    expect(await res.text()).toContain('https://aina.example')
  }
  // Behind a proxy the Host is what counts; a forwarded host never stands in for it.
  const forwarded = await app.request('http://127.0.0.1:3000/auth/methods', {
    headers: { host: '127.0.0.1:3000', 'x-forwarded-host': 'aina.example' },
  })
  expect(forwarded.status).toBe(403)
  expect((await opened(app, 'http://127.0.0.1:3000', '/healthz')).status).toBe(200)
  w.close()
})

/** What the answer lets its page frame. */
const framedBy = (res: Response) =>
  res.headers
    .get('content-security-policy')
    ?.match(/frame-src ([^;]+)/)?.[1]
    ?.split(' ')
const page = { staticFiles: [async (c: Parameters<StaticHandler>[0]) => c.html('<p>app</p>')] }

test('each address Aina is opened at frames its own apps and files, and names no other host', async () => {
  const w = createWorld()
  const origins = [
    'https://aina.example',
    'http://192.0.2.77:8096',
    'http://nas.lan',
    'http://nas.lan:8443',
    'https://both.example',
    'http://both.example',
    'http://[2001:db8::7]:3000',
  ]
  const app = w.aina.http({ origins, ...page })
  // As behind a proxy that speaks plain HTTP to Aina: only the Host says which address was opened.
  const at = (host: string, path: string) => app.request(`http://server.invalid${path}`, { headers: { host } })
  for (const [host, sites] of [
    ['aina.example', ['https://aina.example']],
    ['aina.example:443', ['https://aina.example']],
    ['192.0.2.77:8096', ['http://192.0.2.77:8096']],
    // A proxy may leave the port out of the Host, so every address of the same name is listed.
    ['nas.lan', ['http://nas.lan', 'http://nas.lan:8443']],
    ['nas.lan:8443', ['http://nas.lan', 'http://nas.lan:8443']],
    ['both.example', ['https://both.example', 'http://both.example']],
    // A policy cannot name an IPv6 address.
    ['[2001:db8::7]:3000', []],
  ] as const) {
    const [home, shared] = [await at(host, '/'), await at(host, '/share')]
    expect([host, home.status, shared.status]).toEqual([host, 200, 200])
    const own = sites.flatMap((s) => [`${s}/app/`, `${s}/api/files/content/`])
    expect([host, framedBy(home)]).toEqual([host, own.length ? own : ["'none'"]])
    const links = sites.map((s) => `${s}/api/shared/`)
    expect([host, framedBy(shared)]).toEqual([host, links.length ? links : ["'none'"]])
    // One cache in front of all of them must not hand the page of one to another.
    expect(home.headers.get('vary')).toContain('Host')
  }
  w.close()
})

test('no answer tells someone who is not logged in where else Aina is open', async () => {
  const w = createWorld()
  w.user('管理員', { admin: true })
  const origins = ['https://aina.example', 'http://192.0.2.77:8096', 'http://nas-internal.lan']
  const app = w.aina.http({ origins, ...page })
  const routes = app.routes.filter((r) => r.path !== '*' && r.path !== '/*')
  const asked = routes.flatMap((r) => {
    const path = r.path.replace(/\/\*$/, '/x').replaceAll(/:\w+(\{[^}]*\})?/g, 'x')
    return (r.method === 'ALL' ? ['GET', 'POST'] : [r.method]).map((method) => [method, path] as const)
  })
  const more = ['/', '/share', '/app/nope/', '/app/_aina/page.css', '/app/_aina/frame.js', '/p/x/n/y']
  expect(asked.map(([, path]) => path)).toEqual(expect.arrayContaining(['/auth/methods', '/api/shared/open', '/mcp']))
  const answers = new Map<string, number>()
  for (const [method, path] of [...asked, ...more.map((path) => ['GET', path] as const)]) {
    for (const at of ['https://aina.example', 'http://192.0.2.77:8096', 'http://other.example']) {
      const host = new URL(at).host
      const headers = { host, origin: at, 'content-type': 'application/json' }
      const res = await app.request(
        at + path,
        method === 'GET' ? { headers: { host } } : { method, headers, body: '{}' },
      )
      answers.set(`${method} ${at}${path}`, res.status)
      const others = origins.filter((o) => o !== at).map((o) => new URL(o).hostname)
      const inHeaders = JSON.stringify([...res.headers])
      expect([at, method, path, others.filter((name) => inHeaders.includes(name))]).toEqual([at, method, path, []])
      // Whoever comes by a name Aina does not know is sent to the first address, in words.
      const kept = at === 'http://other.example' ? others.slice(1) : others
      const body = await res.text()
      expect([at, method, path, kept.filter((name) => body.includes(name))]).toEqual([at, method, path, []])
    }
  }
  expect(Object.fromEntries(answers)).toMatchObject({
    'GET https://aina.example/': 200,
    'GET https://aina.example/share': 200,
    'GET https://aina.example/healthz': 200,
    'GET https://aina.example/mcp': 401,
    'GET http://other.example/healthz': 200,
    'GET http://other.example/': 403,
    'GET http://other.example/mcp': 403,
  })
  w.close()
})
