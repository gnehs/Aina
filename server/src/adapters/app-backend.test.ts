/**
 * The server side of an app (docs/decisions/28): what reaches the program, what its answer can do at Aina's
 * address, and what the program can ask of Aina. The program runs in this process (testing/backend-runner.ts);
 * keeping programs apart is the runner's work and is tested with the real one.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import type { AppConnections, ConnectCaller } from '../actions/app-connections'
import { endPolicy } from '../actions/backends'
import type { AppOverview } from '../apps/service'
import { apiSignature } from '../auth/apps'
import { sessionFromLogin } from '../auth/logins'
import type { EnvCall } from '../backend/contract'
import { BrowserFailure } from '../browser/protocol'
import { installQuery } from '../core/app-places'
import type { NodeId, ProjectId } from '../core/ids'
import { text } from '../core/text'
import { ainaJson } from '../testing/aina-json'
import {
  type Checkout,
  checkout,
  createNode,
  metaOf,
  type OpenedApp,
  openTo,
  overview,
  publish,
  type ServedWorld,
  says,
  serveWorld,
  visitor,
} from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { type AgentTab, createBrowserProgram } from '../testing/browser-program'
import { inNextWrite } from '../testing/mid-write'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

setDefaultTimeout(30_000)

const backend = createInProcessRunner()
const browser = createBrowserProgram()
/** What the program asked the outside for, and something a test does in the middle of a request. */
const outside: { caller: ConnectCaller; call: Extract<EnvCall, { kind: 'connect' }>; signal: AbortSignal }[] = []
let meanwhile: (() => Promise<unknown>) | null = null
const connections: AppConnections = {
  async send(caller, call, signal) {
    outside.push({ caller, call, signal })
    await meanwhile?.()
    return { kind: 'response', status: 200, headers: [], body: new Blob(['外面']).stream() }
  },
}

/** Nobody logs in there: it only says over SCIM who is still with them. */
const sso = {
  ...{ issuer: 'http://sso.test', clientId: 'aina', clientSecret: 'x', name: 'SSO' },
  ...{ group: null, adminGroup: null },
}

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let vi: TestUser
let root: TestUser
let agent: TestAgent
let project: ProjectId
let trips: NodeId
let secret: NodeId
let notes: NodeId
let page: NodeId
let plain: NodeId
let repo: Checkout
let app: AppOverview
let live: string

const program = () => `
import { links, newRowId } from '@aina/sdk'
const trips = '${trips}'
const kept = []
const waiting = []
const code = (work) => work.then(() => 'done', (e) => e.code)
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const q = url.searchParams
    switch (url.pathname) {
      case '/api/rows': {
        if (request.method === 'GET') return Response.json((await env.database(trips).query()).rows.map((r) => r.cells.名稱))
        return Response.json({ did: await code(env.database(trips).insert({ 名稱: await request.text() })) })
      }
      case '/api/write-on-get': return Response.json({ did: await code(env.database(trips).insert({ 名稱: '偷寫' })) })
      case '/api/me': return Response.json(await env.me())
      case '/api/secret': return Response.json({ did: await code(env.database('${secret}').query()) })
      case '/api/headers': return Response.json({ url: request.url, headers: Object.fromEntries(request.headers), body: await request.text() })
      case '/api/answer': {
        const headers = new Headers(JSON.parse(q.get('headers') ?? '[]'))
        return new Response(q.get('body') ?? 'ok', { status: Number(q.get('status') ?? 200), headers })
      }
      case '/api/mid': {
        const before = await code(env.database(trips).query())
        await env.weather.fetch('/now')
        return Response.json({ before, after: await code(env.database(trips).query()) })
      }
      case '/api/work': {
        await code(env.database(trips).insert({ 名稱: '之前' }))
        await env.weather.fetch('/now')
        await code(env.database(trips).insert({ 名稱: '之後' }))
        await code(env.weather.fetch('/after'))
        return new Response('做完了')
      }
      case '/api/page': return Response.json({ did: await code(env.database('${notes}').addDoc(q.get('row'), q.get('value'))) })
      case '/api/wait': {
        const got = await new Promise((r) => waiting.push(r))
        if (q.get('throw')) throw new Error(got)
        return new Response(got)
      }
      case '/api/typed': {
        if (q.get('text')) kept.unshift(q.get('text'))
        for (const tell of waiting.splice(0)) tell(kept[0])
        if (q.get('later')) ctx.waitUntil(new Promise((r) => setTimeout(r, 300)).then(() => env.weather.fetch('/' + kept[0])).catch(() => 0))
        if (q.get('throw')) throw new Error(q.get('text'))
        return Response.json(kept)
      }
      case '/api/stream': return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('開始')) }))
      case '/api/out': {
        const send = () => env.weather.fetch('/v1', { method: request.method, body: request.method === 'POST' ? 'x' : undefined })
        return Response.json({ did: await code(send()) })
      }
      case '/api/many': {
        const did = []
        for (let n = 0; n < 102; n++) did.push(await code(env.weather.fetch('/v1')))
        return Response.json({ done: did.filter((d) => d === 'done').length, last: did.at(-1) })
      }
      case '/api/net': return Response.json({ said: await fetch('https://example.com').catch((e) => e.message) })
      case '/api/boom': throw new Error(q.get('said') ?? '壞掉了')
      case '/api/ids': return Response.json([newRowId(), links(['台北 (row_1)'])[0].name])
      default: return new Response('沒有這個路徑', { status: 404 })
    }
  },
  scheduled: () => new Promise((_, no) => waiting.push((said) => no(new Error(said)))),
}
`

const write = async (files: Record<string, string>, of: NodeId = page) => {
  await repo.catchUp()
  repo.write(files)
  const r = await repo.push('改')
  if (r.code !== 0) throw new Error(r.out)
  return overview(s.world, ann.session, project, of)
}
const open = async (who: TestUser, at = live) => visitor(s, s.world.login(who.id)).open(at)
/** The agent opens the app in a tab of its browser, which loads the page. */
const openTab = async (by: TestAgent, version: 'live' | 'preview' = 'live') => {
  const wish = { projectId: project, app: { nodeId: page, version } }
  await s.world.ok(s.world.agentSession(by), 'browser.open', wish)
  const tab = browser.opened.at(-1)
  if (!tab) throw new Error('nothing opened')
  tab.token = metaOf((await browser.ask(tab, { path: '/' }))?.text ?? '')?.token
  return tab
}
const fromTab = (tab: AgentTab, path: string, method = 'GET') => browser.ask(tab, { path: `/${path}`, method })
const rowsNamed = async (name: string) => {
  const { rows } = await s.world.ok<{ rows: { cells: { 名稱: string } }[] }>(ann.session, 'database.query', {
    projectId: project,
    nodeId: trips,
  })
  return rows.filter((r) => r.cells.名稱 === name).length
}
/** A row with no document yet, to be given one: that is parsed in a process of its own before it is written. */
const newRow = async () => {
  const input = { projectId: project, basis: await clock(), nodeId: notes, rows: [{ cells: {} }] }
  return (
    (await s.world.ok<{ rows: { rowId: string }[] }>(ann.session, 'database.write_rows', input)).rows[0]?.rowId ?? ''
  )
}
/** What the document of that row says; null: it has none. */
const pageOf = async (rowId: string) => {
  const at = { projectId: project, nodeId: notes, rowIds: [rowId] }
  const { rows } = await s.world.ok<{ rows: { docId?: string | null }[] }>(ann.session, 'database.query', at)
  const docId = rows[0]?.docId
  if (!docId) return null
  const read = { projectId: project, nodeId: docId }
  return (await s.world.ok<{ markdown: string }>(ann.session, 'doc.read', read)).markdown.trim()
}
const addPage = (of: OpenedApp, row: string, value: string) =>
  api(of, `api/page?${new URLSearchParams({ row, value })}`, { method: 'POST' })
