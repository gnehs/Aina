import { afterEach, describe, expect, test } from 'bun:test'
import { createConnections } from '../auth/connect'
import { createLimits, loginLimits } from '../auth/limits'
import { connectWords } from '../core/connect-words'
import { type Language, languages } from '../core/languages'
import { inLanguage } from '../core/speaking'
import { connectPrompt, text } from '../core/text'
import { type Browser, browser, site } from '../testing/browser'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code'

type Asked = { device_code: string; user_code: string; verification_uri_complete: string }
type Answer = { access_token?: string; mcp_url?: string; error?: string; error_description?: string }

/** The agent's side, which is curl: no Origin, no cookies. */
function agentAt(w: World, ip = '198.51.100.7', opts: Parameters<typeof browser>[1] = {}) {
  const b = browser(w, { ip, ...opts })
  const post = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    b.app.request(
      `${opts?.origins?.[0] ?? site}${path}`,
      { method: 'POST', headers: { ...opts?.headers, ...headers }, body: new URLSearchParams(fields) },
      { requestIP: () => ({ address: ip }) },
    )
  const ask = (fields: { name?: string; system?: string } = {}) =>
    post('/api/connect', { name: '絲揪', system: 'Rakazo', ...fields })
  return {
    post,
    send: (path: string, body: string, type: string) =>
      b.app.request(`${site}${path}`, { method: 'POST', headers: { 'content-type': type }, body }),
    ask,
    asked: async (fields: { name?: string; system?: string } = {}) => (await (await ask(fields)).json()) as Asked,
    async collect(secret: string): Promise<Answer> {
      const res = await post('/api/connect/token', { grant_type: deviceGrant, device_code: secret })
      return (await res.json()) as Answer
    },
    bearer: (token: string, action: string, input: unknown = {}) =>
      b.app.request(`${site}/api/actions/${action}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }),
  }
}

/** A person's own browser, logged in. */
function personAt(w: World, user: TestUser): Browser {
  const b = browser(w, { ip: '192.0.2.10' })
  b.cookie = `aina_login=${w.login(user.id)}`
  return b
}

type Decision = {
  agent?: { agentId: string } | { name: string; projects?: unknown }
  expiresAt?: string | null
}
const approve = (b: Browser, code: string, decision: Decision = {}) =>
  b.action('agents.approve_connection', {
    code,
    agent: { name: '絲揪', projects: 'all' },
    expiresAt: null,
    ...decision,
  })

async function connectWorld(dir?: string) {
  let at = Date.parse('2026-12-22T00:00:00Z')
  const w = createWorld(dir, { now: () => new Date(at) })
  const ann = w.user('小安', { username: 'ann' })
  const travel = await w.createProject(ann, '旅行安排')
  const money = await w.createProject(ann, '資產管理')
  return { w, ann, travel, money, agent: agentAt(w), web: personAt(w, ann), wait: (ms: number) => (at += ms) }
}

type Listed = {
  agents: {
    id: string
    name: string
    system: string | null
    canCreateProjects: boolean
    canBrowse: boolean
    tokens: { name: string; expiresAt: string | null }[]
  }[]
}
const agentsOf = async (w: World, user: TestUser) => (await w.ok<Listed>(user.session, 'agents.list', {})).agents

const second = 1000
const minute = 60 * second

test('an agent asks, its person approves in the browser, and the token reaches every project of theirs but the private ones', async () => {
  const { w, ann, travel, money, agent, web } = await connectWorld()
  const res = await agent.ask()
  expect(res.status).toBe(200)
  expect(res.headers.get('cache-control')).toBe('no-store')
  const asked = (await res.json()) as Asked
  expect(asked).toMatchObject({ verification_uri: `${site}/connect`, expires_in: 600, interval: 5 })
  expect(asked.user_code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/)
  expect(asked.verification_uri_complete).toBe(`${site}/connect/${asked.user_code}`)

  expect(await agent.collect(asked.device_code)).toMatchObject({ error: 'authorization_pending' })
  const opened = await (await web.action('agents.open_connection', { code: asked.user_code })).json()
  expect(opened).toMatchObject({
    ok: true,
    value: { name: '絲揪', system: 'Rakazo', code: asked.user_code, ip: '198.51.100.7', stage: 'waiting', agent: null },
  })

  await w.ok(ann.session, 'members.set_agent_access', { projectId: money, access: 'private' })
  const approved = await approve(web, asked.user_code, {
    expiresAt: '2099-01-01T00:00:00.000Z',
  })
  expect(await approved.json()).toMatchObject({
    ok: true,
    value: { stage: 'approved', agent: { name: '絲揪', owner: { id: ann.id } } },
  })
  expect(await agentsOf(w, ann)).toMatchObject([
    {
      name: '絲揪',
      system: 'Rakazo',
      canCreateProjects: true,
      canBrowse: true,
      tokens: [],
    },
  ])

  const got = await agent.collect(asked.device_code)
  expect(got).toMatchObject({ token_type: 'Bearer', mcp_url: `${site}/mcp` })
  const token = got.access_token ?? ''
  expect((await agent.bearer(token, 'projects.get', { projectId: travel })).status).toBe(200)
  expect((await agent.bearer(token, 'projects.get', { projectId: money })).status).toBe(404)
  const [mine] = await agentsOf(w, ann)
  expect(mine?.tokens).toMatchObject([{ name: 'Rakazo', expiresAt: '2099-01-01T00:00:00.000Z' }])
  const after = await (await web.action('agents.open_connection', { code: asked.user_code })).json()
  expect(after).toMatchObject({ value: { stage: 'connected', agent: { id: mine?.id } } })
  w.close()
})

describe('a request someone else made: the link by itself gives nothing', () => {
  test('without logging in, the code opens nothing and decides nothing', async () => {
    const { w, agent } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const stranger = browser(w)
    for (const [action, input] of [
      ['agents.open_connection', { code }],
      ['agents.refuse_connection', { code }],
    ] as const) {
      expect((await stranger.action(action, input)).status).toBe(401)
    }
    expect((await approve(stranger, code)).status).toBe(401)
    w.close()
  })

  test('someone who saw the link can only give away what is theirs', async () => {
    const { w, ann, agent } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    const eve = personAt(w, w.user('路人'))
    expect((await approve(eve, code)).status).toBe(200)
    expect(await agentsOf(w, ann)).toEqual([])
    const token = (await agent.collect(secret)).access_token ?? ''
    const seen = await (await agent.bearer(token, 'projects.list')).json()
    expect(seen).toMatchObject({ ok: true, value: { projects: [] } })
    w.close()
  })

  test('the code is not in any answer the agent gets later, and the secret is in nothing the person sees', async () => {
    const { w, agent, web } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    expect(await (await web.action('agents.open_connection', { code })).text()).not.toContain(secret)
    expect(await (await approve(web, code)).text()).not.toContain(secret)
    w.close()
  })
})

describe('a link that got out', () => {
  test('a request is over after ten minutes, for the person and for the agent', async () => {
    const { w, agent, web, wait } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    wait(10 * minute - second)
    expect((await web.action('agents.open_connection', { code })).status).toBe(200)
    wait(second)
    expect((await web.action('agents.open_connection', { code })).status).toBe(404)
    expect((await approve(web, code)).status).toBe(404)
    expect(await agent.collect(secret)).toMatchObject({ error: 'expired_token' })
    w.close()
  })

  test('approved but not picked up in time: no token was ever made', async () => {
    const { w, ann, agent, web, wait } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    await approve(web, code)
    wait(10 * minute)
    expect(await agent.collect(secret)).toMatchObject({ error: 'expired_token' })
    expect(await agentsOf(w, ann)).toMatchObject([{ name: '絲揪', tokens: [] }])
    w.close()
  })

  test('of two people approving at the same moment the first decides, and the second finds nothing', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const bob = w.user('阿寶')
    const { user_code: code } = await agent.asked()
    const both = await Promise.all([approve(web, code), approve(personAt(w, bob), code)])
    expect(both.map((r) => r.status)).toEqual([200, 404])
    expect((await agentsOf(w, ann)).length).toBe(1)
    expect(await agentsOf(w, bob)).toEqual([])
    // Pressed twice by the same person: still one agent.
    expect((await approve(web, code)).status).toBe(200)
    expect((await agentsOf(w, ann)).length).toBe(1)
    w.close()
  })

  test('refused is final, and the agent is told', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    expect((await web.action('agents.refuse_connection', { code })).status).toBe(200)
    expect(await agent.collect(secret)).toMatchObject({ error: 'access_denied' })
    expect((await approve(web, code)).status).toBe(404)
    expect(await agentsOf(w, ann)).toEqual([])
    w.close()
  })

  test('codes that lead nowhere are limited per person; the right one costs nothing', async () => {
    const { w, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    for (let i = 0; i < 30; i++) expect((await web.action('agents.open_connection', { code })).status).toBe(200)
    const tries: number[] = []
    for (let i = 0; i < 12; i++) tries.push((await web.action('agents.open_connection', { code: 'BBBB-BBBB' })).status)
    expect(tries).toEqual([...Array(10).fill(404), 409, 409])
    // Not even the right one now, so guessing faster gains nothing. Someone else is not held up.
    expect((await web.action('agents.open_connection', { code })).status).toBe(409)
    const bob = personAt(w, w.user('阿寶'))
    expect((await bob.action('agents.open_connection', { code })).status).toBe(200)
    w.close()
  })

  test('the code may be typed in small letters, without the dash, with spaces', async () => {
    const { w, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const typed = ` ${code.toLowerCase().replace('-', ' ')} `
    expect((await web.action('agents.open_connection', { code: typed })).status).toBe(200)
    w.close()
  })
})

describe('what an agent says about itself', () => {
  const refused = [
    ['blank', '   '],
    ['only invisible', '\u200b\u2060'],
    ['line break', '絲\n揪'],
    ['control character', '絲\u0007揪'],
    ['turns the text around', 'Rakazo\u202eedualC'],
    ['isolates', '\u2067Claude\u2069'],
    ['zero width', 'Clau\u200bde'],
    ['tag characters', 'Claude\u{e0041}'],
    ['joiner outside an emoji', 'Clau\u200dde'],
    ['too long', '長'.repeat(65)],
  ] as const
  for (const [why, value] of refused) {
    test(`is refused when it is ${why}`, async () => {
      const { w, agent } = await connectWorld()
      for (const field of ['name', 'system']) {
        const res = await agent.ask({ [field]: value })
        expect(res.status).toBe(400)
        const answer = (await res.json()) as Answer
        expect(answer.error).toBe('invalid_request')
        expect(answer.error_description).toContain(field)
      }
      w.close()
    })
  }

  test('is kept as written otherwise, emoji and other scripts included', async () => {
    const { w, agent, web } = await connectWorld()
    for (const name of ['絲揪', '👩‍💻 小幫手', '❤️ Bot', "O'Brien <b>", 'مساعد', 'Ａgent']) {
      const { user_code: code } = await agent.asked({ name })
      const opened = await (await web.action('agents.open_connection', { code })).json()
      expect(opened).toMatchObject({ value: { name } })
    }
    w.close()
  })

  test('the person can give another name, held to the same rule', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const bad = await approve(web, code, { agent: { name: 'a\u202eb', projects: 'all' } })
    expect(bad.status).toBe(422)
    await approve(web, code, { agent: { name: '小秘書', projects: 'all' } })
    expect(await agentsOf(w, ann)).toMatchObject([{ name: '小秘書', system: 'Rakazo' }])
    w.close()
  })
})

describe('many requests', () => {
  test('one source is slowed after ten, and no other source is', async () => {
    const { w } = await connectWorld()
    const loud = agentAt(w, '203.0.113.9')
    const statuses = await Promise.all(Array.from({ length: 40 }, async () => (await loud.ask()).status))
    expect(statuses.filter((s) => s === 200).length).toBe(10)
    const res = await loud.ask()
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await agentAt(w, '203.0.113.10').ask()).status).toBe(200)
    w.close()
  })

  test('one IPv6 network is one source, however many addresses it uses', async () => {
    const { w } = await connectWorld()
    const from = async (ip: string) => (await agentAt(w, ip).ask()).status
    const same = await Promise.all(Array.from({ length: 12 }, (_, i) => from(`2001:db8:1:2::${i.toString(16)}`)))
    expect(same.filter((s) => s === 429).length).toBe(2)
    expect(await from('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(429)
    expect(await from('2001:db8:1:3::1')).toBe(200)
    w.close()
  })

  test('the source is read through the declared proxy, and never from a header nobody vouches for', async () => {
    const { w, web } = await connectWorld()
    const through = (client: string) =>
      agentAt(w, '10.0.0.1', {
        trustedProxies: { kind: 'hops', hops: 1 },
        headers: { 'x-forwarded-for': client },
      })
    const { user_code: code } = await through('203.0.113.50').asked()
    expect(await (await web.action('agents.open_connection', { code })).json()).toMatchObject({
      value: { ip: '203.0.113.50' },
    })
    const undeclared = agentAt(w, '10.0.0.1', { headers: { 'x-forwarded-for': '203.0.113.51' } })
    const { user_code: other } = await undeclared.asked()
    expect(await (await web.action('agents.open_connection', { code: other })).json()).toMatchObject({
      value: { ip: null },
    })
    w.close()
  })

  test('only so many are kept, and what goes is from whoever has the most', async () => {
    const w = createWorld()
    const ann = w.user('小安')
    const plenty = { size: 1e6, refillMs: 1 }
    const limits = createLimits({
      ...loginLimits,
      device: plenty,
      account: plenty,
      address: plenty,
      signedIn: plenty,
      passkey: plenty,
      sso: plenty,
      connect: plenty,
      connectShared: plenty,
      connectCode: plenty,
    })
    const c = createConnections(w.aina.aina, { limits, now: () => new Date() })
    const claim = { name: '絲揪', system: 'Rakazo' }
    const mine = c.request(claim, '192.0.2.1')
    const flood = Array.from({ length: 5000 }, () => c.request(claim, '203.0.113.9'))
    if (!mine.ok) throw new Error('refused')
    expect(c.desk.look(ann.id, mine.code)).toMatchObject({ stage: 'waiting' })
    const alive = flood.filter((r) => r.ok && c.collect(r.secret).kind !== 'gone')
    expect(alive.length).toBe(999)
    w.close()
  })

  test('a body that is no form is answered like one with nothing in it', async () => {
    const { w, agent } = await connectWorld()
    for (const type of ['multipart/form-data', 'multipart/form-data; boundary=x', 'application/json', 'text/plain']) {
      for (const path of ['/api/connect', '/api/connect/token']) {
        const res = await agent.send(path, '{"name":"x"', type)
        expect([type, path, res.status]).toEqual([type, path, 400])
      }
    }
    w.close()
  })

  test('a body larger than the form needs is refused unread', async () => {
    const { w, agent } = await connectWorld()
    const big = { name: 'a'.repeat(8000), system: 'x', grant_type: deviceGrant, device_code: 'x' }
    expect((await agent.post('/api/connect', big)).status).toBe(413)
    expect((await agent.post('/api/connect/token', big)).status).toBe(413)
    w.close()
  })

  test('asking how it stands too often is answered with slow_down until the agent keeps the distance', async () => {
    const { w, agent, wait } = await connectWorld()
    const { device_code: secret } = await agent.asked()
    const ask = async () => (await agent.collect(secret)).error
    expect(await ask()).toBe('authorization_pending')
    wait(4 * second)
    expect(await ask()).toBe('slow_down')
    wait(6 * second)
    expect(await ask()).toBe('slow_down')
    wait(15 * second)
    expect(await ask()).toBe('authorization_pending')
    w.close()
  })
})

describe('the token', () => {
  test('is handed over once; asking again gets nothing and ends the first one', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    await approve(web, code)
    const token = (await agent.collect(secret)).access_token ?? ''
    expect((await agent.bearer(token, 'projects.list')).status).toBe(200)
    const again = await agent.collect(secret)
    expect(again.error).toBe('invalid_grant')
    expect(JSON.stringify(again)).not.toContain('aina_')
    expect((await agent.bearer(token, 'projects.list')).status).toBe(401)
    expect(await agentsOf(w, ann)).toMatchObject([{ tokens: [] }])
    w.close()
  })

  test('goes only to whoever holds the secret, never for the code', async () => {
    const { w, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    await approve(web, code)
    expect(await agent.collect(code)).toMatchObject({ error: 'expired_token' })
    const wrongGrant = await agent.post('/api/connect/token', { grant_type: 'password', device_code: 'x' })
    expect(await wrongGrant.json()).toMatchObject({ error: 'unsupported_grant_type' })
    w.close()
  })

  test('neither the secret nor the token is on disk', async () => {
    const dir = tempDir('aina-connect')
    const { w, agent, web } = await connectWorld(dir)
    const { user_code: code, device_code: secret } = await agent.asked()
    await approve(web, code)
    const token = (await agent.collect(secret)).access_token ?? 'none'
    w.close()
    for (const path of new Bun.Glob('**/*').scanSync({ cwd: dir, dot: true })) {
      const bytes = Buffer.from(await Bun.file(`${dir}/${path}`).arrayBuffer())
      for (const kept of [secret, token, code]) expect([path, bytes.includes(kept)]).toEqual([path, false])
    }
  })

  test('after a restart the agent is told to ask again, and can be connected to the one already made', async () => {
    const { w, ann, travel, agent, web } = await connectWorld()
    const first = await agent.asked()
    await approve(web, first.user_code)
    w.reopen()
    const back = agentAt(w)
    expect(await back.collect(first.device_code)).toMatchObject({ error: 'expired_token' })
    const [made] = await agentsOf(w, ann)
    expect(made?.tokens).toEqual([])
    const again = await back.asked()
    await approve(personAt(w, ann), again.user_code, { agent: { agentId: made?.id ?? '' } })
    const token = (await back.collect(again.device_code)).access_token ?? ''
    expect((await back.bearer(token, 'projects.get', { projectId: travel })).status).toBe(200)
    expect((await agentsOf(w, ann)).length).toBe(1)
    w.close()
  })

  test('is not made once the person is disabled or has taken the agent back', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const one = await agent.asked()
    const two = await agent.asked()
    await approve(web, one.user_code)
    const [made] = await agentsOf(w, ann)
    await w.ok(ann.session, 'agents.revoke', { agentId: made?.id })
    expect(await agent.collect(one.device_code)).toMatchObject({ error: 'access_denied' })
    await approve(web, two.user_code)
    w.aina.aina.disableUser(ann.id)
    expect(await agent.collect(two.device_code)).toMatchObject({ error: 'access_denied' })
    w.aina.aina.enableUser(ann.id)
    expect(await agent.collect(two.device_code)).toMatchObject({ error: 'access_denied' })
    w.close()
  })

  test('an expiry in the past is refused before anything is made', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    expect((await approve(web, code, { expiresAt: '2020-01-01T00:00:00Z' })).status).toBe(422)
    expect(await agentsOf(w, ann)).toEqual([])
    w.close()
  })
})

describe('only a person at their browser approves', () => {
  test('an agent’s token opens, approves and refuses nothing, and has no tool for it', async () => {
    const { w, ann, agent } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const own = w.agent(ann, 'Rakazo')
    const token = w.agentToken(own)
    const absent = await (await agent.bearer(token, 'no.such_action')).text()
    for (const action of ['agents.open_connection', 'agents.approve_connection', 'agents.refuse_connection']) {
      const input = { code, agent: { agentId: own.id }, expiresAt: null }
      expect(await (await agent.bearer(token, action, input)).text()).toBe(absent)
    }
    const mcp = await w.mcp(w.agentSession(own))
    expect((await mcp.tools()).filter((t) => t.includes('connection'))).toEqual([])
    await mcp.close()
    w.close()
  })

  test('another site cannot approve with the person’s cookie, or send requests from their browser', async () => {
    const { w, ann, agent, web } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const input = { code, agent: { name: '絲揪', projects: 'all' }, expiresAt: null }
    for (const headers of [{ origin: 'https://evil.example' }, {}] as Record<string, string>[]) {
      expect((await web.action('agents.approve_connection', input, headers)).status).toBe(403)
    }
    const fromPage = await agent.post('/api/connect', { name: 'x', system: 'y' }, { origin: 'https://evil.example' })
    expect(fromPage.status).toBe(403)
    expect(await agentsOf(w, ann)).toEqual([])
    w.close()
  })

  test('a web page an agent made cannot call any of it', async () => {
    const { w } = await connectWorld()
    for (const a of w.aina.registry.actions.filter((a) => a.name.endsWith('_connection'))) {
      expect([a.name, a.humanOnly, a.mcp, 'app' in a && a.app ? 'app' : null]).toEqual([a.name, true, null, null])
    }
    w.close()
  })

  test('no other site may put the page in a frame', async () => {
    const { w } = await connectWorld()
    const res = await browser(w).open('/connect/WDJB-MJHT')
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    w.close()
  })
})

describe('the projects chosen on the confirm page', () => {
  const some = (projects: unknown) => ({ agent: { name: '絲揪', projects } })

  test('are all the agent has from the moment it exists, either way of connecting', async () => {
    const { w, ann, agent, web, travel, money } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    expect((await approve(web, code, some([travel]))).status).toBe(200)
    // Before any token was picked up, the agent is already kept to them.
    expect(await agentsOf(w, ann)).toMatchObject([
      { projectScope: 'listed', projects: [{ projectId: travel, access: 'write' }] },
    ])
    const token = (await agent.collect(secret)).access_token ?? ''
    expect((await agent.bearer(token, 'projects.get', { projectId: travel })).status).toBe(200)
    expect((await agent.bearer(token, 'projects.get', { projectId: money })).status).toBe(404)
    w.close()
  })

  test('must be ones the person sees: otherwise no agent is made and the request still waits', async () => {
    const { w, ann, agent, web, travel } = await connectWorld()
    const theirs = await w.createProject(w.user('阿寶'), '別人的')
    const { user_code: code, device_code: secret } = await agent.asked()
    const kept = await approve(web, code, some([travel, theirs]))
    const none = await approve(web, code, some([travel, w.unknownProjectId()]))
    expect([kept.status, await kept.text()]).toEqual([404, await none.text()])
    expect(await agentsOf(w, ann)).toEqual([])
    expect(await agent.collect(secret)).toMatchObject({ error: 'authorization_pending' })
    w.close()
  })

  test('are not asked for an agent connected again, which keeps its own', async () => {
    const { w, ann, agent, web, travel, money } = await connectWorld()
    const mine = w.agent(ann, '絲揪')
    await w.ok(ann.session, 'agents.set_scope', { agentId: mine.id, scope: 'listed' })
    await w.ok(ann.session, 'agents.set_project_access', { agentId: mine.id, projectId: money, access: 'private' })
    const { user_code: code } = await agent.asked()
    const widened = await approve(web, code, { agent: { agentId: mine.id, projects: 'all' } as { agentId: string } })
    expect(widened.status).toBe(422)
    expect((await approve(web, code, { agent: { agentId: mine.id } })).status).toBe(200)
    expect(await agentsOf(w, ann)).toMatchObject([
      { projectScope: 'listed', projects: expect.arrayContaining([{ projectId: travel, access: 'write' }]) },
    ])
    w.close()
  })
})

describe('who is connected', () => {
  test('an agent I have keeps its name and settings, gets the new system, and nobody else’s can be named', async () => {
    const { w, ann, web, travel, agent } = await connectWorld()
    const { user_code: code } = await agent.asked()
    const mine = w.agent(ann, '絲揪')
    const kept = { name: '絲揪', canCreateProjects: false, canBrowse: false }
    w.aina.aina.updateAgent(mine.id, kept)
    await w.ok(ann.session, 'members.set_agent_access', { projectId: travel, access: 'private' })
    const theirs = w.agent(w.user('阿寶'), '別人的')
    expect((await approve(web, code, { agent: { agentId: theirs.id } })).status).toBe(404)
    await approve(web, code, { agent: { agentId: mine.id } })
    expect(await agentsOf(w, ann)).toMatchObject([{ id: mine.id, system: 'Rakazo', ...kept }])
    expect(await w.invoke(w.agentSession(mine), 'projects.get', { projectId: travel })).toMatchObject({ ok: false })
    w.close()
  })

  test('the project’s record names the agent with its system', async () => {
    const { w, ann, agent, web, travel } = await connectWorld()
    const { user_code: code, device_code: secret } = await agent.asked()
    await approve(web, code)
    const token = (await agent.collect(secret)).access_token ?? ''
    const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: travel })
    const made = await agent.bearer(token, 'tree.create_node', {
      ...{ projectId: travel, basis, parentId: null, kind: 'doc', title: '行程' },
      reason: '測試',
    })
    expect(made.status).toBe(200)
    expect(await w.ok(ann.session, 'history.read_changes', { projectId: travel })).toMatchObject({
      changes: expect.arrayContaining([
        expect.objectContaining({ actor: expect.objectContaining({ name: '絲揪', system: 'Rakazo' }) }),
      ]),
    })
    w.close()
  })
})

describe('/connect.md', () => {
  test('names the address it was read at, over HTTPS when Aina is opened both ways', async () => {
    const w = createWorld()
    const origins = ['http://192.0.2.5:3000', 'http://aina.example.com', 'https://aina.example.com']
    const app = w.aina.http({ origins })
    const read = async (host: string) => {
      const res = await app.request('http://server.invalid/connect.md', { headers: { host } })
      return { status: res.status, type: res.headers.get('content-type'), body: await res.text() }
    }
    const lan = await read('192.0.2.5:3000')
    expect(lan.type).toBe('text/markdown; charset=utf-8')
    expect(lan.body).toContain('http://192.0.2.5:3000/api/connect')
    expect(lan.body).toContain('http://192.0.2.5:3000/mcp')
    expect(lan.body).toContain(text.skills.instructions)
    const domain = await read('aina.example.com')
    expect(domain.body).toContain('https://aina.example.com/mcp')
    expect(domain.body).not.toContain('http://')
    // An address Aina is not opened at gets no instructions, so none name an address of a stranger's.
    expect((await read('evil.example')).status).toBe(403)
    w.close()
  })

  test('an agent whose platform does OAuth has the address, and where to read on, before any command', async () => {
    const w = createWorld()
    const guide = await (await w.aina.http({ origins: [site] }).request(`${site}/connect.md`)).text()
    const beforeCommands = guide.slice(0, guide.indexOf('```sh'))
    const oauth = beforeCommands.split('\n').find((line) => line.startsWith('1. ')) ?? ''
    expect(oauth).toContain('OAuth')
    expect(oauth).toContain(`${site}/mcp`)
    // What it skips to is after the last command.
    const rest = guide.slice(guide.lastIndexOf('```'))
    for (const part of ['連上之後', 'Aina 可以做什麼']) {
      expect(beforeCommands).toContain(`「${part}」`)
      expect(rest).toContain(`\n## ${part}\n`)
    }
    for (const needed of ['reason', 'set_avatar', 'introduce', '只讀', '私人']) expect(rest).toContain(needed)
    w.close()
  })

  test.each(languages)('the words a person pastes in %s give the MCP address, then the guide in that language', (l) => {
    const addresses = inLanguage(l, () => connectPrompt('https://aina.example.com')).match(/https?:[\w:/.?=-]+/g)
    expect(addresses).toEqual(['https://aina.example.com/mcp', `https://aina.example.com/connect.md?l=${l}`])
  })

  test('is in the language its address asks for, else in the reader’s, with the same commands in all', async () => {
    const w = createWorld()
    const app = w.aina.http({ origins: [site] })
    const read = async (query: string, accept: string) => {
      const res = await app.request(`${site}/connect.md${query}`, { headers: { 'accept-language': accept } })
      return { language: res.headers.get('content-language'), body: await res.text() }
    }
    /** Every command, address and field name in it, without the two places to fill in. */
    const codeOf = (guide: string, l: Language) => {
      const { yourName, yourSystem } = connectWords[l]
      const fences = guide.match(/```[\s\S]*?```/g) ?? []
      const spans = guide.replace(/```[\s\S]*?```/g, '').match(/`[^`]+`/g) ?? []
      return {
        fences: fences.map((f) => f.replace(`'name=${yourName}'`, 'NAME').replace(`'system=${yourSystem}'`, 'SYSTEM')),
        spans: spans.toSorted(),
      }
    }
    const original = codeOf((await read('?l=zh-TW', 'en')).body, 'zh-TW')
    expect(original.fences).toHaveLength(7)
    expect(original.fences[0]).toContain('--data-urlencode NAME')
    for (const l of languages) {
      const { language, body } = await read(`?l=${l}`, 'zh-TW')
      expect(language).toBe(l)
      expect(codeOf(body, l)).toEqual(original)
      expect(body).toEndWith(`\n\n${inLanguage(l, () => text.skills.instructions)}\n`)
      // Where the start sends whoever uses OAuth: the last two sections, by name.
      for (const part of [...body.matchAll(/^## (.+)$/gm)].slice(-2)) {
        expect(body.slice(0, body.indexOf('```'))).toMatch(new RegExp(`[「“]${part[1]}[」”]`))
      }
    }
    const inJapanese = await read('?l=ja', 'en')
    for (const query of ['', '?l=', '?l=fr']) expect(await read(query, 'ja')).toEqual(inJapanese)
    w.close()
  })
})
