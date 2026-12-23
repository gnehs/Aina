import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { type OAuthClientProvider, UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { text } from '../core/text'
import { browser, site } from '../testing/browser'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type TestUser, type World } from '../testing/world'

afterEach(cleanupTempDirs)

const callback = 'https://rakazo.example/oauth/callback'
const local = 'http://127.0.0.1:5000/callback'
const verifier = 'v'.repeat(43)
const challenge = createHash('sha256').update(verifier).digest('base64url')
const minute = 60_000

type Fields = Record<string, string>
type Answer = { access_token?: string; mcp_url?: string; error?: string; error_description?: string }
type Approved = { ok: boolean; value: { stage: string; returnUrl: string | null } }

/** A tool that runs on a server: no Origin, no cookies. */
function toolAt(w: World, origins: readonly string[] = [site]) {
  const app = w.aina.http({ origins })
  const env = { requestIP: () => ({ address: '198.51.100.7' }) }
  const fetch = (url: string | URL, init?: RequestInit) =>
    Promise.resolve(app.request(String(url), init, env) as Response | Promise<Response>)
  const register = (body: unknown, headers: Fields = {}) =>
    fetch(`${site}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  const form = (fields: Fields, headers: Fields = {}) =>
    fetch(`${site}/api/connect/token`, { method: 'POST', headers, body: new URLSearchParams(fields) })
  const registered = async (redirect = callback, name = 'Rakazo') => {
    const res = await register({ client_name: name, redirect_uris: [redirect] })
    return ((await res.json()) as { client_id: string }).client_id
  }
  /** What the tool sends the person's browser to. An undefined field is left out. */
  const authorize = async (fields: Record<string, string | undefined>, extra = '', headers: Fields = {}) => {
    const query = new URLSearchParams()
    const all = {
      response_type: 'code',
      redirect_uri: callback,
      state: 'xyz',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...fields,
    }
    for (const [k, v] of Object.entries(all)) if (v !== undefined) query.set(k, v)
    const res = await fetch(`${site}/oauth/authorize?${query}${extra}`, {
      headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site', ...headers },
    })
    const location = res.headers.get('location')
    return {
      res,
      location,
      code: location?.startsWith(`${site}/connect/`) ? location.slice(`${site}/connect/`.length) : undefined,
    }
  }
  const exchange = async (clientId: string, code: string, fields: Fields = {}, headers: Fields = {}) => {
    const grant = { grant_type: 'authorization_code', client_id: clientId, redirect_uri: callback }
    const res = await form({ ...grant, code_verifier: verifier, code, ...fields }, headers)
    return (await res.json()) as Answer
  }
  const mcp = (token: string | null, headers: Fields = {}) =>
    fetch(`${site}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  return { fetch, register, registered, authorize, form, exchange, mcp }
}

async function oauthWorld(dir?: string) {
  let at = Date.parse('2026-12-22T00:00:00Z')
  const w = createWorld(dir, { now: () => new Date(at) })
  const ann = w.user('小安', { username: 'ann' })
  await w.createProject(ann, '旅行安排')
  const personAt = (user: TestUser) => {
    const b = browser(w, { ip: '192.0.2.10' })
    b.cookie = `aina_login=${w.login(user.id)}`
    return b
  }
  const web = personAt(ann)
  const approve = async (code: string) => {
    const input = { code, agent: { name: 'Rakazo', projects: 'all' }, expiresAt: null }
    return (await (await web.action('agents.approve_connection', input)).json()) as Approved
  }
  const returned = (answer: Approved) => new URL(answer.value.returnUrl ?? 'none:').searchParams
  /** Registered, asked and approved: what is left is the exchange. */
  const tool = toolAt(w)
  const granted = async () => {
    const clientId = await tool.registered()
    const { code = '' } = await tool.authorize({ client_id: clientId })
    return { clientId, code, authCode: returned(await approve(code)).get('code') ?? '' }
  }
  return { w, ann, web, tool, approve, returned, granted, wait: (ms: number) => (at += ms) }
}

// With groups of tools picked in the address, that whole address is the resource the SDK holds Aina to.
test.each(['/mcp', '/mcp?tools=data,app'])(
  'a tool given only the MCP address %s registers, gets approved and calls a tool, all through the official SDK',
  async (address) => {
    const { w, web, tool, approve } = await oauthWorld()
    const kept: { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string; to?: URL } = {}
    const provider: OAuthClientProvider = {
      redirectUrl: callback,
      clientMetadata: { client_name: 'Rakazo', redirect_uris: [callback] },
      state: () => 'state-of-the-tool',
      clientInformation: () => kept.client,
      saveClientInformation: (client) => {
        kept.client = client
      },
      tokens: () => kept.tokens,
      saveTokens: (tokens) => {
        kept.tokens = tokens
      },
      redirectToAuthorization: (url) => {
        kept.to = url
      },
      saveCodeVerifier: (v) => {
        kept.verifier = v
      },
      codeVerifier: () => kept.verifier ?? '',
    }
    const transport = () =>
      new StreamableHTTPClientTransport(new URL(`${site}${address}`), { authProvider: provider, fetch: tool.fetch })
    const first = transport()
    await expect(new Client({ name: 'rakazo', version: '1' }).connect(first)).rejects.toBeInstanceOf(UnauthorizedError)

    const opened = await tool.fetch(kept.to ?? '', { headers: { 'sec-fetch-mode': 'navigate' } })
    expect(opened.status).toBe(302)
    const code = opened.headers.get('location')?.split('/connect/')[1] ?? ''
    const seen = await (await web.action('agents.open_connection', { code })).json()
    expect(seen).toMatchObject({
      value: {
        name: 'Rakazo',
        system: 'Rakazo',
        returnsTo: { host: 'rakazo.example', path: '/oauth/callback' },
        stage: 'waiting',
      },
    })
    const back = new URL((await approve(code)).value.returnUrl ?? '')
    expect(back.origin + back.pathname).toBe(callback)
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ state: 'state-of-the-tool', iss: site })

    await first.finishAuth(back.searchParams.get('code') ?? '')
    const client = new Client({ name: 'rakazo', version: '1' })
    await client.connect(transport())
    const result = await client.callTool({ name: 'list_projects', arguments: {} })
    expect(JSON.stringify(result.content)).toContain('旅行安排')
    await client.close()
    w.close()
  },
)