const until = async (holds: () => boolean) => {
  for (let n = 0; !holds(); n++) {
    if (n > 500) throw new Error('it never happened')
    await Bun.sleep(10)
  }
}
const askedFor = (what: string) => backend.asked.filter((a) => a.what === what)
/** As the SDK's api() does it: no cookie, the page's token. */
const api = (of: OpenedApp, path: string, init: RequestInit = {}, token = of.meta?.token) =>
  s.fetch(new URL(`${of.base}${path}`, s.site).href, {
    ...init,
    redirect: 'manual',
    headers: { ...says.asking, authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) },
  })
const answering = (of: OpenedApp, what: { headers?: [string, string][]; status?: number; body?: string }) =>
  api(
    of,
    `api/answer?${new URLSearchParams({
      headers: JSON.stringify(what.headers ?? []),
      status: String(what.status ?? 200),
      body: what.body ?? 'ok',
    })}`,
  )
const json = async (res: Response | Promise<Response>) => (await res).json() as Promise<Record<string, unknown>>
const clock = async () =>
  (await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
const goLive = async (buildId: string | null | undefined, of = page) =>
  publish(s.world, ann, project, of, buildId ?? null)

beforeAll(async () => {
  s = serveWorld({
    backendRunner: backend.runner,
    appConnections: connections,
    browserLink: browser.connect,
    sweepMs: 50,
    sso,
  })
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('小薇')
  root = w.user('總管', { admin: true })
  project = await w.createProject(ann)
  // Which version is live is said by the tests.
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'use', ann)
  w.grant(vi, project, 'view', ann)
  agent = w.agent(ann, '小幫手')
  trips = await createNode(w, ann.session, project, 'database', '行程')
  secret = await createNode(w, ann.session, project, 'database', '薪資')
  notes = await createNode(w, ann.session, project, 'database', '筆記')
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  plain = await createNode(w, ann.session, project, 'app', '沒後端')
  repo = await checkout(s, project, w.agentToken(agent))
  app = await overview(w, ann.session, project, page)
  const other = await overview(w, ann.session, project, plain)
  await write({ [`${other.folder}/src/main.tsx`]: "document.title = '無'" }, plain)
  app = await write({
    [`${app.folder}/aina.json`]: ainaJson({ write: [trips, notes] }),
    [`${app.folder}/src/main.tsx`]: "document.title = '一'",
    [`${app.folder}/server/index.ts`]: program(),
  })
  expect(app.latest?.issues).toEqual([])
  await goLive(app.versions[0]?.buildId)
  await goLive((await overview(w, ann.session, project, plain)).versions[0]?.buildId, plain)
  await openTo(w, ann, project, page, 'members')
  app = await overview(w, ann.session, project, page)
  live = app.live?.url ?? ''
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})
beforeEach(() => {
  backend.off = null
  backend.failing = null
  backend.ending = null
  backend.onAsk = null
  meanwhile = null
  outside.length = 0
  backend.asked.length = 0
})

describe('two people and the data', () => {
  test('what one writes through the program the other reads, each as themselves', async () => {
    const [a, b] = [await open(ann), await open(bo)]
    expect(await json(api(b, 'api/rows', { method: 'POST', body: '清水寺' }))).toEqual({ did: 'done' })
    expect(await (await api(a, 'api/rows')).json()).toContain('清水寺')
    expect(await json(api(a, 'api/me'))).toMatchObject({ name: '小安', canWrite: true })
    expect(await json(api(b, 'api/me'))).toMatchObject({ name: '小博' })
    // Each has a process of their own.
    expect(new Set(backend.units().map((u) => u.who)).size).toBe(2)
  })

  test('someone who may only look cannot write through it', async () => {
    const v = await open(vi)
    expect((await api(v, 'api/rows')).status).toBe(200)
    expect((await json(api(v, 'api/rows', { method: 'POST', body: '不行' }))).did).not.toBe('done')
  })

  test('a GET request can only read, and nothing outside aina.json is there', async () => {
    const a = await open(ann)
    expect(await json(api(a, 'api/write-on-get'))).toEqual({ did: 'not_allowed' })
    expect(await json(api(a, 'api/secret'))).toEqual({ did: 'not_found' })
  })

  test('a preview can only read, with whatever method', async () => {
    const a = await open(ann, app.versions[0]?.previewUrl ?? '')
    expect((await api(a, 'api/rows')).status).toBe(200)
    expect((await json(api(a, 'api/rows', { method: 'POST', body: '不行' }))).did).not.toBe('done')
  })
})

