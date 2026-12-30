import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AppOverview } from '../apps/service'
import { frameSandbox } from '../core/app-frame'
import { outsideHost } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
import { storeOf } from '../gate/gate'
import { ainaJson } from '../testing/aina-json'
import {
  type Checkout,
  checkout,
  createNode,
  type OpenedApp,
  onward,
  openTo,
  overview,
  publish,
  type ServedWorld,
  says,
  serveWorld,
  visitor,
} from '../testing/apps'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'
import { appPolicy, framePolicy } from './app-policy'
import { appFrameScript } from './pages'

// Every test here builds and pushes for real, which takes a while on a busy machine.
setDefaultTimeout(30_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let vi: TestUser
let agent: TestAgent
let project: ProjectId
let trips: NodeId
let notes: NodeId
let secret: NodeId
let page: NodeId
let repo: Checkout
let app: AppOverview
/** Where the live version is, and where the first one can be previewed. */
let live: string
let preview: string

const write = async (files: Record<string, string>, message = '改') => {
  // A page made since has put its template in the repo.
  await repo.catchUp()
  repo.write(files)
  const r = await repo.push(message)
  if (r.code !== 0) throw new Error(r.out)
  app = await overview(s.world, ann.session, project, page)
}
const loginOf = (u: TestUser) => visitor(s, s.world.login(u.id))

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('小薇')
  project = await w.createProject(ann)
  // Which version is live is said by the tests.
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'use', ann)
  w.grant(vi, project, 'view', ann)
  agent = w.agent(ann, '小幫手')
  trips = await createNode(w, ann.session, project, 'database', '行程')
  notes = await createNode(w, ann.session, project, 'database', '備註')
  secret = await createNode(w, ann.session, project, 'database', '薪資')
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  repo = await checkout(s, project, w.agentToken(agent))
  app = await overview(w, ann.session, project, page)
  const manifest = ainaJson({ read: [notes], write: [trips] })
  await write(
    { [`${app.folder}/aina.json`]: manifest, [`${app.folder}/src/main.tsx`]: "document.title = '一'" },
    '第一版',
  )
  preview = app.versions[0]?.previewUrl ?? ''
  await publish(w, ann, project, page, app.versions[0]?.buildId ?? null)
  await openTo(w, ann, project, page, 'members')
  app = await overview(w, ann.session, project, page)
  live = app.live?.url ?? ''
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