test('the OAuth addresses and parameters /connect.md gives lead from discovery to list_projects', async () => {
  const { w, tool, approve, returned } = await oauthWorld()
  const guide = await (await tool.fetch(`${site}/connect.md`)).text()
  const section = guide.split('\n## ').find((part) => part.startsWith('OAuth 的位址和限制')) ?? ''
  const given = (path: string) => {
    const url = `${site}${path}`
    expect(section).toContain(`\`${url}\``)
    return url
  }
  const json = async <T>(url: string) => (await (await tool.fetch(url)).json()) as T

  const resource = await json<{ resource: string }>(given('/.well-known/oauth-protected-resource/mcp'))
  const server = await json<Record<string, unknown>>(given('/.well-known/oauth-authorization-server'))
  expect(server).toMatchObject({
    registration_endpoint: given('/oauth/register'),
    authorization_endpoint: given('/oauth/authorize'),
    token_endpoint: given('/api/connect/token'),
    code_challenge_methods_supported: ['S256'],
  })
  expect(section).toContain(`\`resource=${resource.resource}\``)

  const registration = await tool.fetch(given('/oauth/register'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Rakazo', redirect_uris: [callback] }),
  })
  const { client_id } = (await registration.json()) as { client_id: string }
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: callback,
    state: 'xyz',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: resource.resource,
  })
  const opened = await tool.fetch(`${given('/oauth/authorize')}?${query}`)
  const asked = opened.headers.get('location')?.split('/connect/')[1] ?? ''
  const code = returned(await approve(asked)).get('code') ?? ''
  const answer = await tool.fetch(given('/api/connect/token'), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id,
      redirect_uri: callback,
      code_verifier: verifier,
      resource: resource.resource,
    }),
  })
  const { access_token = '' } = (await answer.json()) as Answer
  const listed = await tool.fetch(resource.resource, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${access_token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects' } }),
  })
  expect(await listed.text()).toContain('旅行安排')
  w.close()
})

