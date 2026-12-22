/** An app as it is being written: who sees it, what gets through of what the project's own server says, and when it ends. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { NodeId, ProjectId } from '../core/ids'
import { createNode, openTo, overview, publish, type ServedWorld, says, serveWorld, visitor } from '../testing/apps'
import { type FakeProgram, fakeProgram } from '../testing/fake-terminal'
import { until } from '../testing/live-server'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

setDefaultTimeout(30_000)

let s: ServedWorld
let program: FakeProgram
let ann: TestUser
let bo: TestUser
let vi: TestUser
let project: ProjectId
let other: ProjectId
let page: NodeId
let terminal: NodeId
let dev: string
/** Where the live version is. */
let own: string

const browser = (u: TestUser) => visitor(s, s.world.login(u.id))
const act = async <T = unknown>(action: string, input: object = {}) => {
  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  return s.world.ok<T>(ann.session, action, { projectId: project, basis, ...input })
}
const files: Record<string, { type: string; body: string; status?: number; lasting?: boolean }> = {
  '@aina/start': { type: 'text/javascript', body: 'import "<dev>src/a.ts"\nstart()' },
  '@vite/client': { type: 'text/javascript', body: 'const base = "<dev>"' },
  'src/a.css?direct': { type: 'text/css; charset=utf-8', body: 'a { background: url(<dev>src/b.png) }' },
  'src/b.png': { type: 'image/png', body: 'png', lasting: true },
  'src/page.html': { type: 'text/html', body: '<script>1</script>' },
  'src/odd.js': { type: 'application/x-javascript', body: 'odd()' },
  'src/away': { type: 'text/javascript', body: 'away()', status: 302 },
  'src/broken.ts': { type: 'text/html', body: 'why', status: 500 },
}
const paths = () => program.calls.flatMap((c) => (c.name === 'dev_get' ? [c.input] : []))
/** The page in its frame, and where its modules are. */
async function opened(who: TestUser) {
  const app = await browser(who).open(dev)
  const [, keyed = ''] = app.body.match(/src="([^"]+)@vite\/client"/) ?? []
  return { ...app, keyed, get: (path: string) => app.file(`${keyed}${path}`) }
}
function updates(keyed: string, protocol = 'vite-hmr') {
  const url = `${s.site.replace('http', 'ws')}${keyed}?token=t`
  const ws = new WebSocket(url, { protocols: [protocol], headers: { origin: 'null' } } as never)
  const seen = { said: [] as string[], closed: null as number | null, ws }
  ws.onmessage = (e) => seen.said.push(String(e.data))
  ws.onclose = (e) => {
    seen.closed = e.code
  }
  return seen
}