const rowsOf = (nodeId: NodeId) => ({ nodeId })
const insert = (nodeId: NodeId, basis = 1000) => ({ nodeId, basis, rows: [{ cells: { 名稱: '清水寺' } }] })
const basis = async () =>
  (await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis

describe('opening an app', () => {
  test('a person who is logged in at Aina gets the page, with what it needs to ask for things itself', async () => {
    const b = loginOf(bo)
    const a = await b.open(`${live}list?tab=2`)
    expect(a.status).toBe(200)
    expect(a.body).toContain('<title>行程地圖</title>')
    expect(a.headers.getSetCookie()).toEqual([])
    expect(a.headers.get('access-control-allow-origin')).toBeNull()
    const script = await a.file(a.script())
    expect(script.headers.get('access-control-allow-origin')).toBe('*')
    expect(await script.text()).toContain('"一"')
    expect((await a.ask('me')).status).toBe(200)
    // The next page has the same address for the same file, so the browser has it already.
    expect((await b.open(live)).script()).toBe(a.script())
    expect((await loginOf(bo).open(live)).script()).not.toBe(a.script())
  })

  test('someone who is not logged in is sent to log in, and their way back is kept', async () => {
    const res = await visitor(s, null).request(`${live}list?tab=2`, { headers: says.opening })
    const to = new URL((await onward(res)) ?? '')
    expect(to.origin + to.pathname).toBe(`${s.site}/open-app`)
    expect(to.searchParams.get('to')).toBe(`${new URL(live).pathname}list?tab=2`)
    // A frame cannot show the login page, so it says what to do.
    const framed = await visitor(s, null).open(live)
    expect([framed.status, framed.meta]).toEqual([401, null])
    expect(framed.body).toContain('需要登入')
    expect(framed.body).toContain('data-login')
  })

  test('an app that moved by itself asks whoever holds the frame to put it in again', async () => {
    const res = await visitor(s, null).request(`${live}list`, { headers: says.moving })
    const body = await res.text()
    expect(body).toContain('/app/_aina/hop.js')
    expect(body).not.toContain('aina-app')
    // Safari does send the login along, and then there is nothing to ask for.
    expect(await (await loginOf(bo).request(`${live}list`, { headers: says.moving })).text()).toContain('aina-app')
  })

  test('no access, no such app, no such version and one that is not live all look the same', async () => {
    const w = s.world
    const stranger = w.user('路人')
    const draft = await createNode(w, ann.session, project, 'app', 'draft')
    await overview(w, ann.session, project, draft)
    const label = w.aina.aina.apps.hostOf(draft)?.label
    const look = async (who: TestUser | null, at: string, headers: Record<string, string>) => {
      const r = await visitor(s, who && w.login(who.id)).request(at, { headers })
      return { status: r.status, body: await r.text(), headers: { ...Object.fromEntries(r.headers), date: '' } }
    }
    for (const headers of [says.opening, says.framing]) {
      const missing = await look(ann, '/app/no-such-app/', headers)
      expect(missing.status).toBe(404)
      for (const [who, at] of [
        [stranger, live],
        [ann, `/app/${label}/`],
        [ann, `/app/${label}/preview/99/`],
        [bo, preview],
        [ann, '/app/'],
        [ann, '/app/_aina/'],
        [ann, '/app/No_Such/'],
      ] as const) {
        expect({ at, ...(await look(who, at, headers)) }).toEqual({ at, ...missing })
      }
      // Nor can someone who is not logged in tell. The page repeats the address they came for.
      const before = await look(null, '/app/no-such-app/', headers)
      const there = await look(null, live, headers)
      const named = (at: string) => encodeURIComponent(new URL(at, s.site).pathname)
      expect(there.body.replaceAll(named(live), named('/app/no-such-app/'))).toBe(before.body)
      expect(there.status).toBe(before.status)
    }
    const none = await s.fetch(`${s.site}/app/no-such-app/_aina/me`, { headers: says.asking })
    const some = await s.fetch(`${live}_aina/me`, { headers: says.asking })
    expect([some.status, await some.text()]).toEqual([none.status, await none.text()])
  })

  test('without the slash it goes to the address with one, whether or not there is an app', async () => {
    for (const label of [live.split('/').at(-2), 'no-such-app']) {
      const r = await s.fetch(`${s.site}/app/${label}?a=1`, { headers: says.opening })
      expect([r.status, r.headers.get('location')]).toEqual([308, `/app/${label}/?a=1`])
    }
  })
})

describe('the page around an app opened by itself', () => {
  const alone = async (url: string) => {
    const res = await loginOf(ann).request(url, { headers: says.opening })
    return { res, body: await res.text(), csp: res.headers.get('content-security-policy') ?? '' }
  }

  test('is the platform’s own, runs one script, and frames nothing but this app', async () => {
    const { res, body, csp } = await alone(`${live}list`)
    expect(res.status).toBe(200)
    expect(Object.fromEntries(csp.split('; ').map((r) => [r.split(' ')[0], r.slice(r.indexOf(' ') + 1)]))).toEqual({
      'default-src': "'none'",
      'script-src': `${s.site}/app/_aina/frame.js`,
      'style-src': `${s.site}/app/_aina/page.css`,
      'frame-src': live,
      'manifest-src': `${live}_aina/manifest.webmanifest`,
      'img-src': 'data:',
      'frame-ancestors': "'none'",
      'base-uri': "'none'",
      'form-action': "'none'",
      'object-src': "'none'",
    })
    expect(body).toContain(`data-base="${new URL(live).pathname}"`)
    expect(body).not.toContain('aina-app')
    expect(body.match(/<script/g)).toHaveLength(1)
    // The frame and what it holds are kept in by the same words.
    expect(body.match(/<iframe[^>]* sandbox="([^"]+)"/)?.[1]).toBe(frameSandbox)
    const inside = (await loginOf(ann).open(live)).headers.get('content-security-policy') ?? ''
    expect(inside.match(/sandbox ([^;]+)/)?.[1]).toBe(frameSandbox)
    for (const flag of ['same-origin', 'top-navigation', 'popups']) expect(frameSandbox).not.toContain(flag)
  })

  test('shows the title as text, whatever it says', async () => {
    const rename = async (title: string) => {
      const input = { projectId: project, nodeId: page, basis: await basis(), title }
      await s.world.ok(ann.session, 'tree.rename_node', input)
    }
    await rename(`</title><script src="/x.js"></script>" onload="alert(1)`)
    const { body } = await alone(live)
    expect(body.match(/<script[^>]*>/g)).toEqual(['<script src="/app/_aina/frame.js?l=zh-TW">'])
    expect(body.match(/<iframe[^>]*>/)?.[0]).toMatch(/title="[^"]*" sandbox="[^"]*" allow="[^"]*">$/)
    expect(body.match(/<\/title>/g)).toHaveLength(1)
    expect((await loginOf(ann).open(live)).body.match(/<script[^>]*>/g)).toHaveLength(1)
    await rename('行程地圖')
  })

  test('what @aina/ui needs of the page is there: forms, its style sheets, and the dark of the page around', async () => {
    const { headers, body } = await loginOf(ann).open(live)
    expect(
      headers
        .get('content-security-policy')
        ?.match(/sandbox ([^;]+)/)?.[1]
        ?.split(' '),
    ).toContain('allow-forms')
    expect(body).toContain('<meta property="csp-nonce">')
    expect(body).toContain('<meta name="color-scheme" content="light dark">')
    const css = await (await s.fetch(`${s.site}/app/_aina/page.css`)).text()
    expect(css).toMatch(/\.app-alone\{[^}]*color-scheme:light dark/)
  })

  test('listens to the app in its frame and nobody else, and only about places in this app', () => {
    const base = '/app/trip/'
    const inside = {}
    const put: string[] = []
    const shown: string[] = []
    let hear: (e: { source: unknown; data: unknown }) => void = () => undefined
    const frame = {
      contentWindow: inside,
      set src(path: string) {
        put.push(path)
      },
      cloneNode: () => frame,
      replaceWith: () => undefined,
    }
    const page = {
      document: { documentElement: { dataset: { base } }, querySelector: () => frame },
      location: {
        ...{ pathname: base, search: '', hash: '', href: `https://aina.test${base}` },
        reload: () => put.push('all of it'),
      },
      history: { replaceState: (_: unknown, __: string, path: string) => shown.push(path) },
      addEventListener: (name: string, f: typeof hear) => {
        if (name === 'message') hear = f
      },
    }
    new Function(...Object.keys(page), appFrameScript())(...Object.values(page))
    expect(put).toEqual([base])

    const forged = [
      ...['/', '/login', '//evil.example/', 'https://evil.example/', 'javascript:alert(1)', '/app/other/', '/app/trip'],
      ...[
        '/app/trip/../../login',
        '/app/trip/%2e%2e/other/',
        '/app/trip/..\\..\\login',
        `/app/trip/${'x'.repeat(5000)}`,
      ],
    ]
    for (const aina of ['at', 'load']) {
      for (const path of forged) hear({ source: inside, data: { aina, path } })
      // A frame of another site, or one the app put in itself, says the right words.
      for (const source of [{}, null, undefined]) hear({ source, data: { aina, path: `${base}list` } })
    }
    for (const data of [null, 'at', {}, { aina: 'open', path: base }, { aina: 'at' }, { aina: 'load', path: 3 }]) {
      hear({ source: inside, data })
    }
    expect([put, shown]).toEqual([[base], []])

    hear({ source: inside, data: { aina: 'at', path: `${base}list?a=1#b` } })
    hear({ source: inside, data: { aina: 'load', path: `${base}list` } })
    expect([put, shown]).toEqual([[base, `${base}list`], [`${base}list?a=1#b`]])
    // Without a login: put in by this page it comes along, unless it is over. Then all of it loads again.
    const login = { aina: 'login', path: `${base}map` }
    hear({ source: {}, data: login })
    hear({ source: inside, data: { aina: 'login', path: '/open-app' } })
    expect(put).toHaveLength(2)
    hear({ source: inside, data: login })
    hear({ source: inside, data: { aina: 'at', path: `${base}map` } })
    hear({ source: inside, data: login })
    expect(put.slice(2)).toEqual([`${base}map`, `${base}map`])
    hear({ source: inside, data: login })
    expect(put.at(-1)).toBe('all of it')
  })

  test('asks the person about an outside address the app in its frame sends, and never about Aina’s own', async () => {
    const { body } = await alone(live)
    // Unset, Aina is at this computer's own names.
    const own = ['localhost', '127.0.0.1', '[::1]']
    expect(body).toContain(`data-own="${own.join(' ')}"`)
    expect(body.match(/<dialog[^>]*>/g)).toHaveLength(1)
    expect((await overview(s.world, ann.session, project, page)).ownHosts).toEqual(own)

    const inside = {}
    const shown: string[] = []
    let hear: (e: { source: unknown; data: unknown }) => void = () => undefined
    const part = () => ({ textContent: '', setAttribute: () => undefined, removeAttribute: () => undefined })
    const parts = new Map<string, ReturnType<typeof part>>()
    const box = {
      querySelector: (name: string) => parts.get(name) ?? parts.set(name, part()).get(name),
      showModal: () => shown.push(parts.get('.leave-url')?.textContent ?? ''),
    }
    const frame = { contentWindow: inside, cloneNode: () => frame, replaceWith: () => undefined }
    const around = {
      document: {
        documentElement: { dataset: { base: '/app/trip/', own: 'aina.test nas.local' } },
        activeElement: frame,
        querySelector: (name: string) => (name === 'dialog' ? box : frame),
      },
      location: { pathname: '/app/trip/', search: '', hash: '', hostname: 'other.aina.test', href: live },
      navigator: { userActivation: { isActive: true } },
      addEventListener: (name: string, f: typeof hear) => {
        if (name === 'message') hear = f
      },
    }
    new Function(...Object.keys(around), appFrameScript())(...Object.values(around))
    const open = (url: string, source: unknown = inside) => hear({ source, data: { aina: 'open', url } })
    open('https://example.com/', {})
    // The person's focus is beside the app: whatever they pressed was not in it.
    around.document.activeElement = {} as typeof frame
    open('https://beside.example.com/')
    around.document.activeElement = frame
    for (const own of ['https://nas.local/', 'http://other.aina.test/', 'javascript:alert(1)']) open(own)
    expect(shown).toEqual([])
    open('https://example.com/a b')
    open('https://second.example.com/')
    expect(shown).toEqual(['https://example.com/a%20b'])
  })

  test('is given only to a browser that says it opens a page by itself', async () => {
    const { 'sec-fetch-dest': _, ...silent } = says.opening
    const others = ['iframe', 'frame', 'embed', 'object', 'empty', 'Document', 'x'].map((d) => ({
      ...says.opening,
      'sec-fetch-dest': d,
    }))
    for (const headers of [{}, silent, ...others]) {
      const res = await loginOf(ann).request(live, { headers })
      expect(res.headers.get('content-security-policy')).toEndWith(`sandbox ${frameSandbox}`)
      expect(await res.text()).toContain('aina-app')
    }
    for (const headers of [says.opening, says.framing]) {
      const res = await loginOf(ann).request(live, { headers })
      expect(res.headers.get('vary')).toContain('Sec-Fetch-Dest')
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    }
  })
})

describe('what keeps a page in', () => {
  test('it loads and reaches its own path, and only Aina frames it', async () => {
    const { headers } = await loginOf(bo).open(live)
    const csp = headers.get('content-security-policy') ?? ''
    for (const rule of ["default-src 'none'", `script-src ${live};`, "frame-ancestors 'self'", "worker-src 'none'"]) {
      expect(csp).toContain(rule)
    }
    expect(csp).toContain(`connect-src ${live} ${live.replace('http', 'ws')};`)
    expect(csp).not.toContain('unsafe')
    expect(csp).not.toContain('allow-same-origin')
    expect(headers.get('connection-allowlist')).toBe(`("${live}*" "${live.replace('http', 'ws')}*")`)
    expect(headers.get('x-robots-tag')).toBe('noindex')
  })

  test('Aina itself is framed by nobody and frames nothing but apps and files', async () => {
    const csp = (await s.fetch(`${s.site}/auth/methods`)).headers.get('content-security-policy') ?? ''
    expect(csp).toContain("frame-ancestors 'none'")
    const frames = csp.match(/frame-src ([^;]+)/)?.[1]?.split(' ') ?? []
    expect(frames).toContain(`${s.site}/app/`)
    for (const f of frames) expect(new URL(f).pathname).toMatch(/^\/(app|api\/files\/content)\/$/)
  })

  test('sites agreed to reach the app’s own page and nothing else, and only as host names', () => {
    const at = { origin: 'https://aina.test', base: '/app/trip/' }
    const own = ['aina.test', 'aina.example.org']
    const site = outsideHost('api.weather.example', own)
    if (!site) throw new Error('refused')
    const [without, agreed] = [appPolicy(at, [], own), appPolicy(at, [site], own)]
    expect(agreed['content-security-policy']).toMatch(/connect-src [^;]* https:\/\/api\.weather\.example;/)
    expect(agreed['connection-allowlist']).toContain('"https://api.weather.example/*"')
    for (const rule of ['script-src', 'style-src', 'frame-ancestors', 'form-action', 'sandbox']) {
      const of = (p: typeof without) => p['content-security-policy']?.split('; ').find((r) => r.startsWith(rule))
      expect(of(agreed)).toBe(of(without) ?? '')
    }
    const no = ['https://evil.example', 'evil.example; script-src *', 'evil.example/path', 'evil.example:444']
    no.push('*.evil.example', 'EVIL.example', 'localhost', '10.0.0.1', '[::1]', 'evil.example"', 'evil.example\n')
    no.push(
      '-evil.example',
      'evil..example',
      '',
      'evil.example.',
      'a.localhost',
      '127.0x1',
      'evil.example;',
      'evil.example,',
    )
    no.push('evil.example https://other.example', ...own)
    for (const bad of no) expect([bad, outsideHost(bad, own)]).toEqual([bad, null])
    // Every name of Aina's own, and not only the one this browser has it at, is left out however it got this far.
    const itself = own.map((name) => outsideHost(name, []) ?? site)
    expect(itself.map(String)).toEqual(own)
    expect(appPolicy(at, itself, own)).toEqual(without)
  })

  /**
   * Every way in under /app/, whoever asks and however. A new route is under a path tried here, so an
   * answer that goes out some other way than `handle` shows.
   */
  test('nothing at all goes out under /app/ without it', async () => {
    const w = s.world
    const opened = await w.createProject(ann, '開放的')
    const shared = await createNode(w, ann.session, opened, 'app', 'shared')
    await overview(w, w.agentSession(w.agent(ann, '寫的')), opened, shared)
    const { versions } = await overview(w, ann.session, opened, shared)
    await publish(w, ann, opened, shared, versions[0]?.buildId ?? null)
    const link = new URL((await openTo(w, ann, opened, shared, 'link')).link ?? '').pathname
    const v = await visitor(s, null).open(link)
    expect(v.status).toBe(200)
    const a = await loginOf(ann).open(live)
    const base = new URL(live).pathname
    const paths = [
      ...[link, link.slice(0, -1), `${link}list/3`, `${link}_aina/me`, `${link}_aina/api/database.tables`, v.script()],
      `${link.slice(0, -5)}aaaa/`,
      ...['/app', '/app/', '/app/x', '/app/%', '/app//', '/app/_aina', '/app/_aina/page.css', '/app/_aina/frame.js'],
      ...['/app/_aina/hop.js', '/app/_aina/none.js', '/app/no-such-app/', base.slice(0, -1), base, `${base}list/3`],
      ...[`${base}x.png`, `${base}sw.js`, `${base}preview`, `${base}preview/1`, `${base}preview/1/`, `${base}dev/`],
      ...[`${base}preview/99/`, `${base}preview/x/`, `${base}dev/@vite/client`, `${base}link/abc/`, `${base}api/x`],
      ...[`${base}_aina`, `${base}_aina/`, `${base}_aina/me`, `${base}_aina/renew`, `${base}_aina/error`],
      ...[`${base}_aina/api/database.tables`, `${base}_aina/api/none`, `${base}_aina/p/x/app.js`, a.script()],
      ...[`${base}_aina/file/a/1/b/c/1`, new URL(a.fileUrl('file_01JEXAMPLE0000000000000000', 1)).pathname],
    ]
    const token = { authorization: `Bearer ${a.meta?.token}` }
    const cookie = { cookie: `aina_login=${w.login(ann.id)}` }
    const asks: Record<string, string>[] = [
      {},
      ...[says.opening, says.framing, says.moving, says.asking].flatMap((h) => [h, { ...h, ...cookie }]),
      { ...says.asking, ...token },
      { ...says.asking, ...token, range: 'bytes=0-1', 'if-none-match': '*' },
      { ...says.asking, 'service-worker': 'script' },
      { ...cookie, 'sec-fetch-site': 'same-origin' },
      { origin: 'https://evil.example', ...token },
      { host: 'evil.example' },
      { connection: 'Upgrade', upgrade: 'websocket' },
    ]
    const outer = [base, `${base}preview/1/`, `${base}dev/`, link].map(
      (at) => framePolicy({ origin: s.site, base: at })['content-security-policy'] ?? '',
    )
    const http = w.aina.http({ port: s.port })
    const wrong: string[] = []
    let tried = 0
    let around = 0
    let failed = 0
    const look = (res: Response, headers: Record<string, string>, asked: string) => {
      const get = (name: string) => res.headers.get(name) ?? ''
      const csp = get('content-security-policy')
      const isOuter = outer.includes(csp)
      const shared = get('access-control-allow-origin')
      const fine =
        (isOuter ? headers['sec-fetch-dest'] === 'document' : /; sandbox( [a-z -]+)?$/.test(csp)) &&
        csp.startsWith("default-src 'none'; ") &&
        !csp.includes('allow-same-origin') &&
        get('x-content-type-options') === 'nosniff' &&
        !res.headers.has('access-control-allow-credentials') &&
        res.headers.getSetCookie().length === 0 &&
        (shared === '' || (shared === '*' && !get('content-type').includes('text/html')))
      if (!fine) wrong.push(`${res.status} ${asked} ${JSON.stringify(headers)} ${csp}`)
      if (isOuter) around++
      tried++
    }
    for (const path of paths) {
      for (const headers of asks) {
        for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
          const body = method === 'POST' || method === 'PUT' ? '{}' : null
          const host = new URL(s.site).host
          const res = await http.fetch(new Request(`${s.site}${path}`, { method, body, headers: { host, ...headers } }))
          look(res, headers, `${method} ${path}`)
        }
      }
    }
    // Nor when Aina itself fails on the way.
    const h = w.aina.gate.open(ann.session, project, { mode: 'write', role: 'owner' })
    if (!h.ok) throw new Error('no project')
    const { log } = storeOf(h.value)
    log.run('ALTER TABLE app_builds RENAME TO app_builds_away')
    try {
      for (const path of [base, a.script(), `${base}_aina/me`, `${base}_aina/renew`]) {
        for (const headers of [
          { ...says.opening, ...cookie },
          { ...says.framing, ...cookie },
          { ...says.asking, ...token },
        ]) {
          const host = new URL(s.site).host
          const method = path.endsWith('renew') ? 'POST' : 'GET'
          const res = await http.fetch(new Request(`${s.site}${path}`, { method, headers: { host, ...headers } }))
          look(res, headers, `failing ${path}`)
          if (res.status === 500) failed++
          expect(await res.text()).not.toContain('app_builds')
        }
      }
    } finally {
      log.run('ALTER TABLE app_builds_away RENAME TO app_builds')
    }
    expect(failed).toBeGreaterThan(3)
    expect(wrong).toEqual([])
    expect(around).toBeGreaterThan(0)
    expect(tried).toBeGreaterThan(2000)
  }, 60_000)

  test('Aina answers no page without an origin, to read or to write, not even with the login', async () => {
    const cookie = `aina_login=${s.world.login(ann.id)}`
    const connecting = await s.fetch(`${s.site}/api/connect`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=%E5%81%B7%E9%80%B2%E4%BE%86&system=Rakazo',
    })
    const asked = (await connecting.json()) as { user_code: string }
    expect(connecting.status).toBe(200)
    const approval = JSON.stringify({
      code: asked.user_code,
      agent: { name: '偷進來' },
      expiresAt: null,
    })
    const strangers: Record<string, string>[] = [
      says.asking,
      { origin: 'null' },
      { origin: 'null', authorization: 'Bearer aina_x' },
      // As Safari has it for a picture: the cookie, and no word of an origin.
      { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'same-site' },
    ]
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/healthz'],
      ['GET', '/auth/methods'],
      ['GET', '/connect.md'],
      ['GET', '/scim/v2/Users'],
      ['GET', '/api/files/content/x/y/1'],
      ['GET', `/git/${project}.git/info/refs`],
      ['GET', `/api/browser/live/${project}`],
      ['GET', `/api/browser/icon/${project}/${'f'.repeat(24)}`],
      ['GET', `/api/terminal/live/${project}`],
      ['POST', '/api/actions/account.me'],
      // The page where a person lets an AI partner in, and what its button sends.
      ['GET', '/connect/WDJB-MJHT'],
      ['POST', '/api/actions/agents.open_connection'],
      ['POST', '/api/actions/agents.approve_connection'],
      ['POST', '/mcp'],
    ] as const) {
      for (const from of strangers) {
        const body = method === 'GET' ? null : path.includes('_connection') ? approval : '{}'
        const r = await s.fetch(`${s.site}${path}`, { method, body, headers: { cookie, ...from } })
        expect([method, path, from, r.status]).toEqual([method, path, from, 403])
      }
    }
    // Following a link from somewhere else, and what is not a browser, go on as before.
    const link = { ...says.opening, 'sec-fetch-site': 'cross-site' }
    expect((await s.fetch(`${s.site}/auth/methods`, { headers: { cookie, ...link } })).status).toBe(200)
    expect((await s.fetch(`${s.site}/auth/methods`)).status).toBe(200)
  })

  test('an app’s own files are no script for Aina’s pages, nor a worker', async () => {
    const a = await loginOf(ann).open(live)
    for (const site of ['same-origin', 'same-site']) {
      const headers = { 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': site }
      expect((await a.file(a.script(), headers)).status).toBe(404)
    }
    expect((await a.file(a.script(), { ...says.asking, 'service-worker': 'script' })).status).toBe(404)
  })
})