describe('discovery', () => {
  test('/mcp says where its metadata is, and calls a token invalid only when one was sent', async () => {
    const { w, tool } = await oauthWorld()
    const where = `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/mcp"`
    const none = await tool.mcp(null)
    expect([none.status, none.headers.get('www-authenticate')]).toEqual([401, where])
    const bad = await tool.mcp('aina_nothing')
    expect([bad.status, bad.headers.get('www-authenticate')]).toEqual([401, `${where}, error="invalid_token"`])
    const other = await tool.fetch(`${site}/api/actions/projects.list`, {
      method: 'POST',
      headers: { authorization: 'Bearer aina_nothing' },
    })
    expect([other.status, other.headers.get('www-authenticate')]).toEqual([401, null])
    w.close()
  })

  test('an address that picks groups of tools is its own resource, to the letter (RFC 9728, 3.3)', async () => {
    const { w, tool } = await oauthWorld()
    const res = await tool.fetch(`${site}/mcp?tools=data,app`, { method: 'POST' })
    const metadata = `${site}/.well-known/oauth-protected-resource/mcp?tools=data,app`
    expect([res.status, res.headers.get('www-authenticate')]).toEqual([401, `Bearer resource_metadata="${metadata}"`])
    expect(await (await tool.fetch(metadata)).json()).toMatchObject({ resource: `${site}/mcp?tools=data,app` })
    w.close()
  })

  test('the resource is described with and without /mcp, and nothing else under /.well-known/ is the web page', async () => {
    const { w, tool } = await oauthWorld()
    for (const path of ['oauth-protected-resource', 'oauth-protected-resource/mcp']) {
      const res = await tool.fetch(`${site}/.well-known/${path}`)
      expect(await res.json()).toMatchObject({ resource: `${site}/mcp`, authorization_servers: [site] })
    }
    const others = ['openid-configuration', 'oauth-authorization-server/mcp', 'oauth-protected-resource/x', 'anything']
    for (const path of others) {
      const res = await tool.fetch(`${site}/.well-known/${path}`)
      expect([path, res.status, res.headers.get('content-type')?.includes('html')]).toEqual([path, 404, false])
    }
    w.close()
  })

  test('/mcp from a web page elsewhere is refused, and a login cookie opens nothing there', async () => {
    const { w, web, tool } = await oauthWorld()
    expect((await tool.mcp(null, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await tool.mcp(null, { cookie: web.cookie ?? '' })).status).toBe(401)
    const sent = { client_name: 'x', redirect_uris: [callback] }
    expect((await tool.register(sent, { origin: 'https://evil.example' })).status).toBe(403)
    w.close()
  })
})

describe('registration', () => {
  test('takes https and this machine’s own http, and nothing else', async () => {
    const { w, tool } = await oauthWorld()
    const good = [callback, local, 'http://localhost/cb', 'http://[::1]:8/cb', 'https://a.example/cb?x=1']
    for (const uri of good) {
      const res = await tool.register({ redirect_uris: [uri] })
      expect([uri, res.status]).toEqual([uri, 201])
    }
    const bad = [
      'http://rakazo.example/cb',
      'http://localhost.example/cb',
      'javascript:alert(1)',
      'data:text/html,x',
      'cursor://callback',
      'https://user:pass@a.example/cb',
      'https://a.example/cb#x',
      'https://a.example/cb#',
      'https:a.example',
      'https://a.example/\ncb',
      '/cb',
    ]
    for (const uri of bad) {
      const res = await tool.register({ redirect_uris: [uri] })
      const answer = (await res.json()) as Answer
      expect([uri, res.status, answer.error]).toEqual([uri, 400, 'invalid_redirect_uri'])
    }
    w.close()
  })

  test('keeps the addresses it takes out of those sent together, as Cursor sends them', async () => {
    const { w, tool } = await oauthWorld()
    const kept = ['https://www.cursor.com/agents/mcp/oauth/callback', 'http://localhost:8787/callback']
    const res = await tool.register({ redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback', ...kept] })
    const answer = (await res.json()) as { client_id: string; redirect_uris: string[] }
    expect([res.status, answer.redirect_uris]).toEqual([201, kept])
    for (const redirect_uri of kept) {
      expect((await tool.authorize({ client_id: answer.client_id, redirect_uri })).code).toBeDefined()
    }
    w.close()
  })

  test('tells the person the site and the path the browser goes back to, without the query', async () => {
    const { w, web, tool } = await oauthWorld()
    const redirect = 'https://script.google.com/macros/s/x/exec?user=a'
    const clientId = await tool.registered(redirect)
    const { code = '' } = await tool.authorize({ client_id: clientId, redirect_uri: redirect })
    const seen = await (await web.action('agents.open_connection', { code })).json()
    expect((seen as { value: { returnsTo: unknown } }).value.returnsTo).toEqual({
      host: 'script.google.com',
      path: '/macros/s/x/exec',
    })
    w.close()
  })

  test('names the tool by what it says, by its site when that will not do, and refuses what fits neither', async () => {
    const { w, web, tool } = await oauthWorld()
    for (const [client_name, shown] of [
      ['Rakazo', 'Rakazo'],
      ['a\u202eb', 'rakazo.example'],
      [undefined, 'rakazo.example'],
    ]) {
      const res = await tool.register({ client_name, redirect_uris: [callback] })
      expect(await res.clone().json()).toMatchObject({
        client_name: shown,
        redirect_uris: [callback],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      })
      const { client_id } = (await res.json()) as { client_id: string }
      const { code = '' } = await tool.authorize({ client_id })
      const seen = await (await web.action('agents.open_connection', { code })).json()
      expect(seen).toMatchObject({ value: { name: shown, system: shown } })
    }
    for (const body of [
      {},
      [],
      { redirect_uris: [] },
      { redirect_uris: [`https://${'a'.repeat(60)}.${'b'.repeat(20)}.example/cb`] },
      { client_name: 'x', redirect_uris: [`${callback}?${'q'.repeat(1600)}`] },
    ]) {
      const res = await tool.register(body)
      expect([res.status, ((await res.json()) as Answer).error]).toEqual([
        400,
        expect.stringMatching(/^invalid_(client_metadata|redirect_uri)$/),
      ])
    }
    expect((await tool.register({ redirect_uris: [callback], x: 'a'.repeat(8000) })).status).toBe(413)
    w.close()
  })

  test('nothing is kept, so it still works after a restart', async () => {
    const { w, tool } = await oauthWorld()
    const clientId = await tool.registered()
    w.reopen()
    expect((await toolAt(w).authorize({ client_id: clientId })).code).toBeDefined()
    w.close()
  })
})

describe('the authorization address', () => {
  test('sends nobody anywhere when the client or the address to return to is wrong', async () => {
    const { w, tool } = await oauthWorld()
    const clientId = await tool.registered()
    const forged = Buffer.from(JSON.stringify({ name: 'Rakazo', redirectUris: ['javascript:alert(1)'] })).toString(
      'base64url',
    )
    const tries: Parameters<typeof tool.authorize>[] = [
      [{ client_id: undefined }],
      [{ client_id: `${clientId}x.` }],
      [{ client_id: clientId.slice(0, -4) }],
      [{ client_id: forged, redirect_uri: 'javascript:alert(1)' }],
      [{ client_id: clientId, redirect_uri: 'https://evil.example/<script>' }],
      [{ client_id: clientId, redirect_uri: `${callback}/` }],
      [{ client_id: clientId }, `&redirect_uri=${encodeURIComponent(callback)}`],
      [{ client_id: clientId }, `&client_id=${clientId}`],
    ]
    for (const args of tries) {
      const { res, location } = await tool.authorize(...args)
      expect([args, res.status, location]).toEqual([args, 400, null])
      expect(res.headers.get('content-type')).toContain('text/html')
      expect(await res.text()).not.toContain('<script')
    }
    expect((await tool.authorize({ client_id: clientId, redirect_uri: undefined })).code).toBeDefined()
    w.close()
  })

  test('lets only the port of this machine’s own address differ', async () => {
    const { w, tool } = await oauthWorld()
    const clientId = await tool.registered(local)
    const at = async (redirect_uri: string) => (await tool.authorize({ client_id: clientId, redirect_uri })).res.status
    expect(await at('http://127.0.0.1:61234/callback')).toBe(302)
    for (const other of [
      'http://127.0.0.1:61234/other',
      'http://localhost:5000/callback',
      'https://127.0.0.1:5000/callback',
      'http://127.0.0.1:5000/callback?x=1',
    ]) {
      expect([other, await at(other)]).toEqual([other, 400])
    }
    const remote = await tool.registered()
    const moved = await tool.authorize({
      client_id: remote,
      redirect_uri: 'https://rakazo.example:8443/oauth/callback',
    })
    expect(moved.res.status).toBe(400)
    w.close()
  })

  test('shows any other mistake on its own page too, never at the address that was registered', async () => {
    const { w, tool } = await oauthWorld()
    const clientId = await tool.registered()
    const cases: [Record<string, string | undefined>, string, string][] = [
      [{ response_type: 'token' }, '', text.connect.badResponseType],
      [{ code_challenge: undefined }, '', text.connect.badChallenge],
      [{ code_challenge_method: 'plain' }, '', text.connect.badChallenge],
      [{ code_challenge_method: undefined }, '', text.connect.badChallenge],
      [{ code_challenge: 'short' }, '', text.connect.badChallenge],
      [{ state: 's'.repeat(3000) }, '', text.connect.longState],
      [{}, '&response_type=code', text.connect.repeated],
    ]
    for (const [fields, extra, why] of cases) {
      const { res, location } = await tool.authorize({ client_id: clientId, ...fields }, extra)
      expect([why, res.status, location]).toEqual([why, 400, null])
      expect(await res.text()).toContain(why)
    }
    for (let i = 0; i < 10; i++) await tool.authorize({ client_id: clientId })
    const { res, location } = await tool.authorize({ client_id: clientId })
    expect([res.status, location, res.headers.get('retry-after')]).toEqual([429, null, '60'])
    expect(await res.text()).toContain(text.connect.busy(60))
    w.close()
  })

  test('counts nothing for a request a page hides in a frame or a picture', async () => {
    const { w, tool } = await oauthWorld()
    const clientId = await tool.registered()
    for (let i = 0; i < 30; i++) {
      const dest = i % 2 ? 'iframe' : 'image'
      const { res, location } = await tool.authorize({ client_id: clientId }, '', { 'sec-fetch-dest': dest })
      expect([res.status, location]).toEqual([400, null])
    }
    const opened = await tool.authorize({ client_id: clientId }, '', { 'sec-fetch-dest': 'document' })
    expect(opened.code).toBeDefined()
    w.close()
  })

  test('sends nobody back to Aina itself, where an app could read the code', async () => {
    const { w, tool } = await oauthWorld()
    const origins = [site, 'http://192.0.2.5:3000', 'http://localhost:3000', 'http://nas.example']
    const everywhere = toolAt(w, origins)
    const own = [
      ...origins.map((o) => `https://${new URL(o).host}/app/x/`),
      `https://${new URL(site).host.toUpperCase()}:443/app/x/`,
      'https://NAS.example:443/app/x/',
      'http://LOCALHOST:3000/app/x/',
      'https://nas.example./app/x/',
      'https://nas.example.:443/app/x/',
    ]
    for (const uri of own) {
      const clientId = await tool.registered(uri, 'Claude')
      const { res, location } = await everywhere.authorize({ client_id: clientId, redirect_uri: uri })
      expect([uri, res.status, location]).toEqual([uri, 400, null])
    }
    // Registered without a port, which this machine's own address may then name.
    const anyPort = await tool.registered('http://localhost/app/x/')
    const at = (redirect_uri: string) => everywhere.authorize({ client_id: anyPort, redirect_uri })
    expect((await at('http://localhost:3000/app/x/')).res.status).toBe(400)
    expect((await at('http://localhost:5173/app/x/')).res.status).toBe(302)
    w.close()
  })
})

describe('the authorization code', () => {
  test('is only in the answer to the approval, and a second approval replaces it', async () => {
    const { w, web, tool, approve, returned, granted } = await oauthWorld()
    const { clientId, code, authCode } = await granted()
    expect(authCode.length).toBeGreaterThanOrEqual(40)
    const seen = await (await web.action('agents.open_connection', { code })).text()
    expect(seen).not.toContain(authCode)
    expect(seen).not.toContain('returnUrl')
    const again = returned(await approve(code)).get('code') ?? ''
    expect(again).not.toBe(authCode)
    expect(await tool.exchange(clientId, authCode)).toMatchObject({ error: 'invalid_grant' })
    expect((await tool.exchange(clientId, again)).access_token).toStartWith('aina_')
    expect((await approve(code)).value.returnUrl).toBeNull()
    w.close()
  })

  test('gets nothing and stays good when the verifier, client or address is wrong', async () => {
    const { w, tool, granted } = await oauthWorld()
    const { clientId, authCode } = await granted()
    const wrong: [string, Fields][] = [
      [clientId, { code_verifier: 'w'.repeat(43) }],
      [await tool.registered(callback, 'Other'), {}],
      [clientId, { redirect_uri: local }],
    ]
    for (const [client, fields] of wrong) {
      expect(await tool.exchange(client, authCode, fields)).toMatchObject({ error: 'invalid_grant' })
    }
    for (const missing of ['code', 'code_verifier', 'client_id', 'redirect_uri']) {
      expect(await tool.exchange(clientId, authCode, { [missing]: '' })).toMatchObject({ error: 'invalid_request' })
    }
    const got = await tool.exchange(clientId, authCode, {}, { authorization: `Basic ${btoa('a:b')}` })
    expect(got).toMatchObject({ token_type: 'Bearer', mcp_url: `${site}/mcp` })
    expect((await tool.mcp(got.access_token ?? '')).status).toBe(200)
    w.close()
  })

  test('used a second time gets nothing and ends the token of the first', async () => {
    const { w, tool, granted } = await oauthWorld()
    const { clientId, authCode } = await granted()
    const token = (await tool.exchange(clientId, authCode)).access_token ?? ''
    expect(await tool.exchange(clientId, authCode, { code_verifier: 'w'.repeat(43) })).toMatchObject({
      error: 'invalid_grant',
    })
    expect((await tool.mcp(token)).status).toBe(200)
    expect(await tool.exchange(clientId, authCode)).toMatchObject({ error: 'invalid_grant' })
    expect((await tool.mcp(token)).status).toBe(401)
    w.close()
  })

  test('and the secret an agent asks with are never taken for each other', async () => {
    const { w, tool, granted } = await oauthWorld()
    const { clientId, authCode } = await granted()
    const asked = (await (
      await tool.fetch(`${site}/api/connect`, { method: 'POST', body: new URLSearchParams({ name: 'a', system: 'b' }) })
    ).json()) as { device_code: string }
    const poll = async (device_code: string) => {
      const res = await tool.form({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code })
      return ((await res.json()) as Answer).error
    }
    expect(await poll(authCode)).toBe('expired_token')
    expect(await tool.exchange(clientId, asked.device_code)).toMatchObject({ error: 'invalid_grant' })
    w.close()
  })

  test('is over with the request, ten minutes after it was made', async () => {
    const { w, tool, granted, wait } = await oauthWorld()
    const { clientId, authCode } = await granted()
    wait(10 * minute)
    expect(await tool.exchange(clientId, authCode)).toMatchObject({ error: 'invalid_grant' })
    w.close()
  })

  test('gets no token once the person is disabled or has taken the agent back', async () => {
    const { w, ann, tool, granted } = await oauthWorld()
    const one = await granted()
    const two = await granted()
    const { agents } = await w.ok<{ agents: { id: string }[] }>(ann.session, 'agents.list', {})
    await w.ok(ann.session, 'agents.revoke', { agentId: agents[0]?.id })
    expect(await tool.exchange(one.clientId, one.authCode)).toMatchObject({ error: 'invalid_grant' })
    w.aina.aina.disableUser(ann.id)
    expect(await tool.exchange(two.clientId, two.authCode)).toMatchObject({ error: 'invalid_grant' })
    w.close()
  })

  test('is never made for a refused request', async () => {
    const { w, web, tool, approve } = await oauthWorld()
    const { code = '' } = await tool.authorize({ client_id: await tool.registered() })
    const refused = await (await web.action('agents.refuse_connection', { code })).text()
    expect(refused).not.toContain('returnUrl')
    expect(refused).not.toContain(callback)
    expect((await approve(code)).ok).toBe(false)
    w.close()
  })

  test('is not on disk, and neither is the token', async () => {
    const dir = tempDir('aina-oauth')
    const { w, tool, granted } = await oauthWorld(dir)
    const { clientId, authCode } = await granted()
    const token = (await tool.exchange(clientId, authCode)).access_token ?? 'none'
    w.close()
    for (const path of new Bun.Glob('**/*').scanSync({ cwd: dir, dot: true })) {
      const bytes = Buffer.from(await Bun.file(`${dir}/${path}`).arrayBuffer())
      for (const kept of [authCode, token]) expect([path, bytes.includes(kept)]).toEqual([path, false])
    }
  })
})