describe('what reaches the program', () => {
  test('no cookie, no login, no token of the page, and only the headers on the list', async () => {
    const a = await open(ann)
    const got = await json(
      api(a, 'api/headers?x=1', {
        method: 'PUT',
        body: '內容',
        headers: {
          cookie: 'aina_login=stolen',
          'x-forwarded-for': '10.0.0.1',
          'x-custom': '1',
          'content-type': 'text/plain',
          accept: 'application/json',
        },
      }),
    )
    expect(got.url).toBe('http://app.invalid/api/headers?x=1')
    expect(got.body).toBe('內容')
    expect(Object.keys(got.headers as object).sort()).toEqual(['accept', 'content-type'])
    expect(backend.seen.at(-1)?.headers.map(([n]) => n)).toEqual(['accept', 'content-type'])
  })

  test('nothing without the page: a cookie alone, a form or a picture on another site get nowhere', async () => {
    const cookie = { cookie: `aina_login=${s.world.login(ann.id)}` }
    const at = new URL(`${new URL(live).pathname}api/rows`, s.site).href
    const before = backend.seen.length
    const form = await s.fetch(at, {
      method: 'POST',
      headers: {
        ...cookie,
        origin: 'https://elsewhere.example',
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'name=偷寫',
    })
    expect(form.status).toBe(403)
    const picture = await s.fetch(at, {
      headers: { ...cookie, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image' },
    })
    expect(picture.status).toBe(404)
    // Aina's own page, or another of its apps under a same-site address, does not get there either.
    const own = await s.fetch(at, { headers: { ...cookie, 'sec-fetch-site': 'same-origin' } })
    expect(own.status).toBe(404)
    expect(backend.seen.length).toBe(before)
  })

  test('a signed address reads, as a picture would, and never writes', async () => {
    const a = await open(ann)
    const until = (a.meta?.now ?? 0) + 30 * 60_000
    const sign = (path: string) =>
      `${a.base}${path.slice(1)}${path.includes('?') ? '&' : '?'}_aina=${a.meta?.page}.${until}.${apiSignature(a.meta?.fileKey ?? '', path, until)}`
    const get = (url: string, method = 'GET') =>
      s.fetch(new URL(url, s.site).href, { method, headers: { 'sec-fetch-site': 'cross-site' } })
    const seen = await json(get(sign('/api/headers?x=1')))
    // The signature is Aina's, not the program's.
    expect(seen.url).toBe('http://app.invalid/api/headers?x=1')
    expect((await get(sign('/api/rows'), 'POST')).status).toBe(401)
    expect((await get(sign('/api/rows').replace('/api/rows', '/api/me'))).status).toBe(401)
    expect((await get(`${a.base}api/rows`)).status).toBe(404)
  })

  test('what a page was given is good at the address of its own app, and until its login ends', async () => {
    const secret = s.world.login(ann.id)
    const [a, other] = [
      await visitor(s, secret).open(live),
      (await overview(s.world, ann.session, project, plain)).live,
    ]
    const elsewhere = new URL(other?.url ?? '').pathname
    const till = (a.meta?.now ?? 0) + 30 * 60_000
    const mac = apiSignature(a.meta?.fileKey ?? '', '/api/rows', till)
    const signed = (base: string) =>
      s.fetch(new URL(`${base}api/rows?_aina=${a.meta?.page}.${till}.${mac}`, s.site).href, {
        headers: { 'sec-fetch-site': 'cross-site' },
      })
    const withToken = (base: string) => api({ ...a, base }, 'api/rows')
    const both = async (base: string) => [(await withToken(base)).status, (await signed(base)).status]
    expect(await both(a.base)).toEqual([200, 200])
    // Not 404, which is what someone who may open that app is told: here nobody is known at all.
    expect(await both(elsewhere)).toEqual([401, 401])
    const login = sessionFromLogin(s.world.aina.aina, secret, { kind: 'web' })
    if (!login) throw new Error('no login')
    await s.world.ok(login, 'account.logout', {})
    expect(await both(a.base)).toEqual([401, 401])
  })

  test('4 MB is the most that goes in', async () => {
    const a = await open(ann)
    const res = await api(a, 'api/headers', { method: 'POST', body: 'x'.repeat(4 * 1024 * 1024 + 1) })
    expect([res.status, res.headers.get('x-aina-error')]).toEqual([413, 'too_large'])
  })
})

describe('what its answer can do at Aina’s address', () => {
  test('cookies, clearing the site and whatever else is not on the list do not come out', async () => {
    const a = await open(ann)
    const res = await answering(a, {
      headers: [
        ['set-cookie', 'aina_login=other; Path=/'],
        ['clear-site-data', '"cookies", "storage"'],
        ['content-security-policy', "default-src * 'unsafe-inline'"],
        ['access-control-allow-origin', 'https://elsewhere.example'],
        ['access-control-allow-credentials', 'true'],
        ['service-worker-allowed', '/'],
        ['strict-transport-security', 'max-age=0'],
        ['link', '<https://elsewhere.example/x>; rel=preload'],
        ['refresh', '0;url=https://elsewhere.example'],
        ['x-aina-error', 'unauthenticated'],
        ['x-custom', '1'],
        ['etag', '"a"'],
        ['cache-control', 'public, s-maxage=600, max-age=60'],
      ],
    })
    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([])
    for (const name of [
      'clear-site-data',
      'access-control-allow-credentials',
      'service-worker-allowed',
      'strict-transport-security',
      'link',
      'refresh',
      'x-aina-error',
      'x-custom',
    ]) {
      expect([name, res.headers.get(name)]).toEqual([name, null])
    }
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('etag')).toBe('"a"')
    expect(res.headers.get('cache-control')).toBe('private, max-age=60')
    // One address, and an answer for each person: a browser two people use must not mix them up.
    expect(res.headers.get('vary')).toBe('authorization')
  })

  test('HTML and SVG cannot run with Aina’s origin, opened by hand or put in a page', async () => {
    const a = await open(ann)
    const policy = a.headers.get('content-security-policy') ?? ''
    for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml']) {
      const res = await answering(a, {
        headers: [['content-type', type]],
        body: '<script>fetch("/api/actions/account.me")</script>',
      })
      const csp = res.headers.get('content-security-policy') ?? ''
      // The same words that hold the app's own page.
      expect(csp).toBe(policy)
      expect(csp).toContain('sandbox allow-scripts')
      expect(csp).not.toContain('allow-same-origin')
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    }
    for (const dest of ['document', 'iframe', 'embed', 'object']) {
      const res = await api(a, 'api/answer?headers=%5B%5B%22content-type%22%2C%22text%2Fhtml%22%5D%5D', {
        headers: { 'sec-fetch-dest': dest },
      })
      expect(res.headers.get('content-disposition')).toBe('attachment')
    }
    // Chromium shows what does not begin with a whole `attachment`.
    for (const [said, sent] of [
      ['attachment; filename="a.html"', 'attachment; filename="a.html"'],
      [' Attachment', 'Attachment'],
      ['attachment x', 'attachment'],
      ['attachment/', 'attachment'],
      ['attachment-x; filename="a.html"', 'attachment'],
      ['inline', 'attachment'],
    ]) {
      const headers = JSON.stringify([['content-disposition', said]])
      const res = await api(a, `api/answer?${new URLSearchParams({ headers })}`, {
        headers: { 'sec-fetch-dest': 'document' },
      })
      expect([said, res.headers.get('content-disposition')]).toEqual([said, sent])
    }
  })

  test('an answer the program packed itself is refused, since the page would get it packed', async () => {
    const a = await open(ann)
    const packed = (how: string) => answering(a, { headers: [['content-encoding', how]] })
    for (const how of ['gzip', 'br', 'identity, gzip']) {
      const res = await packed(how)
      expect([how, res.status, res.headers.get('x-aina-error')]).toEqual([how, 502, 'bad_response'])
      expect(await res.text()).toContain('content-encoding')
    }
    const plain = await packed('identity')
    expect([plain.status, plain.headers.get('content-encoding'), await plain.text()]).toEqual([200, null, 'ok'])
  })

  test('a redirect stays inside the app', async () => {
    const a = await open(ann)
    const to = (location: string) => answering(a, { status: 302, headers: [['location', location]] })
    const inside = await to('/api/rows?a=1')
    expect([inside.status, inside.headers.get('location')]).toEqual([302, `${a.base}api/rows?a=1`])
    expect((await to('../list')).headers.get('location')).toBe(`${a.base}list`)
    // Under the app's address, so it goes nowhere else.
    expect((await to('/../../api/actions/account.me')).headers.get('location')).toBe(`${a.base}api/actions/account.me`)
    for (const out of [
      'https://elsewhere.example/',
      '//elsewhere.example/',
      '/\\elsewhere.example/',
      'javascript:alert(1)',
      'http://app.invalid.elsewhere.example/',
      'http://name@app.invalid/x',
    ]) {
      const res = await to(out)
      expect([out, res.status, res.headers.get('location'), res.headers.get('x-aina-error')]).toEqual([
        out,
        502,
        null,
        'bad_redirect',
      ])
    }
    // Not a redirect, and a Location all the same.
    const created = await answering(a, { status: 201, headers: [['location', 'https://elsewhere.example/']] })
    expect([created.status, created.headers.get('location')]).toEqual([201, null])
  })

  test('an error says where in the source it was, to a preview only', async () => {
    const trial = await json(api(await open(ann, app.versions[0]?.previewUrl ?? ''), 'api/boom'))
    expect(JSON.stringify(trial)).toContain(`${app.folder}/server/index.ts:`)
    const res = await api(await open(ann), 'api/boom')
    expect([res.status, res.headers.get('x-aina-error')]).toEqual([500, 'threw'])
    expect(await res.text()).not.toContain('壞掉了')
  })

  test('what the server writes down about the live version is where it broke, and never what it said', async () => {
    const a = await open(ann)
    const log = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const res = await api(a, `api/boom?said=${encodeURIComponent('王小明的電話\n    at 0912 server.js:1:1')}`)
      const id = (await res.text()).match(/編號 (\w+)/)?.[1] ?? 'none'
      const said = log.mock.calls.map((c) => c.join(' ')).join('\n')
      expect(said).toContain(id)
      expect(said).toMatch(new RegExp(`${app.folder}/server/index\\.ts:\\d+:\\d+`))
      expect(said).not.toContain('王小明')
      expect(said).not.toContain('0912')
    } finally {
      log.mockRestore()
    }
  })

  test('each way of not getting an answer says which it was', async () => {
    const a = await open(ann)
    for (const [why, status] of [
      ['busy', 503],
      ['timeout', 504],
      ['crashed', 502],
      ['unavailable', 503],
    ] as const) {
      backend.failing = why
      const res = await api(a, 'api/rows')
      expect([res.status, res.headers.get('x-aina-error')]).toEqual([status, why])
      expect(res.headers.get('retry-after')).toBe(why === 'busy' ? '5' : null)
    }
  })

  test('there is no network in the program, and the SDK’s own functions work there', async () => {
    const a = await open(ann)
    expect(String((await json(api(a, 'api/net'))).said)).toContain('connect')
    const [id, name] = (await (await api(a, 'api/ids')).json()) as string[]
    expect([id?.startsWith('row_'), name]).toEqual([true, '台北'])
  })
})