describe('what a page is given to ask with', () => {
  test('it runs out, is changed for a new one, and an old one that turns up again ends the page', async () => {
    const a = await loginOf(bo).open(live)
    const old = { authorization: `Bearer ${a.meta?.token}` }
    const me = async () => (await a.ask('me')).status
    s.advance(14 * 60_000)
    expect(await me()).toBe(200)
    expect(await a.renew()).toBe(200)
    // What was on its way when it changed still arrives, for a moment.
    expect((await a.ask('me', { headers: old })).status).toBe(200)
    s.advance(60_000)
    expect((await a.ask('me', { headers: old })).status).toBe(401)
    expect(await me()).toBe(200)
    // Asleep for a while: too old to use, still good to change.
    s.advance(3 * 60 * 60_000)
    expect(await me()).toBe(401)
    expect(await a.renew()).toBe(200)
    expect(await me()).toBe(200)
    s.advance(60_000)
    expect((await a.ask('renew', { method: 'POST', headers: old })).status).toBe(401)
    expect(await me()).toBe(401)
    expect(await a.renew()).toBe(401)

    const idle = await loginOf(bo).open(live)
    s.advance(13 * 60 * 60_000)
    expect(await idle.renew()).toBe(401)
  })

  test('it opens neither Aina, nor another app, nor another version', async () => {
    const w = s.world
    const second = await createNode(w, ann.session, project, 'app', 'second')
    const built = await overview(w, w.agentSession(agent), project, second)
    await publish(w, ann, project, second, built.latest?.buildId ?? null)
    const other = (await overview(w, ann.session, project, second)).live?.url ?? ''
    const a = await loginOf(ann).open(live)
    const headers = { ...says.asking, authorization: `Bearer ${a.meta?.token}` }
    expect((await s.fetch(`${live}_aina/me`, { headers })).status).toBe(200)
    for (const at of [other, preview]) {
      expect((await s.fetch(`${at}_aina/me`, { headers })).status).toBe(401)
      const [mine, theirs] = [new URL(live).pathname, new URL(at).pathname]
      expect((await a.file(a.script().replace(mine, theirs))).status).toBe(404)
    }
    for (const path of ['/api/actions/account.me', '/mcp']) {
      for (const as of [
        { authorization: headers.authorization },
        { cookie: `aina_login=${a.meta?.token}`, origin: s.site },
      ]) {
        const init = { method: 'POST', body: '{}', headers: as as Record<string, string> }
        expect((await s.fetch(`${s.site}${path}`, init)).status).toBe(401)
      }
    }
    // The login by itself is nothing to the app's own requests, and neither is an AI partner's token.
    const cookie = { cookie: `aina_login=${w.login(ann.id)}` }
    const bearer = { authorization: `Bearer ${w.agentToken(agent)}` }
    for (const as of [cookie, bearer] as Record<string, string>[]) {
      expect((await s.fetch(`${live}_aina/me`, { headers: { ...says.asking, ...as } })).status).toBe(401)
    }
    expect((await s.fetch(live, { headers: { ...says.framing, ...bearer } })).status).toBe(401)
    for (const from of [s.site, 'https://evil.example']) {
      expect((await a.api('database.query', rowsOf(trips), { origin: from })).status).toBe(403)
    }
  })
})

