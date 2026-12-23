/**
 * The server side of an app (docs/decisions/28): what reaches the program, what its answer can do at Aina's
 * address, and what the program can ask of Aina. The program runs in this process (testing/backend-runner.ts);
 * keeping programs apart is the runner's work and is tested with the real one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AppConnections, ConnectCaller } from '../actions/app-connections'
import type { AppOverview } from '../apps/service'
import { apiSignature } from '../auth/apps'
import type { EnvCall } from '../backend/contract'
import type { NodeId, ProjectId } from '../core/ids'
import {
  type Checkout,
  checkout,
  createNode,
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
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

setDefaultTimeout(30_000)

const backend = createInProcessRunner()
/** What the program asked the outside for, and something a test does in the middle of a request. */
const outside: { caller: ConnectCaller; call: Extract<EnvCall, { kind: 'connect' }> }[] = []
let meanwhile: (() => Promise<unknown>) | null = null
const connections: AppConnections = {
  async send(caller, call) {
    outside.push({ caller, call })
    await meanwhile?.()
    return { kind: 'response', status: 200, headers: [], body: new Blob(['外面']).stream() }
  },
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
let page: NodeId
let plain: NodeId
let repo: Checkout
let app: AppOverview
let live: string

const program = () => `
import { links, newRowId } from '@aina/sdk'
const trips = '${trips}'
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
      case '/api/boom': throw new Error('壞掉了')
      case '/api/ids': return Response.json([newRowId(), links(['台北 (row_1)'])[0].name])
      default: return new Response('沒有這個路徑', { status: 404 })
    }
  },
}
`

const write = async (files: Record<string, string>, of: NodeId = page) => {
  await repo.git('pull', '-q', '--rebase')
  repo.write(files)
  const r = await repo.push('改')
  if (r.code !== 0) throw new Error(r.out)
  return overview(s.world, ann.session, project, of)
}
const open = async (who: TestUser, at = live) => visitor(s, s.world.login(who.id)).open(at)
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
  s = serveWorld({ backendRunner: backend.runner, appConnections: connections, sweepMs: 50 })
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('小薇')
  root = w.user('總管', { admin: true })
  project = await w.createProject(ann)
  w.grant(bo, project, 'use', ann)
  w.grant(vi, project, 'view', ann)
  agent = w.agent(ann, '小幫手')
  trips = await createNode(w, ann.session, project, 'database', '行程')
  secret = await createNode(w, ann.session, project, 'database', '薪資')
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  plain = await createNode(w, ann.session, project, 'app', '沒後端')
  repo = await checkout(s, project, w.agentToken(agent))
  app = await overview(w, ann.session, project, page)
  const other = await overview(w, ann.session, project, plain)
  await write({ [`${other.folder}/src/main.tsx`]: "document.title = '無'" }, plain)
  app = await write({
    [`${app.folder}/aina.json`]: JSON.stringify({ write: [trips] }),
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
  meanwhile = null
  outside.length = 0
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
    expect(await json(api(b, 'api/mid'))).toEqual({ before: 'done', after: 'not_found' })
    expect((await api(b, 'api/rows')).status).toBe(404)
    expect(backend.units().filter((u) => u.who === `u:${bo.id}`)).toEqual([])
    s.world.grant(bo, project, 'use', ann)
  })

  test('a disabled account’s process ends, and its page gets nothing', async () => {
    const b = await open(bo)
    await api(b, 'api/rows')
    await s.world.ok(root.session, 'admin.set_disabled', { userId: bo.id, disabled: true })
    expect(backend.units().filter((u) => u.who === `u:${bo.id}`)).toEqual([])
    expect((await api(b, 'api/rows')).status).toBe(401)
    await s.world.ok(root.session, 'admin.set_disabled', { userId: bo.id, disabled: false })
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