beforeAll(async () => {
  program = fakeProgram()
  s = serveWorld({ terminalLink: program.connect })
  const w = s.world
  ann = w.user('小安', { admin: true })
  bo = w.user('阿寶')
  vi = w.user('小薇')
  project = await w.createProject(ann, '旅行')
  other = await w.createProject(ann, '別的')
  w.grant(bo, project, 'develop', ann)
  w.grant(vi, project, 'use', ann)
  page = await createNode(w, ann.session, project, 'app', '旅行')
  terminal = await createNode(w, ann.session, project, 'terminal', '終端機')
  const app = await overview(
    w,
    w.agentSession(w.agent(ann, 'R', { grants: [{ project, role: 'develop' }] })),
    project,
    page,
  )
  await publish(w, ann, project, page, app.versions[0]?.buildId ?? '')
  dev = new URL((await overview(w, ann.session, project, page)).devUrl ?? '').pathname
  own = dev.replace(/dev\/$/, '')
})
beforeEach(() => {
  program.dev.clear()
  program.dev.set(project, (path) => {
    const said = files[path.replace(dev, '')]
    return said ? { ...said, body: said.body.replaceAll('<dev>', dev) } : { type: 'text/plain', body: '', status: 404 }
  })
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

test('a developer sees it in the same confinement as a build, reading only', async () => {
  expect(dev).toMatch(/^\/app\/app-\w+\/dev\/$/)
  const app = await opened(bo)
  expect(app.status).toBe(200)
  const csp = app.headers.get('content-security-policy') ?? ''
  const built = await browser(bo).open(`${own}preview/1/`)
  const [, nonce = ''] = app.body.match(/<meta property="csp-nonce" nonce="([\w-]{22})">/) ?? []
  expect(nonce).not.toBe('')
  expect(csp.replace(` 'nonce-${nonce}'`, '').replaceAll('/dev/', '/preview/1/')).toBe(
    built.headers.get('content-security-policy') ?? 'none',
  )
  expect(csp).toContain(`style-src ${s.site}${dev} 'nonce-`)
  expect(app.headers.get('connection-allowlist')).toBe(
    built.headers.get('connection-allowlist')?.replaceAll('/preview/1/', '/dev/') ?? 'none',
  )
  const me = (await (await app.ask('me')).json()) as { value: object }
  expect(me.value).toMatchObject({ name: '阿寶', preview: true, canWrite: false })
  // Opened by itself it is in Aina's own page around apps, like any other.
  const alone = await browser(bo).request(dev, { headers: says.opening })
  expect(await alone.text()).toContain(`<iframe`)
})

test('its modules come under a key, each after what closes WebRTC, and lead to the others under it', async () => {
  const app = await opened(bo)
  const start = await app.get('@aina/start')
  const body = await start.text()
  expect(start.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
  const [first = '', ...rest] = body.split('\n')
  expect(first).toMatch(/^for ?\(.*RTC.*deleteProperty.*import "/)
  expect(first).toEndWith(`import "${app.keyed}src/a.ts"`)
  expect(rest).toEqual(['start()'])
  expect(await (await app.get('src/a.css?direct')).text()).toContain(`url(${app.keyed}src/b.png)`)
  const png = await app.get('src/b.png')
  expect([await png.text(), png.headers.get('cache-control')]).toEqual(['png', 'private, max-age=31536000, immutable'])
  expect(start.headers.get('cache-control')).toBe('no-store')
})

test('nothing else of what the server says gets through: no page, no redirect, no script by another name', async () => {
  const app = await opened(bo)
  const of = async (path: string) => {
    const r = await app.get(path)
    const { headers, status } = r
    expect(headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'self'; sandbox")
    expect([headers.get('location'), headers.get('set-cookie')]).toEqual([null, null])
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    return [status, headers.get('content-type')]
  }
  expect(await of('src/page.html')).toEqual([200, 'application/octet-stream'])
  expect(await of('src/odd.js')).toEqual([200, 'application/octet-stream'])
  expect((await of('src/away'))[0]).toBe(502)
  expect(await of('src/broken.ts')).toEqual([500, 'application/octet-stream'])
})

test('the server is told a path and what kind of answer is wanted, and nothing of who asks', async () => {
  const app = await opened(bo)
  program.calls.length = 0
  await app.file(`${app.keyed}src/%40x.ts?import&t=1`, {
    ...says.asking,
    accept: 'text/css',
    cookie: 'aina_login=secret',
  })
  expect(paths()).toEqual([{ project, path: `${dev}src/%40x.ts?import&t=1`, accept: 'text/css' }])
})

test('without a server they are told how to start one', async () => {
  program.dev.clear()
  // One that runs in another project is not taken for it.
  program.dev.set(other, () => ({ type: 'text/javascript', body: '1' }))
  const none = await browser(bo).open(dev)
  expect(none.status).toBe(503)
  expect(none.body).toContain(`cd ~/app/apps/${own.split('/')[2]} &amp;&amp; aina-dev`)
  expect(none.meta).toBeNull()
})

test('to everyone else there is nothing, with the live version and its link open to them too', async () => {
  const nowhere = await browser(vi).open('/app/never/dev/')
  const link = new URL((await openTo(s.world, ann, project, page, 'link')).link ?? '').pathname
  const closed = async (r: { status: number; body: string }) => {
    expect([r.status, r.body]).toEqual([404, nowhere.body])
  }
  expect((await browser(vi).open(own)).status).toBe(200)
  await closed(await browser(vi).open(dev))
  program.calls.length = 0
  // With what the link gave: nothing of it is good at the address of the server.
  const visit = await visitor(s, null).open(link)
  expect(visit.status).toBe(200)
  const token = visit.meta?.token
  const asked = await s.fetch(`${s.site}${dev}_aina/me`, {
    headers: { ...says.asking, authorization: `Bearer ${token}` },
  })
  expect(asked.status).toBe(401)
  const [, key] = visit.body.match(/_aina\/p\/([^/]+)\//) ?? []
  expect((await visit.file(`${dev}_aina/p/${key}/@vite/client`)).status).toBe(404)
  expect((await visitor(s, null).open(`${link}dev/`)).meta?.base).toBe(link)
  expect((await visitor(s, null).open(dev)).status).toBe(401)
  expect(paths()).toEqual([])
  await openTo(s.world, ann, project, page, 'private')
})

test('it tells the page of updates, and only in the language of Vite', async () => {
  const app = await opened(bo)
  const live = updates(app.keyed)
  await until(() => live.said.length > 0)
  expect([live.said, live.ws.protocol]).toEqual([['hello'], 'vite-hmr'])
  live.ws.send('ping')
  await until(() => program.calls.some((c) => c.name === 'dev_send' && c.input.data === 'ping'))
  expect(program.calls.findLast((c) => c.name === 'dev_open')?.input.path).toBe(`${dev}?token=t`)
  live.ws.close()
  await until(() => program.calls.some((c) => c.name === 'dev_close'))
  const others = [updates(app.keyed, 'other'), updates(app.keyed.replace(/p\/.{8}/, 'p/AAAAAAAA'))]
  program.dev.clear()
  others.push(updates(app.keyed))
  await until(() => others.every((o) => o.closed !== null))
  expect(others.flatMap((o) => o.said)).toEqual([])
})

const ends: Record<
  string,
  { readonly stop: () => Promise<unknown>; readonly back: () => Promise<unknown>; readonly status: number }
> = {
  'the person becomes a member who only uses it': {
    stop: async () => s.world.grant(bo, project, 'use', ann),
    back: async () => s.world.grant(bo, project, 'develop', ann),
    status: 404,
  },
  'the project is archived': {
    stop: () => s.world.ok(ann.session, 'projects.retire', { projectId: project }),
    back: () => s.world.ok(ann.session, 'projects.activate', { projectId: project }),
    // Whoever could open it is told why, as for the other addresses of the app.
    status: 403,
  },
  'the terminal is taken out of the project': {
    stop: () => act('tree.delete_node', { nodeId: terminal }),
    back: () => act('tree.restore_node', { nodeId: terminal }),
    status: 404,
  },
}
for (const [when, { stop, back, status }] of Object.entries(ends)) {
  test(`all of it ends when ${when}`, async () => {
    const app = await opened(bo)
    const live = updates(app.keyed)
    await until(() => live.said.length > 0)
    await stop()
    program.calls.length = 0
    expect((await app.get('@vite/client')).status).toBe(404)
    expect((await app.ask('me')).status).toBe(401)
    expect((await browser(bo).open(dev)).status).toBe(status)
    expect(paths()).toEqual([])
    await until(() => live.closed !== null)
    expect(live.closed).toBe(4401)
    await back()
    expect((await opened(bo)).status).toBe(200)
  })
}

test('the updates end with the server, and with the terminal program', async () => {
  const app = await opened(bo)
  const live = [updates(app.keyed), updates(app.keyed)]
  await until(() => live.every((l) => l.said.length > 0))
  const [socket = ''] = program.calls.flatMap((c) => (c.name === 'dev_open' ? [String(c.input.socket)] : [])).slice(-2)
  program.tell({ event: 'dev_gone', value: { project, socket } })
  await until(() => live.filter((l) => l.closed === 1001).length === 1)
  program.drop()
  await until(() => live.every((l) => l.closed === 1001))
  program.restart()
})

test('when the project is deleted its updates end, and its address is one that never was', async () => {
  const [app, elsewhere] = [await opened(bo), await browser(bo).open('/app/never/dev/')]
  const live = updates(app.keyed)
  await until(() => live.said.length > 0)
  await s.world.ok(ann.session, 'projects.retire', { projectId: project })
  const archived = await browser(vi).open(dev)
  expect([archived.status, archived.body]).toEqual([404, elsewhere.body])
  await s.world.ok(ann.session, 'projects.delete', { projectId: project, name: '旅行' })
  await s.world.aina.deletion.settle()
  await until(() => live.closed !== null)
  expect(live.closed).toBe(4401)
  program.calls.length = 0
  for (const who of [ann, bo]) {
    const after = await browser(who).open(dev)
    expect([after.status, after.body]).toEqual([404, elsewhere.body])
  }
  expect((await app.get('@vite/client')).status).toBe(404)
  const again = updates(app.keyed)
  await until(() => again.closed !== null)
  expect([again.said, paths(), program.calls.filter((c) => c.name === 'dev_open')]).toEqual([[], [], []])
})