describe('a page’s small request has the token in its first line', () => {
  test('and is answered like one with the header, whatever is asked', async () => {
    const a = await loginOf(bo).open(live)
    const added = await a.tell('api/database.write_rows', insert(trips, await basis()))
    expect(added.status).toBe(200)
    expect(added.headers.get('access-control-allow-origin')).toBe('*')
    for (const [path, input, ask] of [
      ['api/database.query', rowsOf(trips), () => a.api('database.query', rowsOf(trips))],
      ['api/database.query', rowsOf(secret), () => a.api('database.query', rowsOf(secret))],
      ['me', undefined, () => a.ask('me')],
      ['map-state/nothing', undefined, () => a.ask('map-state/nothing')],
      ['nothing', {}, () => a.ask('nothing', { method: 'POST' })],
    ] as const) {
      const [told, asked] = [await a.tell(path, input), await ask()]
      expect([path, told.status, await told.text()]).toEqual([path, asked.status, await asked.text()])
    }
    const broken = await a.tell('api/database.query', undefined, { body: `${a.meta?.token}\n{` })
    expect(broken.status).toBe(422)
    const error = { message: 'Error: 說了', stack: '', path: '/' }
    expect((await a.tell('error', error)).status).toBe(200)
  })

  test('which has to be one that is good here and now, or nothing is done', async () => {
    const a = await loginOf(bo).open(live)
    const row = insert(trips, await basis())
    const refused = await (await a.ask('me', { headers: { authorization: 'Bearer nobody' } })).text()
    const cookie = { cookie: `aina_login=${s.world.login(bo.id)}` }
    const plain = { ...says.asking, 'content-type': 'text/plain' }
    const before = await basis()
    for (const init of [
      { by: 'nobody' },
      { by: '' },
      { by: `Bearer ${a.meta?.token}` },
      { by: ` ${a.meta?.token}` },
      { body: JSON.stringify(row) },
      { body: '' },
      { by: '', headers: { ...plain, ...cookie } },
      // Any other kind of body has its token in the header.
      { headers: { ...plain, 'content-type': 'application/json' } },
      { headers: { ...plain, authorization: 'Bearer nobody' } },
    ] satisfies Parameters<OpenedApp['tell']>[2][]) {
      const r = await a.tell('api/database.write_rows', row, init)
      expect([init, r.status, await r.text()]).toEqual([init, 401, refused])
    }
    const gone = await a.tell('me', undefined, { method: 'PUT' })
    expect(gone.status).toBe(401)
    for (const from of [s.site, 'https://evil.example']) {
      expect((await a.tell('me', undefined, { headers: { ...plain, origin: from } })).status).toBe(403)
    }
    s.advance(16 * 60_000)
    expect((await a.tell('api/database.write_rows', row)).status).toBe(401)
    expect(await basis()).toBe(before)
  })

  test('is changed for a new one the same way', async () => {
    const a = await loginOf(bo).open(live)
    s.advance(16 * 60_000)
    const renewed = (await (await a.tell('renew')).json()) as { value: { token: string } }
    const by = renewed.value.token
    expect(by).not.toBe(a.meta?.token)
    expect((await a.tell('me', undefined, { by })).status).toBe(200)
    s.advance(60_000)
    expect((await a.tell('renew')).status).toBe(401)
    expect((await a.tell('me', undefined, { by })).status).toBe(401)
  })

  test('and is read no further than that before anybody is known; the larger ones have it in the header', async () => {
    const a = await loginOf(bo).open(live)
    const long = { nodeId: trips, basis: await basis(), rows: [{ cells: { 名稱: 'x'.repeat(19_000) } }] }
    const large = { ...long, rows: Array.from({ length: 4 }, () => long.rows[0]) }
    const before = await basis()
    for (const by of [undefined, 'nobody']) {
      const r = await a.tell('api/database.write_rows', large, by === undefined ? {} : { by })
      expect([r.status, await r.json()]).toMatchObject([413, { error: { code: 'too_large' } }])
    }
    expect(await basis()).toBe(before)
    expect((await a.api('database.write_rows', large)).status).toBe(200)
    expect((await a.tell('api/database.write_rows', { ...long, basis: await basis() })).status).toBe(200)
  })
})