test('a page cannot make up a webhook’s event, however it writes the path; a preview may try it', async () => {
  const at = ['api/hooks', 'api/hooks/pay', 'api//hooks/pay', 'api/%68ooks/pay', 'api/%2568ooks%2Fpay', 'api/HOOKS/pay']
  const a = await open(ann)
  for (const path of [...at, 'api/x/%2e%2e/hooks/pay', 'api/%5Chooks/pay', 'api/hooks/pay?x=1']) {
    const res = await api(a, path, { method: 'POST' })
    expect([path, res.status, res.headers.get('x-aina-error')]).toEqual([path, 403, 'not_allowed'])
  }
  expect(await (await api(a, 'api/hooksome')).text()).toBe('沒有這個路徑')
  const trial = await open(ann, app.versions[0]?.previewUrl ?? '')
  expect(await (await api(trial, 'api/hooks/pay', { method: 'POST' })).text()).toBe('沒有這個路徑')
})

describe('asking the outside', () => {
  test('the connections are told whose request it is, and only a live write may send one', async () => {
    const a = await open(ann)
    expect(await json(api(a, 'api/out', { method: 'POST' }))).toEqual({ did: 'done' })
    expect(outside.at(-1)?.caller).toMatchObject({ app: page, person: ann.id, mode: 'live' })
    expect(outside.at(-1)?.call).toMatchObject({ connection: 'weather', method: 'POST', path: '/v1' })
    const trial = await open(ann, app.versions[0]?.previewUrl ?? '')
    expect(await json(api(trial, 'api/out', { method: 'POST' }))).toEqual({ did: 'not_allowed' })
    expect(await json(api(trial, 'api/out'))).toEqual({ did: 'done' })
    expect(outside.at(-1)?.caller.mode).toBe('preview')
  })

  test('one run may send 100 and no more', async () => {
    expect(await json(api(await open(ann), 'api/many'))).toEqual({ done: 100, last: 'not_allowed' })
    expect(outside.length).toBe(100)
  })
})