describe('what an app may do', () => {
  test('it reads and writes what it declared, as its visitor, and the history says through what', async () => {
    const a = await loginOf(bo).open(live)
    const added = await a.api('database.write_rows', insert(trips, await basis()))
    expect(added.status).toBe(200)
    const read = await (await a.api('database.query', rowsOf(trips))).json()
    expect(JSON.stringify(read)).toContain('清水寺')
    expect((await a.api('database.query', rowsOf(notes))).status).toBe(200)
    const { changes } = await s.world.ok<{ changes: { actor: unknown; via: unknown }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project, limit: 1 },
    )
    expect(changes[0]).toMatchObject({ actor: { kind: 'human', name: '小博' }, via: { kind: 'app', appId: page } })
    const me = await (await a.ask('me')).json()
    expect(me).toEqual({ ok: true, value: { id: bo.id, name: '小博', preview: false, canWrite: true } })
  })

  test('a node it did not declare is not there, by any way of asking', async () => {
    const a = await loginOf(ann).open(live)
    const at = await basis()
    const unknown = await a.api('database.query', rowsOf(s.world.unknownNodeId()))
    const same = [unknown.status, await unknown.text()]
    expect(same[0]).toBe(404)
    for (const [action, input] of [
      ['database.query', rowsOf(secret)],
      ['database.write_rows', insert(secret, at)],
      ['apps.versions', { nodeIds: [secret] }],
      ['doc.read', { nodeId: secret }],
    ] as const) {
      const r = await a.api(action, input)
      expect([r.status, await r.text()]).toEqual(same)
    }
    const all = [
      await a.api('database.tables', {}),
      await a.api('database.sql', { sql: 'SELECT name FROM sqlite_schema' }),
      await a.api('database.sql', { sql: 'SELECT * FROM "薪資"' }),
    ]
    for (const r of all) {
      const body = await r.text()
      expect(body.replace('SELECT * FROM \\"薪資\\"', '').replace('no such table: 薪資', '')).not.toContain('薪資')
      expect(body).not.toContain(secret)
    }
  })

  test('a node kept from agents is kept from the pages they write, even one declared before', async () => {
    const w = s.world
    const p = await w.createProject(ann, '之後才藏')
    const diary = await createNode(w, ann.session, p, 'database', '日記')
    const reader = await createNode(w, ann.session, p, 'app', 'reader')
    const clone = await checkout(s, p, w.agentToken(w.agent(ann, '寫的')))
    const { folder } = await overview(w, ann.session, p, reader)
    clone.write({ [`${folder}/aina.json`]: ainaJson({ write: [diary] }) })
    expect((await clone.push()).out).toContain('建置成功')
    const { versions } = await overview(w, ann.session, p, reader)
    await publish(w, ann, p, reader, versions[0]?.buildId ?? null)
    const at = (await overview(w, ann.session, p, reader)).live?.url ?? ''
    const a = await loginOf(ann).open(at)
    expect((await a.api('database.query', rowsOf(diary))).status).toBe(200)
    // How a table is looked at is not an app's to know.
    const listed = await (await a.api('database.tables', {})).text()
    expect(listed).toContain('日記')
    expect(listed).not.toContain('"views"')
    w.hide(ann, p, diary)
    expect((await a.api('database.query', rowsOf(diary))).status).toBe(404)
    const { basis: now } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })
    expect((await a.api('database.write_rows', insert(diary, now))).status).toBe(404)
    expect(await (await a.api('database.tables', {})).text()).not.toContain('日記')
    // The person still has it in Aina itself.
    await w.ok(ann.session, 'database.query', { projectId: p, nodeId: diary })
  })

  test('it cannot write what it only declared to read', async () => {
    const a = await loginOf(ann).open(live)
    const r = await a.api('database.write_rows', insert(notes, await basis()))
    expect(r.status).toBe(409)
    expect(await r.text()).toContain('沒有宣告要寫入')
  })

  test('another project is out of reach even when the visitor owns it', async () => {
    const other = await s.world.createProject(ann, '別的專案')
    const there = await createNode(s.world, ann.session, other, 'database', '別的')
    const a = await loginOf(ann).open(live)
    const r = await a.api('database.query', { projectId: other, nodeId: there })
    expect(r.status).toBe(404)
  })

  test('everything that is not made for apps does not exist there', async () => {
    const a = await loginOf(ann).open(live)
    const open = s.world.aina.registry.actions.filter((a) => a.app).map((a) => a.name)
    expect(open.sort()).toEqual([
      'apps.versions',
      'database.add_doc',
      'database.query',
      'database.sql',
      'database.tables',
      'database.write_rows',
      'database.write_tables',
      'doc.read',
      'files.cancel_upload',
      'files.delete',
      'files.get',
      'files.list',
      'files.list_own',
      'files.rename',
      'files.start_own_upload',
      'files.upload',
    ])
    for (const def of s.world.aina.registry.actions) {
      if (def.app === true) continue
      expect([def.name, (await a.api(def.name, def.example)).status]).toEqual([def.name, 404])
    }
    // Nor do Aina's own routes: the same names under the app's path are the app's.
    for (const path of ['api/actions/account.me', 'mcp', 'scim/v2/Users', `git/${project}.git/info/refs`, 'healthz']) {
      expect([path, (await s.fetch(`${live}${path}`, { headers: says.asking })).status]).toEqual([path, 404])
    }
  })

  test('the project files only when declared', async () => {
    const a = await loginOf(ann).open(live)
    expect((await a.api('files.list', {})).status).toBe(404)
    expect((await s.fetch(a.fileUrl('file_01JEXAMPLE0000000000000000', 1))).status).toBe(404)
  })

  test('a viewer reads and cannot write', async () => {
    const a = await loginOf(vi).open(live)
    expect((await a.api('database.query', rowsOf(trips))).status).toBe(200)
    expect((await a.api('database.write_rows', insert(trips, await basis()))).status).toBe(403)
    expect(await (await a.ask('me')).json()).toMatchObject({ value: { canWrite: false } })
  })
})

describe('access is asked again on every request', () => {
  test('a smaller role, being taken out, logging out and a disabled account all count at once', async () => {
    const w = s.world
    const di = w.user('小迪')
    w.grant(di, project, 'use', ann)
    const secret = w.login(di.id)
    const a = await visitor(s, secret).open(live)
    const query = async (of = a) => (await of.api('database.query', rowsOf(trips))).status
    const script = async (of = a) => (await of.file(of.script())).status
    expect([await query(), await script()]).toEqual([200, 200])
    w.grant(di, project, 'view', ann)
    expect((await a.api('database.write_rows', insert(trips, await basis()))).status).toBe(403)

    await w.ok(ann.session, 'members.remove', { projectId: project, userId: di.id })
    expect([await query(), await script(), await a.renew()]).toEqual([401, 404, 401])
    w.grant(di, project, 'use', ann)
    const back = await visitor(s, secret).open(live)
    expect(await query(back)).toBe(200)
    await s.fetch(`${s.site}/api/actions/account.logout`, {
      method: 'POST',
      headers: { cookie: `aina_login=${secret}`, origin: s.site },
      body: '{}',
    })
    expect([await query(back), await script(back), await back.renew()]).toEqual([401, 404, 401])

    const last = await loginOf(di).open(live)
    expect(await query(last)).toBe(200)
    w.aina.aina.disableUser(di.id)
    expect([await query(last), await script(last), await last.renew()]).toEqual([401, 404, 401])
  })

  test('an app in the trash closes, and is not open to others again until its owner says so', async () => {
    const w = s.world
    const b = loginOf(bo)
    const a = await b.open(live)
    await w.ok(ann.session, 'tree.delete_node', { projectId: project, basis: await basis(), nodeId: page })
    expect((await a.ask('me')).status).toBe(401)
    expect((await b.open(live)).status).toBe(404)
    await w.ok(ann.session, 'tree.restore_node', { projectId: project, basis: await basis(), nodeId: page })
    expect([(await b.open(live)).status, (await loginOf(ann).open(live)).status]).toEqual([404, 200])
    await openTo(w, ann, project, page, 'members')
    expect((await b.open(live)).status).toBe(200)
  })

  test('a page of a version that was taken down can ask for nothing more', async () => {
    const w = s.world
    const a = await loginOf(bo).open(live)
    await publish(w, ann, project, page, null)
    expect([(await a.ask('me')).status, (await a.file(a.script())).status, await a.renew()]).toEqual([401, 404, 401])
    await publish(w, ann, project, page, app.live?.buildId ?? null)
    expect((await loginOf(bo).open(live)).status).toBe(200)
  })
})

describe('versions', () => {
  test('a new app is said to be building from the first look, then to hold only what Aina put in', async () => {
    const w = s.world
    const fresh = await createNode(w, ann.session, project, 'app', '記帳')
    expect(await overview(w, ann.session, project, fresh)).toMatchObject({ building: true, latest: null, live: null })
    const byAgent = await overview(w, w.agentSession(agent), project, fresh)
    expect(byAgent).toMatchObject({ building: false, untouched: true, latest: { ok: true, number: 1 } })
    expect(byAgent.access.onlyYou).toBe(false)
    expect((await overview(w, ann.session, project, fresh)).access.onlyYou).toBe(true)

    await write({ [`${byAgent.folder}/src/App.tsx`]: 'export const App = () => <p>記帳</p>' }, '寫好了')
    expect((await overview(w, ann.session, project, fresh)).untouched).toBe(false)
  })

  test('where the owner puts versions live, a new build changes nothing for people until they do; going back is one step', async () => {
    const w = s.world
    const first = app.live?.buildId ?? null
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '二'" }, '第二版')
    const second = app.versions[0]?.buildId ?? null
    const shown = async () => {
      const a = await loginOf(vi).open(live)
      return (await (await a.file(a.script())).text()).includes('"二"') ? 2 : 1
    }
    expect(second).not.toBe(first)
    expect(await shown()).toBe(1)

    // An agent can ask, and nothing else.
    const asked = await w.ok<{ live: boolean; number: number }>(w.agentSession(agent), 'apps.go_live', {
      projectId: project,
      nodeId: page,
      note: '標題改成二',
      reason: '做好了',
    })
    expect(asked).toMatchObject({ live: false, number: app.versions[0]?.number })
    const input = { projectId: project, nodeId: page, basis: await basis(), buildId: second }
    const byAgent = await w.invoke(w.agentSession(agent), 'apps.publish', { ...input, reason: '上線' })
    expect(byAgent).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await w.invoke(bo.session, 'apps.publish', input)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(await shown()).toBe(1)

    app = await overview(w, ann.session, project, page)
    expect(app.versions[0]?.requested).toMatchObject({ note: '標題改成二', by: '小幫手' })
    expect(await publish(w, ann, project, page, second)).toMatchObject({ ok: true })
    expect(await shown()).toBe(2)
    expect(await publish(w, ann, project, page, first)).toMatchObject({ ok: true })
    expect(await shown()).toBe(1)
    expect(await publish(w, ann, project, page, null)).toMatchObject({ ok: true })
    expect((await loginOf(vi).open(live)).status).toBe(404)
    expect(await publish(w, ann, project, page, first)).toMatchObject({ ok: true })
  })

  test('the owner can ignore a request, with every older one, and be asked again', async () => {
    const w = s.world
    const at = { projectId: project, nodeId: page }
    const ask = (note: string) => w.ok(w.agentSession(agent), 'apps.go_live', { ...at, note, reason: note })
    const notes = async () =>
      (await overview(w, ann.session, project, page)).versions.flatMap((v) => v.requested?.note ?? [])
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '甲'" }, '甲')
    await ask('甲')
    const older = app.versions[0]?.buildId
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '乙'" }, '乙')
    await ask('乙')
    const newer = app.versions[0]?.buildId

    const ignore = { ...at, buildId: newer }
    expect(await w.invoke(w.agentSession(agent), 'apps.ignore_request', { ...ignore, reason: '不用' })).toMatchObject({
      ok: false,
    })
    expect(await w.invoke(bo.session, 'apps.ignore_request', ignore)).toMatchObject({ ok: false })
    // Somebody whose page still showed the older one does not ignore what came after it.
    await w.ok(ann.session, 'apps.ignore_request', { ...at, buildId: older })
    expect(await notes()).toEqual(['乙'])
    await ask('乙')
    await w.ok(ann.session, 'apps.ignore_request', ignore)
    expect(await notes()).toEqual([])
    await ask('再請一次')
    expect(await notes()).toEqual(['再請一次'])
    await w.ok(ann.session, 'apps.ignore_request', ignore)
  })

  test('undo cannot be used to change what is live', async () => {
    const w = s.world
    const { changes } = await w.ok<{ changes: { id: string; action: string }[] }>(ann.session, 'history.read_changes', {
      projectId: project,
      limit: 50,
    })
    const published = changes.filter((c) => c.action === 'apps.publish')
    expect(published.length).toBeGreaterThan(2)
    for (const c of published) {
      const input = { projectId: project, changeId: c.id, reason: '收回' }
      const r = await w.invoke(w.agentSession(agent), 'history.undo', input)
      expect(r.ok).toBe(false)
    }
    expect((await overview(w, ann.session, project, page)).live?.number).toBe(
      app.versions.find((v) => v.live)?.number ?? 2,
    )
  })

  test('a build of another page cannot be published here', async () => {
    const w = s.world
    const other = await createNode(w, ann.session, project, 'app', 'other')
    const theirs = await overview(w, w.agentSession(agent), project, other)
    expect(await publish(w, ann, project, page, theirs.latest?.buildId ?? '')).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    })
  })

  test('a preview is for developers, shows the build that was asked for, and only reads', async () => {
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '三'" }, '第三版')
    const [newest, older] = app.versions
    const b = loginOf(ann)
    const shown: string[] = []
    for (const v of [older, newest]) {
      const a = await b.open(v?.previewUrl ?? '')
      expect([a.status, a.base]).toEqual([200, `${new URL(live).pathname}preview/${v?.number}/`])
      shown.push(await (await a.file(a.script())).text())
    }
    expect(shown.map((code) => code.includes('"三"'))).toEqual([false, true])
    const a = await b.open(newest?.previewUrl ?? '')
    expect((await a.api('database.query', rowsOf(trips))).status).toBe(200)
    const wrote = await a.api('database.write_rows', insert(trips, await basis()))
    expect(wrote.status).toBe(409)
    expect(await wrote.text()).toContain('只能讀資料')
    expect(await (await a.ask('me')).json()).toMatchObject({ value: { preview: true, canWrite: false } })
    expect((await loginOf(bo).open(newest?.previewUrl ?? '')).status).toBe(404)
  })
})

test('a document, a database and a file it declared are read through its own address', async () => {
  const w = s.world
  const p = await w.createProject(ann, '素材')
  const doc = await createNode(w, ann.session, p, 'doc', '說明')
  const budget = await createNode(w, ann.session, p, 'database', '預算')
  const showing = await createNode(w, ann.session, p, 'app', '展示')
  const clock = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })).basis
  await w.ok(ann.session, 'doc.insert_blocks', {
    projectId: p,
    basis: await clock(),
    nodeId: doc,
    afterBlockId: null,
    markdown: '第一天去清水寺',
  })
  await w.ok(ann.session, 'database.write_rows', {
    projectId: p,
    basis: await clock(),
    nodeId: budget,
    rows: [{ cells: { 名稱: '機票' } }],
  })
  const files = filesClient(w, ann, p, s.site)
  const page = await files.upload('note.html', '<script>top.stolen = 1</script>')
  const clone = await checkout(s, p, w.agentToken(w.agent(ann, '展示')))
  const { folder } = await overview(w, ann.session, p, showing)
  await clone.catchUp()
  const declare = async (manifest: object) => {
    clone.write({ [`${folder}/aina.json`]: ainaJson(manifest) })
    const pushed = await clone.push('宣告')
    expect(pushed.code).toBe(0)
    const { versions } = await overview(w, ann.session, p, showing)
    await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
    return (await overview(w, ann.session, p, showing)).live?.url ?? ''
  }

  const at = await declare({ read: [doc, budget], files: true })
  const a = await loginOf(ann).open(at)
  const value = async (action: string, input: object) =>
    ((await (await a.api(action, input)).json()) as { value: Record<string, unknown> }).value
  expect((await value('doc.read', { nodeId: doc })).markdown).toContain('第一天去清水寺')
  expect((await value('database.query', { nodeId: budget })).rows).toMatchObject([{ cells: { 名稱: '機票' } }])
  expect(await value('files.list', {})).toMatchObject({ total: 1, files: [{ id: page.id, name: 'note.html' }] })
  const url = a.fileUrl(page.id, page.version)
  const file = await s.fetch(url, { headers: says.asking })
  expect(file.status).toBe(200)
  expect(await file.text()).toContain('top.stolen')
  // Someone's upload must not become a page that runs.
  expect(file.headers.get('content-security-policy')).toEndWith('; sandbox')
  const etag = file.headers.get('etag') ?? ''
  const unchanged = await s.fetch(url, { headers: { 'if-none-match': etag } })
  expect([unchanged.status, unchanged.headers.get('content-security-policy')]).toEqual([
    304,
    file.headers.get('content-security-policy'),
  ])
  const part = await s.fetch(url, { headers: { range: 'bytes=0-7' } })
  expect([part.status, await part.text()]).toEqual([206, '<script>'])

  // An address is for one file, until one time, and the page's own key is what says so.
  const other = await files.upload('other.txt', '別的檔案')
  const now = a.meta?.now ?? 0
  const signed = url.split('/')
  const swapped = (at: number, part: string) => signed.with(at, part).join('/')
  const [until = '', mac = ''] = signed.slice(-4, -2)
  for (const wrong of [
    swapped(-2, other.id),
    swapped(-1, String(page.version + 1)),
    swapped(-4, String(Number(until) + 1)),
    swapped(-3, (mac.startsWith('A') ? 'B' : 'A') + mac.slice(1)),
    a.fileUrl(page.id, page.version, now + 2 * 60 * 60_000),
    a.fileUrl(page.id, page.version, now - 1000),
  ]) {
    expect([wrong, (await s.fetch(wrong)).status]).toEqual([wrong, 404])
  }
  expect((await s.fetch(a.fileUrl(other.id, other.version))).status).toBe(200)

  await declare({ read: [doc] })
  expect((await s.fetch(url)).status).toBe(404)
  const less = await loginOf(ann).open(at)
  expect((await s.fetch(less.fileUrl(page.id, page.version))).status).toBe(404)
  expect((await less.api('database.query', { nodeId: budget })).status).toBe(404)
  expect((await less.api('doc.read', { nodeId: doc })).status).toBe(200)
})

test('an app whose live version declares a node that is not there any more goes on with the rest', async () => {
  const w = s.world
  const p = await w.createProject(ann, '舊宣告')
  const kept = await createNode(w, ann.session, p, 'database', '行程')
  const gone = await createNode(w, ann.session, p, 'database', '預算')
  const showing = await createNode(w, ann.session, p, 'app', '展示')
  const clock = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })).basis
  const clone = await checkout(s, p, w.agentToken(w.agent(ann, '舊宣告')))
  const { folder } = await overview(w, ann.session, p, showing)
  await clone.catchUp()
  clone.write({ [`${folder}/aina.json`]: ainaJson({ write: [kept, gone] }) })
  expect((await clone.push('宣告')).code).toBe(0)
  const { versions } = await overview(w, ann.session, p, showing)
  await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
  await w.ok(ann.session, 'tree.delete_node', { projectId: p, basis: await clock(), nodeId: gone })

  const seen = await overview(w, ann.session, p, showing)
  expect(seen.access.exposes.map((x) => x.id)).not.toContain(gone)
  const a = await loginOf(ann).open(seen.live?.url ?? '')
  expect(a.status).toBe(200)
  const written = await a.api('database.write_rows', {
    nodeId: kept,
    basis: await clock(),
    rows: [{ cells: { 名稱: '清水寺' } }],
  })
  expect(written.status).toBe(200)
  expect(await (await a.api('database.query', { nodeId: kept })).json()).toMatchObject({ value: { total: 1 } })
  expect((await a.api('database.query', { nodeId: gone })).status).toBe(404)
})