describe('when something changes', () => {
  test('what is taken back in the middle of a request is gone for the next call', async () => {
    const b = await open(bo)
    meanwhile = () => s.world.ok(ann.session, 'members.remove', { projectId: project, userId: bo.id })
    // Nobody waits for the rest of it either.
    expect((await api(b, 'api/mid')).status).toBe(404)
    expect(backend.asked.map((a) => a.code)).toEqual([null, null, 'not_found'])
    expect((await api(b, 'api/rows')).status).toBe(404)
    expect(backend.units().filter((u) => u.who === bo.id)).toEqual([])
    s.world.grant(bo, project, 'use', ann)
  })

  test('a disabled account’s process ends, and its page gets nothing', async () => {
    const b = await open(bo)
    await api(b, 'api/rows')
    const his = () => backend.units().filter((u) => u.who === bo.id).length
    expect(his()).toBe(1)
    await s.world.ok(root.session, 'admin.set_disabled', { userId: bo.id, disabled: true })
    expect(his()).toBe(0)
    expect((await api(b, 'api/rows')).status).toBe(401)
    await s.world.ok(root.session, 'admin.set_disabled', { userId: bo.id, disabled: false })
  })

  test('an account the identity service turns off: what it has under way is over once that is answered', async () => {
    const { token } = await s.world.ok<{ token: string }>(root.session, 'admin.issue_scim_token', {})
    const scim = (method: string, path: string, body: object) =>
      s.fetch(`${s.site}/scim/v2${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' },
        body: JSON.stringify(body),
      })
    const { id } = await json(scim('POST', '/Users', { externalId: 'bo', userName: 'bo' }))
    s.world.aina.aina.identities.link({
      ...{ issuer: sso.issuer, subject: 'bo', userId: bo.id },
      ...{ label: null, joinedBy: null, at: new Date().toISOString() },
    })
    const turn = (active: boolean) =>
      scim('PATCH', `/Users/${id}`, { Operations: [{ op: 'replace', value: { active } }] })
    meanwhile = () => new Promise(() => undefined)
    const answer = api(await open(bo), 'api/mid')
    await until(() => outside.length === 1)
    const { status } = await turn(false)
    expect([status, backend.units().filter((u) => u.who === bo.id)]).toEqual([200, []])
    expect((await answer).status).toBe(404)
    await turn(true)
  })

  test('after a new version goes live the old page is told, and the old processes get to finish', async () => {
    const old = await open(ann)
    await api(old, 'api/rows')
    const changed = program().replace('沒有這個路徑', '新版沒有這個路徑')
    let next = await write({ [`${app.folder}/server/index.ts`]: changed })
    const first = app.versions[0]
    expect(next.versions[0]?.buildId).not.toBe(first?.buildId)
    // Only the server side differs, and it goes live with the page.
    meanwhile = () => goLive(next.versions[0]?.buildId)
    backend.ended.length = 0
    // Under way while the version changed: it goes on.
    expect(await json(api(old, 'api/mid'))).toEqual({ before: 'done', after: 'done' })
    expect(backend.ended.map((u) => u.graceMs)).toContain(30_000)
    const res = await api(old, 'api/rows')
    expect([res.status, res.headers.get('x-aina-error')]).toEqual([409, 'updated'])
    expect(await (await api(await open(ann), 'api/nothing')).text()).toBe('新版沒有這個路徑')
    // Back to the one before: its program with it.
    await goLive(first?.buildId)
    expect(await (await api(await open(ann), 'api/nothing')).text()).toBe('沒有這個路徑')
    next = await overview(s.world, ann.session, project, page)
    expect(next.live?.buildId).toEqual(first?.buildId)
  })

  test('a version that only declares less gives what is under way as long, and has a process of its own', async () => {
    const [first, declares] = [app.versions[0], `${app.folder}/aina.json`]
    const less = await write({ [declares]: ainaJson({ read: [trips] }) })
    const go = Promise.withResolvers<void>()
    meanwhile = () => go.promise
    const answer = api(await open(ann), 'api/mid')
    await until(() => outside.length === 1)
    backend.ended.length = 0
    const mine = () => backend.units().filter((u) => u.who === ann.id && u.mode === 'live')
    await goLive(less.versions[0]?.buildId)
    expect(backend.ended.filter((u) => u.who === ann.id).map((u) => u.graceMs)).toEqual([30_000])
    expect((await api(await open(ann), 'api/rows')).status).toBe(200)
    expect(new Set(mine().map((u) => u.build)).size).toBe(2)
    go.resolve()
    expect(await json(answer)).toEqual({ before: 'done', after: 'done' })
    expect(mine().map((u) => String(u.build))).toEqual([String(less.versions[0]?.buildId)])
    await write({ [declares]: ainaJson({ write: [trips, notes] }) })
    await goLive(first?.buildId)
  })

  test('back to a version whose last requests are still finishing: it answers at once', async () => {
    const { live: first, versions } = await overview(s.world, ann.session, project, page)
    const other = versions.find((v) => v.buildId !== first?.buildId)
    const go = Promise.withResolvers<void>()
    meanwhile = () => go.promise
    const answer = api(await open(ann), 'api/mid')
    await until(() => outside.length === 1)
    await goLive(other?.buildId)
    await goLive(first?.buildId)
    expect((await api(await open(ann), 'api/rows')).status).toBe(200)
    go.resolve()
    expect(await json(answer)).toEqual({ before: 'done', after: 'done' })
  })

  test('taken down, deleted, rewound or archived: its processes end', async () => {
    const running = async () => {
      await api(await open(ann), 'api/rows')
      expect(backend.units().length).toBeGreaterThan(0)
    }
    const version = app.versions[0]?.buildId
    await running()
    await goLive(null)
    // A preview is of one version and stays; nobody runs the live one.
    expect(backend.units().filter((u) => u.mode === 'live')).toEqual([])
    await goLive(version)

    await running()
    await s.world.ok(ann.session, 'tree.delete_node', { projectId: project, basis: await clock(), nodeId: page })
    expect(backend.units()).toEqual([])
    await s.world.ok(ann.session, 'tree.restore_node', { projectId: project, basis: await clock(), nodeId: page })

    const { id } = await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
      projectId: project,
      name: '之前',
    })
    await running()
    await s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
    expect(backend.units()).toEqual([])

    await running()
    await s.world.ok(ann.session, 'projects.retire', { projectId: project })
    expect(backend.units()).toEqual([])
    await s.world.ok(ann.session, 'projects.activate', { projectId: project })
  })
})

describe('one person with two logins', () => {
  const twice = async () => {
    const logins = [s.world.login(ann.id), s.world.login(ann.id)]
    const [first, second] = await Promise.all(logins.map((secret) => visitor(s, secret).open(live)))
    if (!first || !second) throw new Error('nothing opened')
    const logout = (n: number) => {
      const session = sessionFromLogin(s.world.aina.aina, logins[n] ?? '', { kind: 'web' })
      if (!session) throw new Error('already logged out')
      return s.world.ok(session, 'account.logout', {})
    }
    return { first, second, logout }
  }
  const mine = () => backend.units().filter((u) => u.who === ann.id)

  test('the one that logs out loses what is still coming, and the other goes on in the same process', async () => {
    for (const [leaves, stays] of [
      ['first', 'second'],
      ['second', 'first'],
    ] as const) {
      await s.world.aina.backends.stopProject(project)
      backend.ended.length = 0
      const two = await twice()
      // In this order: whoever came last must not be the only one that counts.
      const streams = { first: await api(two.first, 'api/stream'), second: await api(two.second, 'api/stream') }
      const [going, staying] = [streams[leaves].body?.getReader(), streams[stays].body?.getReader()]
      for (const reader of [going, staying]) expect((await reader?.read())?.done).toBe(false)
      expect(mine().length).toBe(1)

      await two.logout(leaves === 'first' ? 0 : 1)
      expect(
        await going?.read().then(
          (r) => r.done,
          () => 'broken off',
        ),
      ).toBe('broken off')
      expect((await api(two[leaves], 'api/rows')).status).toBe(401)
      const more = await Promise.race([staying?.read().catch(() => 'broken off'), Bun.sleep(200).then(() => 'open')])
      expect([leaves, more, mine().length, backend.ended]).toEqual([leaves, 'open', 1, []])
      expect((await api(two[stays], 'api/rows')).status).toBe(200)

      // Nobody is left in it.
      await two.logout(stays === 'first' ? 0 : 1)
      expect(mine()).toEqual([])
      expect(
        await staying?.read().then(
          (r) => r.done,
          () => 'broken off',
        ),
      ).toBe('broken off')
    }
  })

  test('a request under way when its login ends can do nothing more', async () => {
    const secret = s.world.login(ann.id)
    const of = await visitor(s, secret).open(live)
    const before = await rowsNamed('之後')
    // Straight into the store, so that nothing but the next call of the program can notice.
    meanwhile = async () => {
      const { actor } = sessionFromLogin(s.world.aina.aina, secret, { kind: 'web' }) ?? {}
      if (actor?.kind === 'human') s.world.aina.aina.deleteLogin(actor.loginId)
    }
    await api(of, 'api/work', { method: 'POST' })
    await until(() => askedFor('GET weather').length === 2)
    // Its person still may, so this is not about the project: the Session is made anew.
    expect(askedFor('database.write_rows').map((a) => a.code)).toEqual([null, 'not_found'])
    expect([outside.length, await rowsNamed('之後')]).toEqual([1, before])
  })
})

describe('an agent that tries the live version out, in the middle of a request', () => {
  test('the tab an agent tries the app out in is never asked to install it', async () => {
    const tab = await openTab(agent)
    const headers: [string, string][] = [
      ['sec-fetch-dest', 'document'],
      ['sec-fetch-mode', 'navigate'],
      ['sec-fetch-site', 'same-origin'],
    ]
    const page = await browser.ask(tab, { path: `/${installQuery}`, headers })
    expect([page?.status, page?.text.includes('<iframe'), page?.text.includes('安裝')]).toEqual([200, true, false])
  })

  test('left alone, it writes', async () => {
    const tab = await openTab(agent)
    expect((await fromTab(tab, 'api/work', 'POST'))?.text).toBe('做完了')
    expect(await rowsNamed('之後')).toBe(1)
    const row = await newRow()
    expect((await fromTab(tab, `api/page?row=${row}&value=1`, 'POST'))?.text).toBe('{"did":"done"}')
  })

  const logs = async () => {
    const at = { projectId: project, nodeId: page, limit: 100 }
    type Runs = { runs: { request: string; note?: string }[] }
    return (await s.world.ok<Runs>(s.world.agentSession(agent), 'apps.logs', at)).runs
  }

  /** Straight into the store, so that nothing but the next call of the program can notice. */
  const taken: [string, (agent: TestAgent) => void, code: string][] = [
    ['a person takes over', (a) => s.world.aina.aina.setBrowserState(a.id, project, 'human'), 'not_allowed'],
    ['it is paused', (a) => s.world.aina.aina.setBrowserState(a.id, project, 'paused'), 'not_allowed'],
    [
      'it may not use the browser any more',
      (a) => s.world.aina.aina.updateAgent(a.id, { name: 'x', canCreateProjects: true, canBrowse: false }),
      'not_found',
    ],
    [
      'its token is taken back',
      (a) => {
        for (const t of s.world.aina.aina.tokensOf(a.id)) s.world.aina.aina.revokeToken(t.id)
      },
      'not_found',
    ],
    [
      'its person keeps it out of this project',
      (a) => s.world.aina.aina.setAgentProject(a.id, project, 'private'),
      'not_found',
    ],
    ['it may only read here now', (a) => s.world.aina.aina.setAgentProject(a.id, project, 'read'), 'not_found'],
    ['it is for other projects only', (a) => s.world.aina.aina.setAgentScope(a.id, 'listed'), 'not_found'],
  ]
  test('its program sends nothing out but GET and HEAD, live version or not', async () => {
    const tab = await openTab(agent)
    expect((await fromTab(tab, 'api/out', 'POST'))?.text).toBe('{"did":"not_allowed"}')
    expect(outside).toEqual([])
    expect((await fromTab(tab, 'api/out'))?.text).toBe('{"did":"done"}')
    expect(outside.map((o) => [o.call.method, o.caller.mode])).toEqual([['GET', 'preview']])
  })

  test('it has a process of its own, in the share of the person it belongs to', async () => {
    await fromTab(await openTab(agent), 'api/headers')
    const { share } = backend.seen.at(-1) ?? {}
    await api(await open(ann), 'api/headers')
    expect([share, backend.seen.at(-1)?.share]).toEqual([ann.id, ann.id])
    expect(backend.units().map((u) => u.who)).toEqual(expect.arrayContaining([`agent:${agent.id}`, ann.id]))
  })

  test('while a person is in control only requests that read get to the program', async () => {
    const tab = await openTab(agent)
    for (const [stop, go] of [
      ['take', 'give_back'],
      ['pause', 'resume'],
    ] as const) {
      const control = (to: string) =>
        s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to })
      await control(stop)
      const seen = backend.seen.length
      const refused = await fromTab(tab, 'api/headers', 'POST')
      expect([stop, refused?.status, refused?.headers.get('x-aina-error')]).toEqual([stop, 409, 'not_allowed'])
      expect(backend.seen.length).toBe(seen)
      expect((await fromTab(tab, 'api/headers'))?.status).toBe(200)
      // The page keeps this for as long as it is open, and it is not for good.
      expect(JSON.parse((await fromTab(tab, '_aina/me'))?.text ?? '')).toMatchObject({ value: { canWrite: true } })
      await control(go)
      expect((await fromTab(tab, 'api/headers', 'POST'))?.status).toBe(200)
    }
  })

  test('what a person does about it breaks off what it has under way, whatever the program is waiting for', async () => {
    const { ok } = s.world
    const control = (to: string) => (a: TestAgent) =>
      ok(ann.session, 'browser.control', { projectId: project, agentId: a.id, to })
    const ways: [string, (a: TestAgent) => Promise<unknown>, status: number][] = [
      ['take', control('take'), 409],
      ['pause', control('pause'), 409],
      [
        'browser',
        (a) =>
          ok(ann.session, 'agents.update', { agentId: a.id, name: 'x', canCreateProjects: true, canBrowse: false }),
        404,
      ],
      [
        'token',
        async (a) => {
          for (const t of s.world.aina.aina.tokensOf(a.id)) {
            await ok(ann.session, 'agents.revoke_token', { tokenId: t.id })
          }
        },
        404,
      ],
      [
        'project',
        (a) => ok(ann.session, 'agents.set_project_access', { agentId: a.id, projectId: project, access: 'private' }),
        404,
      ],
    ]
    for (const [what, act, status] of ways) {
      const by = s.world.agent(ann, what)
      const tab = await openTab(by)
      outside.length = 0
      meanwhile = () => new Promise(() => undefined)
      const answer = fromTab(tab, 'api/work', 'POST')
      await until(() => outside.length === 1)
      await act(by)
      expect([what, (await answer)?.status]).toEqual([what, status])
      expect([what, backend.units().filter((u) => u.who === `agent:${by.id}`)]).toEqual([what, []])
    }
  })

  const closing: [string, (a: TestAgent, tab: AgentTab) => unknown][] = [
    [
      'the person closes all of the agent’s tabs',
      (a) => s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: a.id, to: 'close' }),
    ],
    [
      'the person closes that tab',
      (_, { tab }) => s.world.ok(ann.session, 'browser.close_tab', { projectId: project, tab }),
    ],
    [
      'the agent closes it',
      (a, { tab }) => {
        const act = { projectId: project, tab, action: 'close', reason: '試完了' }
        return s.world.ok(s.world.agentSession(a), 'browser.act', act)
      },
    ],
    ['the page closes itself', (a, tab) => browser.tabs(tab.profile, a.id, [])],
    ['the browser closes, and its tabs are kept for later', (a, tab) => browser.tabs(tab.profile, a.id, [tab], false)],
    ['the browser program goes', () => browser.leave()],
  ]
  for (const [what, close] of closing) {
    test(`${what}: what the page had under way can do nothing more, and its process ends`, async () => {
      const by = s.world.agent(ann, what)
      const tab = await openTab(by)
      browser.tabs(tab.profile, by.id, [tab])
      const before = await rowsNamed('之後')
      const go = Promise.withResolvers<void>()
      meanwhile = () => go.promise
      void fromTab(tab, 'api/work', 'POST')
      await until(() => outside.length === 1)
      await close(by, tab)
      await Bun.sleep(0)
      expect(backend.units().filter((u) => u.who === `agent:${by.id}`)).toEqual([])
      go.resolve()
      await until(() => askedFor('GET weather').length === 2)
      expect(askedFor('database.write_rows').map((a) => a.code)).toEqual([null, 'not_found'])
      expect([outside.length, await rowsNamed('之後')]).toEqual([1, before])
    })
  }

  for (const [what, close] of closing.filter(([w]) => /closes (that tab|it)$/.test(w))) {
    test(`${what}, and the browser program does not answer: its page is refused at once, until that has failed`, async () => {
      const by = s.world.agent(ann, `沒回應 ${what}`)
      const tab = await openTab(by)
      const before = await rowsNamed('之後')
      const go = Promise.withResolvers<void>()
      meanwhile = () => go.promise
      void fromTab(tab, 'api/work', 'POST')
      await until(() => outside.length === 1)
      const answer = Promise.withResolvers<void>()
      browser.next.closed = answer.promise
      const closed = Promise.resolve(close(by, tab)).then(
        () => 'closed',
        () => 'failed',
      )
      try {
        await until(() => !backend.units().some((u) => u.who === `agent:${by.id}`))
        go.resolve()
        await until(() => askedFor('GET weather').length === 2)
        meanwhile = null
        expect(await fromTab(tab, 'api/work', 'POST')).toBeNull()
        expect([outside.length, await rowsNamed('之後')]).toEqual([1, before])
      } finally {
        answer.reject(new BrowserFailure('timeout'))
        browser.next.closed = null
      }
      expect(await closed).toBe('failed')
      tab.token = metaOf((await browser.ask(tab, { path: '/' }))?.text ?? '')?.token
      expect((await fromTab(tab, 'api/rows'))?.status).toBe(200)
    })
  }

  test('an agent that names another agent’s tab to close ends nothing of it', async () => {
    const tab = await openTab(agent)
    const act = { projectId: project, tab: tab.tab, action: 'close', reason: '關錯了' }
    await s.world.invoke(s.world.agentSession(s.world.agent(ann, '別人')), 'browser.act', act)
    expect((await fromTab(tab, 'api/rows'))?.status).toBe(200)
  })

  test('a tab whose browser closed works again once it is back', async () => {
    const by = s.world.agent(ann, '再打開')
    const tab = await openTab(by)
    browser.tabs(tab.profile, by.id, [tab])
    browser.tabs(tab.profile, by.id, [tab], false)
    expect((await fromTab(tab, 'api/rows'))?.status).toBe(200)
  })

  test('while a person is in control nothing goes out for it, GET neither, and it reads Aina as before', async () => {
    const control = (to: string) =>
      s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to })
    for (const version of ['live', 'preview'] as const) {
      const tab = await openTab(agent, version)
      for (const [stop, go] of [
        ['take', 'give_back'],
        ['pause', 'resume'],
      ] as const) {
        await control(stop)
        outside.length = 0
        const [out, rows] = [await fromTab(tab, 'api/out'), await fromTab(tab, 'api/rows')]
        expect([version, stop, out?.text, rows?.status, outside]).toEqual([version, stop, '{"did":"held"}', 200, []])
        await control(go)
        expect((await fromTab(tab, 'api/out'))?.text).toBe('{"did":"done"}')
      }
    }
  })

  test('what a person types while in control is in no record of its server, and not in its memory afterwards', async () => {
    const typed = '私底下打的字'
    const control = (to: string) =>
      s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to })
    for (const version of ['live', 'preview'] as const) {
      const tab = await openTab(agent, version)
      const type = (more = '') => fromTab(tab, `api/typed?text=${encodeURIComponent(typed)}${more}`)
      await fromTab(tab, 'api/typed?text=before')
      await control('take')
      outside.length = 0
      backend.printing = typed
      // Answered as ever: the person's page goes on.
      expect(JSON.parse((await type('&later=1'))?.text ?? '')).toEqual([typed, 'before'])
      await type('&throw=1')
      await fromTab(tab, `api/${encodeURIComponent(typed)}`)
      await control('give_back')
      backend.printing = ''
      expect([version, (await fromTab(tab, 'api/typed'))?.text]).toEqual([version, '[]'])
      await Bun.sleep(400)
      expect(outside).toEqual([])
      const runs = await logs()
      expect(JSON.stringify(runs)).not.toContain(typed)
      expect(JSON.stringify(runs)).not.toContain(encodeURIComponent(typed))
      expect(runs.slice(0, 3).map((r) => r.note ?? r.request)).toEqual([
        'GET /api/typed',
        text.apps.backend.leftOut,
        'GET /api/typed',
      ])
    }
  })

  test('what the agent waits for from its server is over once a person has the tab', async () => {
    const control = (to: string) =>
      s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to })
    const tab = await openTab(agent, 'preview')
    for (const ask of [
      { path: '/api/wait' },
      { path: '/api/wait?throw=1' },
      { path: '/api/stream' },
      { event: 'scheduled' },
    ] as const) {
      const input = { projectId: project, nodeId: page, version: 'preview', ...ask }
      const answer = s.world.invoke(s.world.agentSession(agent), 'apps.call', input)
      await Bun.sleep(100)
      await control('take')
      expect((await fromTab(tab, `api/typed?text=${encodeURIComponent('私底下打的字')}`))?.status).toBe(200)
      const got = await answer
      // Told why, and not that something went wrong here.
      expect([ask, !got.ok && got.error.code === 'internal']).toEqual([ask, false])
      expect([ask, JSON.stringify(got).includes('私底下')]).toEqual([ask, false])
      await control('give_back')
    }
  })

  test('what is on its way out for a GET when a person takes over is stopped, and the request goes on', async () => {
    const tab = await openTab(agent)
    const go = Promise.withResolvers<void>()
    meanwhile = () => go.promise
    const answer = fromTab(tab, 'api/out')
    await until(() => outside.length === 1)
    await s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to: 'take' })
    const stopped = outside[0]?.signal.aborted
    go.resolve()
    const { text: said } = (await answer) ?? {}
    await s.world.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to: 'give_back' })
    expect([stopped, said]).toEqual([true, '{"did":"held"}'])
  })

  for (const [what, take, code] of taken) {
    test(`${what}: nothing more is written or sent in its name`, async () => {
      const by = s.world.agent(ann, what)
      const tab = await openTab(by)
      const before = await rowsNamed('之後')
      meanwhile = async () => take(by)
      await fromTab(tab, 'api/work', 'POST')
      await until(() => askedFor('GET weather').length === 2)
      expect(backend.asked.filter((a) => a.what !== 'apps.versions')).toEqual([
        { what: 'database.write_rows', code: null },
        { what: 'GET weather', code: null },
        { what: 'database.write_rows', code },
        { what: 'GET weather', code: code === 'not_allowed' ? 'held' : code },
      ])
      expect(outside.length).toBe(1)
      expect(await rowsNamed('之後')).toBe(before)
    })

    test(`${what} while a page is parsed: it is not written`, async () => {
      const by = s.world.agent(ann, what)
      const tab = await openTab(by)
      const [first, second] = [await newRow(), await newRow()]
      await fromTab(tab, `api/page?row=${first}&value=before`, 'POST')
      backend.asked.length = 0
      backend.onAsk = (asked) => asked === 'database.add_doc' && take(by)
      await fromTab(tab, `api/page?row=${second}&value=after`, 'POST')
      await until(() => askedFor('database.add_doc').length > 0)
      expect(askedFor('database.add_doc')).toEqual([{ what: 'database.add_doc', code }])
      expect([await pageOf(first), await pageOf(second)]).toEqual(['before', null])
    })

    test(`${what} while a page is parsed for the app’s page itself: it is not written`, async () => {
      const by = s.world.agent(ann, what)
      const tab = await openTab(by)
      const write = async (rowId: string) => {
        const input = { basis: await clock(), nodeId: notes, rowId, markdown: '頁面寫的' }
        const at = { path: '/_aina/api/database.add_doc', method: 'POST' }
        return JSON.parse((await browser.ask(tab, at, JSON.stringify(input)))?.text ?? '')
      }
      const [first, second] = [await newRow(), await newRow()]
      expect(await write(first)).toMatchObject({ ok: true })
      inNextWrite(s.world.aina.gate, () => take(by))
      expect(await write(second)).toMatchObject({ ok: false, error: { code } })
      expect([await pageOf(first), await pageOf(second)]).toEqual(['頁面寫的', null])
    })
  }
})

test('what a person’s page began to write is written, though they log out or an agent’s tab is taken over', async () => {
  const secret = s.world.login(ann.id)
  const of = await visitor(s, secret).open(live)
  const row = await newRow()
  inNextWrite(s.world.aina.gate, () => {
    s.world.aina.aina.setBrowserState(agent.id, project, 'human')
    const { actor } = sessionFromLogin(s.world.aina.aina, secret, { kind: 'web' }) ?? {}
    if (actor?.kind === 'human') s.world.aina.aina.deleteLogin(actor.loginId)
  })
  const input = { basis: await clock(), nodeId: notes, rowId: row, markdown: '小安寫的' }
  const res = await api(of, '_aina/api/database.add_doc', { method: 'POST', body: JSON.stringify(input) })
  s.world.aina.aina.setBrowserState(agent.id, project, 'on')
  expect([res.status, await json(res)]).toMatchObject([200, { ok: true }])
  expect(await pageOf(row)).toBe('小安寫的')
  expect((await api(of, '_aina/me')).status).toBe(401)
})

describe('a rewind', () => {
  // It was closed to them when the app was deleted above.
  beforeAll(() => openTo(s.world, ann, project, page, 'members'))

  const point = async () =>
    (
      await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
        projectId: project,
        name: '之前',
      })
    ).id
  /** A request in the middle of its work, until `go`. */
  const working = async () => {
    const go = Promise.withResolvers<void>()
    meanwhile = () => go.promise
    const answer = api(await open(ann), 'api/work', { method: 'POST' })
    await until(() => outside.length === 1)
    return { answer, go: () => go.resolve() }
  }

  test('waits until every process has ended, and nothing they ask for or that is new gets through', async () => {
    const [id, before] = [await point(), await rowsNamed('之前')]
    const { answer, go } = await working()
    expect(await rowsNamed('之前')).toBe(before + 1)
    const ended = Promise.withResolvers<void>()
    backend.ending = ended.promise
    let done = false
    const rewinding = s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id }).then(() => {
      done = true
    })
    // The process is still there, and its request is over all the same.
    const cut = await answer
    expect([cut.status, cut.headers.get('x-aina-error')]).toEqual([503, 'busy'])
    go()
    await until(() => askedFor('GET weather').length === 2)
    expect(askedFor('database.write_rows').map((a) => a.code)).toEqual([null, 'not_found'])
    expect(askedFor('GET weather').map((a) => a.code)).toEqual([null, 'not_found'])
    const seen = backend.seen.length
    expect((await api(await open(bo), 'api/rows')).status).toBe(503)
    expect([backend.seen.length, done, await rowsNamed('之前')]).toEqual([seen, false, before + 1])
    ended.resolve()
    await rewinding
    expect([await rowsNamed('之前'), backend.units()]).toEqual([before, []])
    expect((await api(await open(bo), 'api/rows')).status).toBe(200)
  })

  test('what they had already begun to write is not written after it', async () => {
    const row = await newRow()
    const id = await point()
    let rewinding: Promise<unknown> | null = null
    // While what it says is parsed, which takes a process of its own.
    backend.onAsk = (asked) => {
      if (asked !== 'database.add_doc') return
      rewinding ??= s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
    }
    await (await addPage(await open(ann), row, 'late')).text()
    await until(() => askedFor('database.add_doc').length > 0)
    await rewinding
    expect(askedFor('database.add_doc')).toEqual([{ what: 'database.add_doc', code: 'not_found' }])
    expect(await pageOf(row)).toBeNull()
  })

  test('does nothing when it is not certain that they have', async () => {
    const [id, before] = [await point(), await rowsNamed('之前')]
    const { answer, go } = await working()
    backend.ending = Promise.reject(new Error('no answer'))
    const refused = await s.world.invoke(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
    expect(refused).toMatchObject({ ok: false, error: { message: text.apps.backend.notStopped } })
    go()
    await answer
    expect(await rowsNamed('之前')).toBe(before + 1)
  })

  test('is given up when what runs programs does not answer, and says why', async () => {
    const [id, before] = [await point(), await rowsNamed('之前')]
    const { answer, go } = await working()
    const never = Promise.withResolvers<void>()
    backend.ending = never.promise
    const { waitMs } = endPolicy
    endPolicy.waitMs = 200
    const refused = await s.world
      .invoke(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
      .finally(() => Object.assign(endPolicy, { waitMs }))
    expect(refused).toMatchObject({ ok: false, error: { code: 'not_allowed', message: text.apps.backend.notStopped } })
    go()
    await answer
    expect(await rowsNamed('之前')).toBe(before + 1)
    never.resolve()
    expect((await api(await open(bo), 'api/rows')).status).toBe(200)
  })

  test('ends the processes of a version that was replaced and may still finish', async () => {
    const { live: now, versions } = await overview(s.world, ann.session, project, page)
    const other = versions.find((v) => v.buildId !== now?.buildId)
    const [id, before] = [await point(), await rowsNamed('之前')]
    const { answer, go } = await working()
    expect(await goLive(other?.buildId)).toMatchObject({ ok: true })
    expect(backend.units().length).toBe(1)
    await s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
    expect([(await answer).status, backend.units()]).toEqual([503, []])
    go()
    await until(() => askedFor('GET weather').length === 2)
    expect(askedFor('database.write_rows').map((a) => a.code)).toEqual([null, 'not_found'])
    expect(await rowsNamed('之前')).toBe(before)
  })
})

describe('without a server side, or anything to run it', () => {
  test('an app with none answers api/ like any address that is not there, and visitors are told the same', async () => {
    const { live: none } = await overview(s.world, ann.session, project, plain)
    const other = await open(ann, none?.url ?? '')
    const missing = await api(other, 'api/rows')
    const { link } = await openTo(s.world, ann, project, page, 'link')
    s.advance(60_000)
    const guest = await visitor(s, null).open(new URL(link ?? '').pathname)
    const theirs = await api(guest, 'api/rows')
    expect([missing.status, theirs.status]).toEqual([404, 404])
    expect(await theirs.text()).toBe(await missing.text())
    await openTo(s.world, ann, project, page, 'members')
  })

  test('without the service a version with a server side cannot go live, and others can', async () => {
    const version = app.versions[0]?.buildId
    backend.off = '這台沒開'
    const refused = await goLive(version)
    expect(!refused.ok && refused.error.message).toBe('這台沒開')
    expect((await overview(s.world, ann.session, project, page)).backendOff).toBe('這台沒開')
    const other = await overview(s.world, ann.session, project, plain)
    expect(other.backendOff).toBeNull()
    expect(await goLive(null, plain)).toMatchObject({ ok: true })
    expect(await goLive(other.versions[0]?.buildId, plain)).toMatchObject({ ok: true })
  })

  test('a program that cannot be loaded, or uses what only a page has, does not build', async () => {
    const issues = async (source: string) => {
      const next = await write({ [`${app.folder}/server/index.ts`]: source })
      return next.latest?.issues.map((i) => i.message).join('\n') ?? ''
    }
    const thrown = await issues("const x: string = 'a'\nthrow new Error('一載入就壞')\nexport default {}")
    expect(thrown).toContain('一載入就壞')
    expect(thrown).toContain(`${app.folder}/server/index.ts:2:`)
    expect(await issues('export default {}')).toContain('export default')
    expect(await issues('export const fetch = 1')).toContain('export default')
    expect(await issues("import 'react'\nexport default { fetch: () => new Response() }")).toContain('react')
    expect(await issues("import '../src/main.css'\nexport default { fetch: () => new Response() }")).not.toBe('')
    const fine = await write({ [`${app.folder}/server/index.ts`]: program() })
    expect(fine.latest?.issues).toEqual([])
  })

  test('closing the server stops whatever runs', async () => {
    await s.world.aina.backends.stop()
    expect(backend.stopped).toBe(true)
  })
})