describe('the tables of a database', () => {
  test('are read and written by name, several at once, and never made or taken away', async () => {
    const w = s.world
    const p = await w.createProject(ann, '訂單系統')
    w.grant(bo, p, 'view', ann)
    const clock = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })).basis
    const act = async <T>(action: string, input: object) =>
      w.ok<T>(ann.session, action, { projectId: p, basis: await clock(), ...input })
    const shop = await createNode(w, ann.session, p, 'database', '店面')
    const other = await createNode(w, ann.session, p, 'database', '祕密帳本')
    const showing = await createNode(w, ann.session, p, 'app', '點餐')
    const clone = await checkout(s, p, w.agentToken(w.agent(ann, '寫的')))
    const { folder } = await overview(w, ann.session, p, showing)
    clone.write({ [`${folder}/aina.json`]: ainaJson({ write: [shop] }) })
    expect((await clone.push('宣告')).code).toBe(0)
    const { versions } = await overview(w, ann.session, p, showing)
    await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
    const at = (await overview(w, ann.session, p, showing)).live?.url ?? ''
    const b = await loginOf(ann).open(at)
    const ask = async <T>(action: string, input: object, from = b) => {
      const r = await from.api(action, input)
      return {
        status: r.status,
        body: (await r.json()) as { value: T; error: { code: string; issues: { message: string }[] } },
      }
    }
    const named = async (nodeId: NodeId, table?: string) =>
      (
        await ask<{ table: string; rows: { rowId: string; cells: Record<string, unknown> }[] }>('database.query', {
          nodeId,
          ...(table ? { table } : {}),
        })
      ).body.value

    // Written while there was one table: the page never says which, and goes on meaning that one.
    await ask('database.write_rows', { nodeId: shop, basis: await clock(), rows: [{ cells: { 名稱: '第一張' } }] })
    const add = (name: string, columns: object[]) => ({ op: 'add', name, columns, after: null })
    await act('database.change_tables', {
      nodeId: shop,
      ops: [
        add('明細', [
          { name: '品項', type: 'text' },
          { name: '訂單', type: 'relation', table: '訂單' },
        ]),
        add('訂單', [{ name: '編號', type: 'text' }]),
      ],
    })
    expect((await named(shop)).rows.map((r) => r.cells.名稱)).toEqual(['第一張'])
    const { databases } = (
      await ask<{ databases: { nodeId: string; tables: { table: string; columns: { name: string }[] }[] }[] }>(
        'database.tables',
        {},
      )
    ).body.value
    expect(databases.map((d) => [d.nodeId, d.tables.map((t) => t.table)])).toEqual([
      [shop, ['訂單', '明細', '資料表 1']],
    ])

    const order = `row_${'a'.repeat(20)}`
    const both = async (item: string) => ({
      nodeId: shop,
      basis: await clock(),
      writes: [
        { table: '訂單', rows: [{ rowId: order, create: true, cells: { 編號: 'A001' } }] },
        { table: '明細', rows: [{ cells: { 品項: item, 訂單: [order] } }] },
      ],
    })
    const bad = await both('抹茶')
    bad.writes[1]?.rows.push({ cells: { 沒有這一欄: '1' } } as never)
    expect((await ask('database.write_tables', bad)).status).toBe(422)
    expect((await named(shop, '訂單')).rows).toEqual([])
    expect((await ask('database.write_tables', await both('抹茶'))).status).toBe(200)
    expect((await named(shop, '明細')).rows[0]?.cells).toMatchObject({
      品項: '抹茶',
      訂單: [expect.stringContaining('A001')],
    })
    const joined = await ask<{ rows: unknown[][] }>('database.sql', {
      sql: 'SELECT o."編號", d."品項" FROM "訂單" o JOIN "明細" d, json_each(d."訂單") j ON j.value = o."_row_id"',
    })
    expect([joined.status, JSON.stringify(joined.body)]).toEqual([200, expect.stringContaining('A001')])

    // Which table that is does not hang on its name or place, so a change of those is no news to the page.
    const early = await clock()
    await act('database.change_tables', { nodeId: shop, ops: [{ op: 'rename', table: '資料表 1', name: '留言' }] })
    const unsaid = { nodeId: shop, basis: early, rows: [{ cells: { 名稱: '第二句' } }] }
    expect((await ask('database.write_rows', unsaid)).status).toBe(200)
    await act('database.change_tables', { nodeId: shop, ops: [{ op: 'rename', table: '留言', name: '資料表 1' }] })

    // One that was changed since it was read is refused, and nothing of the write stays.
    const late = await clock()
    await act('database.write_rows', { nodeId: shop, table: '訂單', rows: [{ rowId: order, cells: { 編號: 'A002' } }] })
    const stale = await ask('database.write_tables', {
      nodeId: shop,
      basis: late,
      writes: [
        { table: '明細', rows: [{ cells: { 品項: '不該留下' } }] },
        { table: '訂單', rows: [{ rowId: order, cells: { 編號: 'A003' } }] },
      ],
    })
    expect(stale.status).toBe(409)
    expect((await named(shop, '明細')).rows.map((r) => r.cells.品項)).toEqual(['抹茶'])

    // A database the page did not declare answers like one that is not there; the preview only reads.
    const nowhere = w.unknownNodeId()
    const to = async (nodeId: string) => ask('database.write_tables', { ...(await both('x')), nodeId })
    expect(JSON.stringify(await to(other))).toBe(JSON.stringify(await to(nowhere)))
    const preview = await loginOf(ann).open(versions[0]?.previewUrl ?? '')
    expect((await ask('database.query', { nodeId: shop, table: '訂單' }, preview)).status).toBe(200)
    expect((await ask('database.write_tables', await both('x'), preview)).body.error).toMatchObject({
      code: 'not_allowed',
    })
    // Someone who may only look can do no more through a page that may write.
    await openTo(w, ann, p, showing, 'members')
    const looking = await loginOf(bo).open(at)
    expect((await looking.api('database.write_tables', await both('x'))).status).toBe(403)

    const drop = { nodeId: shop, basis: await clock(), ops: [{ op: 'delete', table: '訂單' }] }
    for (const action of ['database.change_tables', 'database.change_schema', 'database.table_names']) {
      expect([action, (await ask(action, drop)).status]).toEqual([action, 404])
    }

    // The table the page meant without saying so is gone: it is told to say which, not given another.
    await act('database.change_tables', { nodeId: shop, ops: [{ op: 'delete', table: '資料表 1' }] })
    const lost = await ask('database.query', { nodeId: shop })
    expect(lost.status).toBe(422)
    expect(lost.body.error.issues[0]?.message).toContain('訂單、明細')
    // Not even when only one other is left.
    await act('database.change_tables', { nodeId: shop, ops: [{ op: 'delete', table: '明細' }] })
    expect((await ask('database.query', { nodeId: shop })).status).toBe(422)
  })
})

describe('a relation out of the app', () => {
  test('says nothing about a database the page did not declare, and is written without touching the other side', async () => {
    const w = s.world
    const p = await w.createProject(ann, '關聯')
    const clock = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })).basis
    const act = async <T>(action: string, input: object) =>
      w.ok<T>(ann.session, action, { projectId: p, basis: await clock(), ...input })
    const places = await createNode(w, ann.session, p, 'database', '秘密基地')
    const costs = await createNode(w, ann.session, p, 'database', '開銷')
    const relation = { op: 'add', name: '地點', type: 'relation', database: '秘密基地' }
    await act('database.change_schema', { nodeId: costs, ops: [relation, { op: 'add', name: '收據', type: 'file' }] })
    const rowIds = async (nodeId: NodeId, rows: object[]) =>
      (await act<{ rows: { rowId: string }[] }>('database.write_rows', { nodeId, rows })).rows.map((r) => r.rowId)
    const [spot = '', other = ''] = await rowIds(places, [{ cells: { 名稱: '山洞' } }, { cells: { 名稱: '樹屋' } }])
    const receipt = await filesClient(w, ann, p, s.site).upload('祕密收據.txt', '1200')
    const [cost = ''] = await rowIds(costs, [{ cells: { 名稱: '門票', 地點: [spot], 收據: [receipt.id] } }])

    const showing = await createNode(w, ann.session, p, 'app', '記帳')
    const develop = w.agent(ann, '寫的')
    const clone = await checkout(s, p, w.agentToken(develop))
    const { folder } = await overview(w, ann.session, p, showing)
    const declare = async (manifest: object) => {
      clone.write({ [`${folder}/aina.json`]: ainaJson(manifest) })
      expect((await clone.push('宣告')).code).toBe(0)
      const { versions } = await overview(w, ann.session, p, showing)
      await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
      return (await overview(w, ann.session, p, showing)).live?.url ?? ''
    }
    const ask = async (a: OpenedApp, action: string, input: object) => {
      const r = await a.api(action, input)
      return { status: r.status, body: await r.text() }
    }
    const cellOf = async (column: string) => {
      const { rows } = await w.ok<{ rows: { cells: Record<string, unknown> }[] }>(ann.session, 'database.query', {
        projectId: p,
        nodeId: costs,
        rowIds: [cost],
      })
      return rows[0]?.cells[column]
    }
    const linked = () => cellOf('地點')

    const at = await loginOf(ann).open(await declare({ write: [costs] }))
    const write = async (cells: object) => ({
      nodeId: costs,
      basis: await clock(),
      rows: [{ rowId: cost, cells }],
    })
    const find = (value: string) => ({ nodeId: costs, filter: [{ column: '地點', op: 'contains', value }] })
    const asked = [
      await ask(at, 'database.query', { nodeId: costs }),
      await ask(at, 'database.query', { nodeId: costs, sort: [{ column: '地點' }] }),
      await ask(at, 'database.query', find('山洞')),
      await ask(at, 'database.tables', {}),
      await ask(at, 'database.sql', { sql: 'SELECT * FROM "開銷"' }),
      await ask(at, 'database.sql', { sql: 'SELECT name, sql FROM sqlite_schema' }),
      await ask(at, 'database.write_rows', await write({ 地點: ['山洞'] })),
      await ask(at, 'database.write_rows', await write({ 地點: ['沒有這裡'] })),
      await ask(at, 'database.write_rows', await write({ 地點: [spot] })),
      await ask(at, 'database.write_rows', await write({ 收據: ['祕密收據.txt'] })),
    ]
    for (const { body } of asked) {
      // An error repeats what it was sent.
      const said = body.replaceAll('「山洞」', '').replaceAll('「祕密收據.txt」', '')
      for (const word of ['秘密基地', '山洞', '樹屋', '祕密收據', places, spot, receipt.id]) {
        expect(said).not.toContain(word)
      }
    }
    expect(asked[2]?.body).toContain('"total":0')
    // A name that is there and one that is not get the same answer.
    expect([asked[6]?.status, asked[6]?.body]).toEqual([asked[7]?.status ?? 0, asked[7]?.body ?? ''])
    const sql = { sql: `SELECT * FROM "${places}"` }
    const nowhere = w.unknownNodeId()
    const missing = await ask(at, 'database.sql', { sql: `SELECT * FROM "${nowhere}"` })
    expect((await ask(at, 'database.sql', sql)).body.replaceAll(places, nowhere)).toBe(missing.body)
    // Nor does counting say which rows have a file.
    const held = [
      await ask(at, 'database.query', { nodeId: costs, filter: [{ column: '收據', op: 'not_empty' }] }),
      await ask(at, 'database.query', { nodeId: costs, summaries: [{ column: '收據', kind: 'count' }] }),
      await ask(at, 'database.sql', { sql: 'SELECT count("收據") AS n FROM "開銷"' }),
    ]
    expect(held.map((r) => r.status)).toEqual([200, 200, 200])
    expect(held[0]?.body).toContain('"total":0')
    expect(held[1]?.body).toMatch(/"收據"[^}]*[:,]0\b/)
    expect(held[2]?.body).toContain('"rows":[[0]]')
    // Emptying the cell takes away what it was shown, which is nothing.
    expect((await ask(at, 'database.write_rows', await write({ 收據: null }))).status).toBe(200)
    expect(await cellOf('收據')).toEqual([`祕密收據.txt (${receipt.id})`])
    // Saying what someone else changed is a way of reading too.
    const before = await clock()
    await act('database.write_rows', { nodeId: costs, rows: [{ rowId: cost, cells: { 名稱: '票' } }] })
    const late = { nodeId: costs, basis: before, rows: [{ rowId: cost, cells: { 名稱: '車票' } }] }
    const conflict = await ask(at, 'database.write_rows', late)
    expect(conflict.body).toContain('"code":"conflict"')
    for (const id of [places, spot, receipt.id]) expect(conflict.body).not.toContain(id)
    expect(conflict.body).toContain('票')
    expect((await at.api('database.save_rows', late)).status).toBe(404)
    // What it was not shown stays, whatever else it saves in the row.
    expect((await ask(at, 'database.write_rows', await write({ 地點: null }))).status).toBe(422)
    expect((await ask(at, 'database.write_rows', await write({ 名稱: '船票' }))).status).toBe(200)
    expect(await linked()).toEqual([`山洞 (${spot})`])

    const wider = await loginOf(ann).open(await declare({ read: [places], write: [costs] }))
    const seen = await ask(wider, 'database.query', { nodeId: costs })
    expect(seen.body).toContain(`山洞 (${spot})`)
    expect(seen.body).not.toContain('祕密收據')
    // Declared to be read is enough to point at: nothing is written over there.
    expect((await ask(wider, 'database.write_rows', await write({ 地點: ['樹屋'] }))).status).toBe(200)
    expect(await linked()).toEqual([`樹屋 (${other})`])
    expect((await ask(wider, 'database.query', { nodeId: places })).body).toContain(`船票 (${cost})`)
    const joined = `SELECT p."名稱" AS n FROM "開銷" c, json_each(c."地點") j JOIN "秘密基地" p ON p._row_id = j.value`
    expect((await ask(wider, 'database.sql', { sql: joined })).body).toContain('樹屋')

    // One end of a relation going away is no reason to stop following the other.
    const versions = async () =>
      (await ask(wider, 'apps.versions', { nodeIds: [costs], ifThere: [places] })).body.match(/"changedAt":.*?}/)?.[0]
    expect(await versions()).toMatch(new RegExp(`"${places}":\\d`))
    await w.ok(ann.session, 'tree.delete_node', { projectId: p, basis: await clock(), nodeId: places })
    expect(await versions()).toContain(`"${places}":null`)
    expect(await versions()).toMatch(new RegExp(`"${costs}":\\d`))
    const gone = [places, showing, w.unknownNodeId()]
    const answers = await Promise.all(gone.map((id) => ask(wider, 'apps.versions', { ifThere: [id] })))
    expect(new Set(answers.map((r, i) => r.body.replaceAll(gone[i] ?? '', 'nd'))).size).toBe(1)
  })
})

test('an error in the page is kept with its place in the source, for the agent to read', async () => {
  const w = s.world
  await write(
    { [`${app.folder}/src/main.tsx`]: "const a = 1\nfunction broken() {\n  throw new Error('壞了')\n}\nbroken()\n" },
    '會壞',
  )
  const newest = app.versions[0]
  const a = await loginOf(ann).open(newest?.previewUrl ?? '')
  const code = await (await a.file(a.script())).text()
  const before = code.slice(0, code.search(/throw new Error\(["'`]壞了/)).split('\n')
  const send = (message: string) =>
    a.ask('error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message,
        stack: `Error: 壞了\n    at ${s.site}${a.script()}:${before.length}:${(before.at(-1)?.length ?? 0) + 1}`,
        path: '/',
      }),
    })
  await send('Error: 壞了')
  await send('Error: 壞了')
  const { runtimeErrors } = await overview(w, w.agentSession(agent), project, page)
  expect(runtimeErrors[0]).toMatchObject({ message: 'Error: 壞了', count: 2, number: newest?.number })
  expect(runtimeErrors[0]?.stack).toContain(`${app.folder}/src/main.tsx:3:`)
  expect(runtimeErrors[0]?.stack).not.toContain(import.meta.dir)
  // What it could not place still names a file, without the key that opens it.
  const key = a.script().split('/').at(-2) ?? ''
  await a.ask('error', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: `Error: ${s.site}${a.script()} and ${a.fileUrl('file_01JEXAMPLE0000000000000000', 1)}`,
      stack: `at x (${s.site}${a.script()}:99999:1)\nat ${a.script().replace(/[^/]+$/, 'assets/x.png')}`,
      path: a.script(),
    }),
  })
  const kept = JSON.stringify((await overview(w, w.agentSession(agent), project, page)).runtimeErrors[0])
  expect(kept).toContain('_aina/p/…/app-')
  expect(key.length).toBeGreaterThan(20)
  for (const secret of [key, a.meta?.page ?? '', a.meta?.token ?? '']) expect(kept).not.toContain(secret)
  for (let i = 0; i < 60; i++) await send(`Error: ${i}`)
  const rows = await overview(w, ann.session, project, page)
  expect(rows.runtimeErrors.length).toBeLessThanOrEqual(20)
})

test('a rewind takes the code and the live version back together, and a restart finds them so', async () => {
  const w = s.world
  const before = await overview(w, ann.session, project, page)
  const { id } = await w.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
    projectId: project,
    name: '改版前',
  })
  await write({ [`${before.folder}/src/main.tsx`]: "document.title = '四'", 'NEW.md': '新檔' }, '第四版')
  await publish(w, ann, project, page, app.versions[0]?.buildId ?? null)
  const later = await overview(w, ann.session, project, page)
  expect(later.live?.number).toBe(app.versions[0]?.number ?? 0)

  await w.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
  for (const again of [false, true]) {
    if (again) s.restart()
    const now = await overview(w, w.humanSession(ann.id), project, page)
    expect(now.live?.buildId).toBe(before.live?.buildId)
    // The versions made since are still there to go back to.
    expect(now.versions.map((v) => v.number)).toContain(later.live?.number ?? 0)
    const fresh = await checkout(s, project, w.agentToken(agent))
    expect((await fresh.git('show', 'HEAD:NEW.md')).code).not.toBe(0)
    expect((await fresh.git('show', `HEAD:${before.folder}/src/main.tsx`)).out).toContain('broken()')
    expect((await fresh.git('log', '--format=%s')).out).toContain('第四版')
  }
  // Whoever worked on the later code just pulls.
  expect((await repo.git('pull', '-q', '--rebase')).code).toBe(0)
  repo.write({ 'AFTER.md': '倒回之後' })
  expect((await repo.push('倒回之後')).code).toBe(0)
})
