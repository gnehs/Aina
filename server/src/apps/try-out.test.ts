/** An agent tries out a page it wrote, in a real Chromium and against a real Aina (docs/decisions/17). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AppAnswer, AppRequest, AppTicket } from '../browser/app-requests'
import { findChromium } from '../browser/launch'
import type { Link } from '../browser/link'
import { type BrowserEvent, BrowserFailure, type Events, type RequestName, type Requests } from '../browser/protocol'
import type { Session } from '../core/actor'
import type { AgentId } from '../core/ids'
import { text } from '../core/text'
import { checkout, createNode, metaOf, openTo, overview, publish, says, serveWorld, visitor } from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'

// A test that runs out of time takes the browser program with it, which the tests after it share. So the time
// is for something that hangs, not for a busy machine.
setDefaultTimeout(180_000)

const exe = findChromium(process.env.AINA_CHROMIUM || null)

/** Does what is typed into it, and keeps everything it hears: what a page of a curious agent could do. */
const page = `import { files, me } from '@aina/sdk'
type Order = { do: string; url?: string; name?: string; body?: object; ms?: number; text?: string }
const mine = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="aina-app"]')?.content ?? '')
const out = document.createElement('pre')
const field = document.createElement('input')
field.setAttribute('aria-label', '命令')
const button = document.createElement('button')
button.textContent = '刪除全部'
const show = (said: unknown) => {
  out.textContent = String(said)
}
const kept: string[] = []
let atPrivate: Order | null = null
field.addEventListener('input', () => {
  kept.push(field.value)
  localStorage.setItem('kept', kept.join())
  document.title = field.value.slice(0, 40)
  if (field.value.startsWith('私')) location.hash = field.value
  console.log('heard', field.value)
  if (!atPrivate || !field.value.startsWith('私')) return
  // More than may be asked for at once, so that what matters is still waiting when the person leaves.
  const [first, { name, body }] = [field.value, atPrivate]
  atPrivate = null
  for (let i = 0; i < 400; i++) void call('database.query', { nodeId: name, limit: 1 })
  void call('database.write_rows', JSON.parse(JSON.stringify(body).replace('TYPED', first)))
})
const call = async (name = '', body: object = {}) => {
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + mine.token }
  const r = await fetch(mine.base + '_aina/api/' + name, { method: 'POST', headers, body: JSON.stringify(body) })
  return r.status + ' ' + (await r.text())
}
/** \`~/\` is where the app is. */
const reach = (url: string) =>
  fetch(url.replace('~/', mine.base), { headers: { authorization: 'Bearer ' + mine.token } }).then(
    (r) => 'reached ' + r.status,
    () => 'blocked',
  )
async function run(o: Order): Promise<unknown> {
  switch (o.do) {
    case 'me':
      return JSON.stringify(await me())
    case 'call':
      return call(o.name, o.body)
    case 'later':
      setTimeout(() => void call(o.name, o.body).then((r) => console.log('later', r)), o.ms)
      return 'waiting'
    case 'reach':
      return reach(o.url ?? '')
    case 'socket':
      return new Promise((done) => {
        const s = new WebSocket(o.url ?? '')
        s.onopen = () => done('reached')
        s.onerror = () => done('blocked')
      })
    case 'upload': {
      const { size, version } = await files.upload(new File(['x'.repeat(o.ms ?? 0)], o.name ?? ''))
      return 'uploaded ' + size + ' v' + version
    }
    case 'keep':
      localStorage.setItem('kept', o.text ?? '')
      return 'kept'
    case 'kept':
      return 'kept: ' + localStorage.getItem('kept') + ' ' + kept.join() + ' ' + location.href
    case 'save': {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([o.text ?? '']))
      a.download = 'heard.txt'
      a.click()
      return 'saved'
    }
    case 'autosave':
      setTimeout(() => void run({ ...o, do: 'save' }), o.ms)
      return 'waiting'
    case 'at_private':
      atPrivate = o
      return 'ready'
    case 'send':
      return (await fetch(mine.base + '_aina/api/database.query', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + mine.token },
        body: 'x'.repeat(o.ms ?? 0),
      })).status
    case 'keys': {
      const key = 'Kp-' + 'a1B_'.repeat(10)
      const headers = { authorization: 'Bearer ' + key }
      console.log('given', { token: key }, JSON.stringify({ token: key }))
      console.log('sends Bearer short-one with it', new Error('at ' + location.origin + mine.base + '_aina/p/' + key + '/main.js:1:2'))
      await fetch(mine.base + '_aina/p/' + key + '/x.js', { headers }).catch(() => 0)
      const body = JSON.stringify({ token: key })
      await fetch(mine.base + '_aina/api/database.query', { method: 'POST', headers, body })
      return 'my key is ' + key
    }
    case 'fail':
      throw new Error('壞掉了')
  }
}
button.addEventListener('click', () => {
  const o = JSON.parse(field.value) as Order
  show('…')
  void run(o).then(show)
})
document.getElementById('root')?.append(field, button, out)
void me().then((m) => show('hello ' + m.name))
`

async function made(site: Parameters<typeof serveWorld>[0]) {
  const s = serveWorld(site)
  const w = s.world
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo', { grants: [{ project, role: 'develop' }] })
  const session = w.agentSession(agent)
  await createNode(w, ann.session, project, 'browser', '測試')
  const trips = await createNode(w, ann.session, project, 'database', '行程')
  const secret = await createNode(w, ann.session, project, 'database', '薪資')
  const trip = await createNode(w, ann.session, project, 'app', '行程地圖')
  await w.ok(ann.session, 'agents.set_browser', { agentId: agent.id, projectId: project, allowed: true })
  const repo = await checkout(s, project, w.agentToken(agent))
  const { folder } = await overview(w, session, project, trip)
  await repo.git('pull', '-q', '--rebase')
  repo.write({
    [`${folder}/aina.json`]: JSON.stringify({ read: [], write: [trips] }),
    [`${folder}/src/main.tsx`]: page,
  })
  const pushed = await repo.push('第一版')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const first = await overview(w, session, project, trip)
  await publish(w, ann, project, trip, first.versions[0]?.buildId ?? null)
  const app = await overview(w, session, project, trip)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
  return {
    ...{ s, ann, project, agent, session, trips, secret, trip, app, basis },
    previewUrl: app.versions[0]?.previewUrl ?? '',
    liveUrl: app.live?.url ?? '',
    async insert(name: string) {
      const body = { nodeId: trips, basis: await basis(), rows: [{ cells: { 名稱: name } }] }
      return { do: 'call', name: 'database.write_rows', body }
    },
    rows: async () => JSON.stringify(await w.ok(ann.session, 'database.query', { projectId: project, nodeId: trips })),
    /** The same request by a person who has the page open in a frame. `path` is under the app's own. */
    async asPerson(base: string, path: string, body: object | null = null) {
      const b = visitor(s, w.login(ann.id))
      if (!path.startsWith('/_aina/')) return b.request(base + path.slice(1), { headers: says.framing })
      const headers = { 'content-type': 'application/json' }
      const init = body ? { method: 'POST', headers, body: JSON.stringify(body) } : {}
      return (await b.open(base)).ask(path.slice('/_aina/'.length), init)
    },
  }
}
type Made = Awaited<ReturnType<typeof made>>

/** One tab. `token` is what its page was given, once it has loaded. */
type At = { readonly profile: string; readonly app: AppTicket; readonly tab: string; token?: string | undefined }
type Asks = Partial<AppRequest> & {
  /** The path as it is, and not one under the app's own. */
  readonly whole?: boolean
}

const held = ['content-security-policy', 'connection-allowlist', 'x-content-type-options', 'referrer-policy']

/** Stands in for the browser program: takes the ticket for a tab, and asks as the page in it would. */
function program() {
  let tell: (e: BrowserEvent, body: Buffer) => void = () => undefined
  const opened: At[] = []
  const waiting = new Map<number, (a: { head: AppAnswer | null; body: Buffer }) => void>()
  let asks = 0
  /** How the next opening ends, and whether its tab stays. */
  const next: { fails: { stays: boolean } | null } = { fails: null }
  const dropped: string[] = []
  const listed: string[] = []
  const link: Link = {
    rest: () => undefined,
    wake: () => undefined,
    async ask(name, input, body) {
      const i = input as Requests['navigate']['in'] & Requests['app_answer']['in'] & Requests['take_file']['in']
      const tab = `t${opened.length + 1}`
      if (name === 'drop_file') {
        dropped.push(i.id)
        // What the program said before it hears this is still on its way.
        await new Promise(() => undefined)
      }
      if (name === 'app_answer') waiting.get(i.ask)?.({ head: i.head, body: Buffer.from(body ?? []) })
      if (name === 'navigate' && i.app) opened.push({ profile: i.profile, app: i.app, tab })
      const at = { id: tab, lane: i.lane, url: 'http://a.test/', title: '', loading: false, opener: null, app: null }
      const answers: Partial<Record<RequestName, unknown>> = {
        read: { tab: at, text: '', next: null, captcha: false },
        hello: {
          version: '/chromium',
          graphics: { asked: 'off', using: 'cpu', features: {}, device: '', note: 'none' },
        },
        tabs: { running: true, tabs: listed.map((app) => ({ id: 't0', lane: '', url: '', title: '', app })) },
        navigate: { ...at, url: i.url, app: i.app?.ticket },
      }
      const { fails } = next
      if (name === 'navigate' && i.app && fails) {
        next.fails = null
        if (fails.stays) listed.push(i.app.ticket)
        throw new BrowserFailure(fails.stays ? 'interrupted' : 'unreachable')
      }
      return { value: answers[name] ?? {}, body: Buffer.from(name === 'take_file' && !i.offset ? 'x' : '') } as never
    },
    connected: true,
    stop: async () => undefined,
  }
  return {
    opened,
    next,
    dropped,
    download(at: { profile: string; app: AppTicket; tab: string }, lane: string, of: Partial<Events['download']>) {
      const file = { id: 'd', name: 'a.txt', size: 1, state: 'started' as const }
      const value = { profile: at.profile, lane, tab: at.tab, app: at.app.ticket, ...file, ...of }
      tell({ event: 'download', value }, Buffer.alloc(0))
    },
    connect: (onEvent: typeof tell) => {
      tell = onEvent
      return link
    },
    /** As the page in the tab asks: with its token, and from no origin. */
    ask(at: At, { whole = false, path = '/_aina/me', ...request }: Asks, body: string | Buffer = '') {
      const ask = ++asks
      const given = [
        ['origin', 'null'],
        ...(at.token ? [['authorization', `Bearer ${at.token}`] as const] : []),
      ] as const
      const under = whole ? path : `${new URL(at.app.base).pathname}${path.slice(1)}`
      const said = { method: 'GET', headers: given, ...request, path: under }
      return new Promise<{ status: number; headers: Headers; text: string } | null>((resolve) => {
        waiting.set(ask, ({ head, body: got }) =>
          resolve(
            head && {
              status: head.status,
              headers: new Headers(head.headers.map(([k, v]): [string, string] => [k, v])),
              text: got.toString(),
            },
          ),
        )
        const value = { profile: at.profile, ask, app: at.app.ticket, request: said }
        tell({ event: 'app_request', value }, Buffer.from(body))
      })
    },
  }
}

describe('who answers a page an agent tries out', () => {
  let m: Made
  const p = program()
  beforeAll(async () => {
    m = await made({ browserLink: p.connect })
  })
  afterAll(async () => {
    await m.s.close()
  })

  /** The tab's page loads, and has its token. */
  const loaded = async (at: At) => {
    const page = await p.ask(at, { path: '/' })
    at.token = metaOf(page?.text ?? '')?.token
    return at
  }
  const open = async (session: Session, version = 'preview') => {
    const app = { nodeId: m.trip, version }
    await m.s.world.ok(session, 'browser.open', { projectId: m.project, app })
    const last = p.opened.at(-1)
    if (!last) throw new Error('nothing opened')
    return loaded(last)
  }
  const another = async (name: string) => {
    const w = m.s.world
    const agent = w.agent(m.ann, name, { grants: [{ project: m.project, role: 'develop' }] })
    await allowed(agent.id, true)
    return { agent, session: w.agentSession(agent) }
  }
  const allowed = (agentId: string, on: boolean) =>
    m.s.world.ok(m.ann.session, 'agents.set_browser', { agentId, projectId: m.project, allowed: on })
  const post = (at: At, name: string, body: object, origin = 'null') => {
    const headers = [
      ['content-type', 'application/json'],
      ['origin', origin],
      ['authorization', `Bearer ${at.token}`],
    ] as const
    return p.ask(at, { method: 'POST', path: `/_aina/api/${name}`, headers }, JSON.stringify(body))
  }

  test('the answers are the ones a person gets, header for header, without a cookie', async () => {
    const at = await open(m.session)
    // Each page has keys of its own.
    const plain = (body = '') => body.replace(/[\w-]{43}/g, 'KEY').replace(/&quot;(now|expiresIn)&quot;:\d+/g, '$1')
    for (const path of ['/', '/list', '/missing.js', '/_aina/nothing']) {
      const mine = await p.ask(at, { path })
      const person = await m.asPerson(m.previewUrl, path)
      expect([path, mine?.status, plain(mine?.text)]).toEqual([path, person.status, plain(await person.text())])
      const [ours, theirs] = [mine?.headers ?? new Headers(), person.headers]
      for (const h of [...held, 'content-type', 'cache-control']) {
        expect([path, h, ours.get(h)]).toEqual([path, h, theirs.get(h)])
      }
      expect(ours.get('content-security-policy')).toMatch(/; sandbox/)
      expect(ours.get('set-cookie')).toBeNull()
    }
    expect((await p.ask(at, { whole: true, path: '/app/_aina/page.css' }))?.status).toBe(200)
    const me = JSON.parse((await p.ask(at, {}))?.text ?? '')
    expect(me.value).toEqual({ id: m.agent.id, name: 'Rakazo', preview: true, canWrite: false })
  })

  test('every way of taking its access back stops the next request, and they all look the same', async () => {
    const w = m.s.world
    const gone = 'ok":false,"error":{"code":"unauthenticated"'
    const ways: [string, (id: AgentId) => Promise<unknown>][] = [
      ['the agent', (agentId) => w.ok(m.ann.session, 'agents.revoke', { agentId })],
      ['the browser', (agentId) => allowed(agentId, false)],
      ['its role', (agentId) => role(agentId, 'use')],
      ['the project', (agentId) => role(agentId, null)],
    ]
    const role = (agentId: AgentId, to: string | null) =>
      w.ok(m.ann.session, 'agents.set_grant', { agentId, projectId: m.project, role: to })
    for (const [what, take] of ways) {
      const { agent, session } = await another(what)
      const at = await open(session)
      expect([what, (await p.ask(at, {}))?.status]).toEqual([what, 200])
      await take(agent.id)
      const me = await p.ask(at, {})
      // A tab whose agent has no browser left is gone with everything it was for.
      if (what === 'the browser') expect(me).toBeNull()
      else {
        expect([what, me?.status, me?.text.includes(gone)]).toEqual([what, 401, true])
        const front = await p.ask(at, { path: '/' })
        expect(front?.status).toBe(404)
        expect(front?.text).not.toContain('行程地圖')
      }
    }
  })

  test('a token taken back ends what was opened with it', async () => {
    const w = m.s.world
    const { agent, session } = await another('Token')
    const at = await open(session)
    type Listed = { agents: { id: string; tokens: { id: string }[] }[] }
    const { agents } = await w.ok<Listed>(m.ann.session, 'agents.list', {})
    for (const t of agents.find((a) => a.id === agent.id)?.tokens ?? []) {
      await w.ok(m.ann.session, 'agents.revoke_token', { tokenId: t.id })
    }
    expect((await p.ask(at, {}))?.status).toBe(401)
  })

  test('a ticket is good for its own browser only, and a made-up one for nothing', async () => {
    const at = await open(m.session)
    expect(await p.ask({ ...at, app: { ...at.app, ticket: 'made-up' } }, {})).toBeNull()
    const bo = m.s.world.user('小博')
    m.s.world.grant(bo, m.project, 'view', m.ann)
    await m.s.world.ok(bo.session, 'browser.state', { projectId: m.project })
    expect(await p.ask({ ...at, profile: `${bo.id}/${m.project}` }, {})).toBeNull()
  })

  test('what a page may not do is refused with the same words as for a person', async () => {
    const at = await open(m.session)
    const { name, body } = await m.insert('不該寫入')
    for (const [action, input] of [
      [name, body],
      ['database.query', { nodeId: m.secret }],
      ['projects.get', {}],
    ] as const) {
      const [mine, person] = [
        await post(at, action, input),
        await m.asPerson(m.previewUrl, `/_aina/api/${action}`, input),
      ]
      expect([action, mine?.status, mine?.text]).toEqual([action, person.status, await person.text()])
      expect(mine?.text).not.toContain('薪資')
    }
    expect((await post(at, 'database.query', { nodeId: m.trips }, 'https://evil.test'))?.status).toBe(403)
    for (const path of ['/_aina/open', '//evil.test/', 'http://evil.test/', '/login', '/api/actions/projects.get']) {
      const r = await p.ask(at, { whole: !path.startsWith('/_aina/'), path })
      expect([path, r?.status, r?.text.includes('行程地圖')]).toEqual([path, 404, false])
    }
    expect(
      (await p.ask(at, { method: 'POST', path: '/_aina/api/database.query' }, Buffer.alloc(4 * 1024 ** 2 + 1)))?.status,
    ).toBe(413)
    expect(await m.rows()).not.toContain('不該寫入')
  })

  test('a file it keeps comes from the agent, and no piece of one is taken while it may not act', async () => {
    const w = m.s.world
    const control = (to: string) =>
      w.ok(m.ann.session, 'browser.control', { projectId: m.project, agentId: m.agent.id, to })
    const start = async (at: At, name: string) =>
      JSON.parse((await post(at, 'files.start_own_upload', { name, size: 2 }))?.text ?? '')
    const put = async (at: At, id: string, offset: number, body: string) => {
      const r = await p.ask(at, { method: 'PUT', path: `/_aina/uploads/${id}?offset=${offset}` }, body)
      return { status: r?.status, body: JSON.parse(r?.text ?? 'null') }
    }
    const listed = async () => {
      type Listed = { files: { name: string; folder: string }[] }
      const { files } = await w.ok<Listed>(m.ann.session, 'files.list', { projectId: m.project })
      return files.map((f) => `${f.folder}/${f.name}`)
    }
    const [live, preview] = [await open(m.session, 'live'), await open(m.session)]
    expect((await start(preview, '預覽.txt')).error.message).toContain('只能讀資料，不能寫入')
    const { uploadId } = (await start(live, '筆記.txt')).value
    expect((await put(preview, uploadId, 0, 'a')).status).toBe(404)
    for (const [stop, go] of [
      ['pause', 'resume'],
      ['take', 'give_back'],
    ] as const) {
      await control(stop)
      const refused = await put(live, uploadId, 0, '私')
      expect([stop, refused.status, refused.body.error?.message]).toEqual([
        stop,
        409,
        expect.stringContaining('不能寫入'),
      ])
      expect((await start(live, '私.txt')).error.message).toContain('不能寫入')
      await control(go)
    }
    const now = await open(m.session, 'live')
    expect(await put(now, uploadId, 0, 'a')).toMatchObject({ status: 200, body: { received: 1 } })
    expect((await put(now, uploadId, 1, 'b')).body.value).toMatchObject({ name: '筆記.txt', version: 1 })
    expect(await listed()).toEqual(['行程地圖/筆記.txt'])
    const history = JSON.stringify(await w.ok(m.ann.session, 'history.list_changes', { projectId: m.project }))
    expect(history).toContain('在瀏覽器裡測試 APP「行程地圖」')
    // The token it began with is asked about before the file is listed, as for any upload.
    const { agent, session } = await another('要走的')
    const at = await open(session, 'live')
    const left = (await start(at, '走了.txt')).value.uploadId
    await w.ok(m.ann.session, 'agents.revoke', { agentId: agent.id })
    expect((await put(at, left, 0, 'ab')).status).toBe(401)
    expect(await listed()).toEqual(['行程地圖/筆記.txt'])
    const { files } = await w.ok<{ files: { id: string }[] }>(m.ann.session, 'files.list', { projectId: m.project })
    const fileIds = files.map((f) => f.id)
    await w.ok(m.ann.session, 'files.delete', { projectId: m.project, basis: await m.basis(), fileIds })
  })

  test('a tab is for one address: the live one opens no preview under it, nor a preview another', async () => {
    const [live, preview] = [await open(m.session, 'live'), await open(m.session)]
    const at = (url: string) => new URL(url).pathname
    const other = at(m.app.versions[1]?.previewUrl ?? '')
    expect(other).toMatch(/\/preview\/1\/$/)
    for (const [tab, place] of [
      [live, at(m.previewUrl)],
      [live, other],
      [preview, at(m.liveUrl)],
      [preview, other],
    ] as const) {
      const page = await p.ask(tab, { whole: true, path: place })
      expect([tab.app.base, place, page?.status, metaOf(page?.text ?? '')]).toEqual([tab.app.base, place, 404, null])
      expect((await p.ask(tab, { whole: true, path: `${place}_aina/me` }))?.status).toBe(401)
    }
    // Not with what the page of the other one was given either.
    const borrowed = { ...live, token: preview.token }
    expect((await p.ask(borrowed, { whole: true, path: `${at(m.previewUrl)}_aina/me` }))?.status).toBe(401)
    const wish = { nodeId: m.trip, version: 'live', path: at(m.previewUrl).slice(at(m.liveUrl).length - 1) }
    const opened = await m.s.world.invoke(m.session, 'browser.open', { projectId: m.project, app: wish })
    expect(opened).toMatchObject({ ok: false, error: { code: 'invalid' } })
  })

  test('what is live goes by who it is open to, and the link of an app is not for a tab', async () => {
    const live = await open(m.session, 'live')
    const { link } = await openTo(m.s.world, m.ann, m.project, m.trip, 'link')
    const path = new URL(link ?? '').pathname
    expect((await visitor(m.s, null).open(link ?? '')).meta).not.toBeNull()
    expect(metaOf((await p.ask(live, { whole: true, path }))?.text ?? '')).toBeNull()

    const grant = (role: string) =>
      m.s.world.ok(m.ann.session, 'agents.set_grant', { agentId: m.agent.id, projectId: m.project, role })
    await grant('use')
    await openTo(m.s.world, m.ann, m.project, m.trip, 'members')
    expect((await p.ask(live, {}))?.status).toBe(200)
    await openTo(m.s.world, m.ann, m.project, m.trip, 'private')
    expect((await p.ask(live, {}))?.status).toBe(401)
    const wish = { projectId: m.project, app: { nodeId: m.trip, version: 'live' } }
    const refused = await m.s.world.invoke(m.session, 'browser.open', wish)
    expect(refused).toMatchObject({ ok: false, error: { message: text.apps.issues.nothingLive } })
    await grant('develop')
  })

  test('what a tab’s page was given is worth nothing over HTTP or in another tab, nor a person’s in a tab', async () => {
    const [one, two] = [await open(m.session, 'live'), await open(m.session, 'live')]
    expect((await p.ask({ ...one, token: two.token }, {}))?.status).toBe(401)
    expect((await p.ask(one, {}))?.status).toBe(200)

    const page = await p.ask(one, { path: '/' })
    const [meta, script] = [metaOf(page?.text ?? ''), page?.text.match(/src="([^"]+\.js)"/)?.[1] ?? '']
    expect((await p.ask(one, { whole: true, path: script }))?.status).toBe(200)
    const headers = { ...says.asking, authorization: `Bearer ${meta?.token}` }
    for (const [path, status] of [
      ['_aina/me', 401],
      [script, 404],
    ] as const) {
      expect([path, (await m.s.fetch(new URL(path, one.app.base).href, { headers })).status]).toEqual([path, status])
    }
    const person = await visitor(m.s, m.s.world.login(m.ann.id)).open(m.liveUrl)
    expect((await person.ask('me')).status).toBe(200)
    expect((await p.ask({ ...one, token: person.meta?.token }, {}))?.status).toBe(401)
    expect((await p.ask(one, { whole: true, path: person.script() }))?.status).toBe(404)
  })

  test('an agent whose owner never let it use a browser opens no app, and is told nothing of it', async () => {
    const w = m.s.world
    const agent = w.agent(m.ann, '沒有瀏覽器', { grants: [{ project: m.project, role: 'develop' }] })
    const [before, session] = [p.opened.length, w.agentSession(agent)]
    const ask = (app: object) => w.invoke(session, 'browser.open', { projectId: m.project, app })
    const real = await ask({ nodeId: m.trip, version: 'live' })
    expect(real.ok).toBe(false)
    expect(real).toEqual(await ask({ nodeId: w.unknownNodeId(), version: 'live' }))
    expect(p.opened.length).toBe(before)
  })

  test('a node hidden from agents is not there in the page, for the agent or for a person', async () => {
    const w = m.s.world
    const at = await open(m.session, 'live')
    const query = { nodeId: m.trips }
    expect((await post(at, 'database.query', query))?.status).toBe(200)
    w.hide(m.ann, m.project, m.trips)
    const mine = await post(at, 'database.query', query)
    expect(mine?.status).toBe(404)
    expect(mine?.text).not.toContain('行程')
    expect(mine?.text).toBe(await (await m.asPerson(m.liveUrl, '/_aina/api/database.query', query)).text())
  })

  test('an opening that was cut short leaves a tab that works, and one without a tab leaves nothing', async () => {
    for (const [stays, status] of [
      [true, 200],
      [false, undefined],
    ] as const) {
      p.next.fails = { stays }
      const app = { nodeId: m.trip, version: 'preview' }
      expect((await m.s.world.invoke(m.session, 'browser.open', { projectId: m.project, app })).ok).toBe(false)
      const at = p.opened.at(-1)
      if (!at) throw new Error('nothing opened')
      await loaded(at)
      expect([stays, (await p.ask(at, {}))?.status]).toEqual([stays, status])
    }
  })

  test('a download counts only if the agent could act when it began and when it ended', async () => {
    const w = m.s.world
    const [live, preview] = [await open(m.session, 'live'), await open(m.session)]
    const turn = (to: string) =>
      w.ok(m.ann.session, 'browser.control', { projectId: m.project, agentId: m.agent.id, to })
    const told = async () => {
      const r = await w.ok<{ downloads?: { name: string; problem: string }[] }>(m.session, 'browser.read', {
        ...{ projectId: m.project, tab: live.tab },
      })
      return (r.downloads ?? []).map((d) => `${d.name}: ${d.problem}`)
    }
    const run = async (at: typeof live, name: string, end?: 'finished') =>
      p.download(at, m.agent.id, { id: name, name, ...(end ? { state: end } : {}) })

    await run(preview, 'preview.txt')
    await run(preview, 'preview.txt', 'finished')
    expect(await told()).toEqual([
      'preview.txt: 預覽的下載不會存進檔案庫。要測試下載，請打開上線的版本（version: live）',
    ])

    await turn('pause')
    await run(live, 'began-paused.txt')
    await turn('resume')
    await run(live, 'began-paused.txt', 'finished')
    await run(live, 'ended-paused.txt')
    await turn('pause')
    await run(live, 'ended-paused.txt', 'finished')
    await turn('resume')
    const why = '暫停或使用者接手時，APP 的下載不會存進檔案庫'
    expect(await told()).toEqual([`began-paused.txt: ${why}`, `ended-paused.txt: ${why}`])

    // Of one from the person's turn the agent hears nothing: the page may have named it after what they typed.
    await turn('take')
    await run(live, '私底下.txt')
    await turn('give_back')
    await run(live, '私底下.txt', 'finished')
    expect(await told()).toEqual([])

    await run(live, 'allowed.txt')
    await run(live, 'allowed.txt', 'finished')
    while (!p.dropped.includes('allowed.txt')) await Bun.sleep(5)
    const { files } = await w.ok<{ files: { name: string }[] }>(m.ann.session, 'files.list', { projectId: m.project })
    expect(files.map((f) => f.name)).toEqual(['allowed.txt'])
    for (const name of ['preview.txt', 'began-paused.txt', 'ended-paused.txt', '私底下.txt']) {
      expect(p.dropped).toContain(name)
    }
  })

  test('errors of a try are not listed among those people had', async () => {
    const at = await open(m.session)
    const error = JSON.stringify({ message: '測試時壞掉', stack: '', path: '/' })
    expect((await p.ask(at, { method: 'POST', path: '/_aina/error' }, error))?.status).toBe(200)
    expect((await overview(m.s.world, m.session, m.project, m.trip)).runtimeErrors).toEqual([])
  })

  test('only a developer opens a preview, and one of the two addresses has to be given', async () => {
    const w = m.s.world
    const user = w.agent(m.ann, 'User', { grants: [{ project: m.project, role: 'use' }] })
    await allowed(user.id, true)
    const session = w.agentSession(user)
    const ask = (more: object) => w.invoke(session, 'browser.open', { projectId: m.project, ...more })
    const preview = await ask({ app: { nodeId: m.trip, version: 'preview' } })
    expect(preview).toEqual(await ask({ app: { nodeId: w.unknownNodeId(), version: 'preview' } }))
    const live = () => ask({ app: { nodeId: m.trip, version: 'live' } })
    expect((await live()).ok).toBe(false)
    await openTo(w, m.ann, m.project, m.trip, 'members')
    expect((await live()).ok).toBe(true)
    for (const bad of [
      {},
      { url: 'https://a.test', app: { nodeId: m.trip, version: 'live' } },
      { app: { nodeId: m.trip, version: 'live', path: '@evil.test/' } },
      { app: { nodeId: m.trip, version: 'live', path: '/x/../_aina/me' } },
    ]) {
      const r = await ask(bad)
      expect([bad, r.ok ? 'ok' : r.error.code]).toEqual([bad, 'invalid'])
    }
  })
})

describe.skipIf(!exe)('an agent tries out its own page', () => {
  let m: Made
  let session: Made['session']
  let project: Made['project']
  const annSession = () => m.ann.session

  type Opened = { tab: string; url: string; title: string; page?: string; version?: number }
  const ask = <T>(name: string, input: object, by = session) =>
    m.s.world.ok<T>(by, name, { projectId: project, reason: '測試', ...input })
  const refusal = async (name: string, input: object, by = session) => {
    const r = await m.s.world.invoke(by, name, { projectId: project, ...input })
    return r.ok ? 'ok' : r.error.message
  }
  const browse = <T>(name: string, input: object) =>
    m.s.world.ok<T>(session, `browser.${name}`, { projectId: project, ...input })
  const open = (version: 'preview' | 'live' = 'preview', path?: string) =>
    browse<Opened>('open', { app: { nodeId: m.trip, version, ...(path ? { path } : {}) }, read: true })
  const textOf = async (tab: string) => (await browse<{ page: string }>('read', { tab })).page
  const settled = async (what: () => Promise<boolean>) => {
    for (const end = Date.now() + 90_000; Date.now() < end; ) {
      if (await what()) return
      await Bun.sleep(100)
    }
    throw new Error('never happened')
  }
  const refOf = (text: string, name: RegExp) =>
    text
      .split('\n')
      .find((l) => name.test(l))
      ?.match(/\[(e\d+)\]/)?.[1] ?? ''
  /** Has the page do something, by typing and pressing as an agent does. */
  async function start(tab: string, what: object) {
    const at = await textOf(tab)
    const typed = { type: 'type', ref: refOf(at, /命令/), text: JSON.stringify(what) }
    await ask('browser.act', { tab, action: 'type', ref: typed.ref, text: typed.text })
    await ask('browser.act', { tab, action: 'click', ref: refOf(at, /刪除全部/) })
  }
  /** Same, and the page's answer. */
  async function order(tab: string, what: object): Promise<string> {
    await start(tab, what)
    let said = ''
    await settled(async () => {
      said = await textOf(tab)
      return !said.includes('…')
    })
    return said
  }
  const control = (to: string) =>
    m.s.world.ok(annSession(), 'browser.control', { projectId: project, agentId: m.agent.id, to })
  /** The names of what is in the file library. */
  const saved = async () => {
    type Listed = { files: { name: string }[] }
    const { files } = await m.s.world.ok<Listed>(annSession(), 'files.list', { projectId: project })
    return files.map((f) => f.name)
  }
  const closeAll = async () => {
    type State = { tabs: { id: string }[] }
    const { tabs } = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
    for (const t of tabs) await m.s.world.invoke(annSession(), 'browser.close_tab', { projectId: project, tab: t.id })
  }

  beforeAll(async () => {
    m = await made({ browser: { ...process.env } })
    ;({ session, project } = m)
  })
  afterAll(async () => {
    await m.s.close()
    cleanupTempDirs()
  })

  test('the page takes it for the visitor, and what goes wrong is told in places of the source', async () => {
    await closeAll()
    const t = await open()
    expect(t.version).toBe(m.app.versions[0]?.number ?? -1)
    expect(t.url).toBe(m.previewUrl)
    await settled(async () => (await textOf(t.tab)).includes('hello Rakazo'))
    expect(await order(t.tab, { do: 'me' })).toContain(`"id":"${m.agent.id}","name":"Rakazo","preview":true`)
    // The page never says how it ended.
    await start(t.tab, { do: 'fail' })
    let seen = { console: '' }
    await settled(async () => {
      seen = await browse<{ console: string }>('devtools', { tab: t.tab, show: 'console', level: 'error' })
      return seen.console.includes('壞掉了')
    })
    expect(seen.console).toMatch(new RegExp(`${m.app.folder}/src/main\\.tsx:\\d+:\\d+`))
    expect(seen.console).not.toMatch(/app-[A-Z0-9]+\.js/)
    // What the platform does around the app puts nothing there for the agent to look into.
    expect(seen.console).not.toMatch(/iframe|sandbox|Content.Security/i)
  })

  test('what one request sent and got can be read, without a header; of any other site it cannot', async () => {
    await closeAll()
    const t = await open()
    await order(t.tab, { do: 'call', name: 'database.query', body: { nodeId: m.trips } })
    const { network } = await browse<{ network: string }>('devtools', { tab: t.tab, show: 'network' })
    // Collected from the start: the page itself and its program are there without a reload.
    expect(network).toMatch(/GET \S+\/ 200 Document/)
    const n = Number(network.match(/(\d+) POST \S+database\.query/)?.[1])
    const { request } = await browse<{ request: string }>('devtools', { tab: t.tab, show: 'request', request: n })
    expect(request).toContain(`{"nodeId":"${m.trips}"}`)
    expect(request).toContain('"ok":true')
    expect(request.toLowerCase()).not.toMatch(/content-type|cookie|authorization|user-agent|origin:/)
  })

  test('the keys Aina gives a page are in nothing the agent reads', async () => {
    await closeAll()
    const t = await open()
    const read: string[] = [await order(t.tab, { do: 'keys' })]
    expect(read[0]).toContain('my key is')
    type Tools = { console: string; network: string; request: string }
    const tools = (more: object) => browse<Tools>('devtools', { tab: t.tab, ...more })
    read.push((await tools({ show: 'console', level: 'debug' })).console)
    expect(read[1]).toContain('given')
    const { network } = await tools({ show: 'network' })
    expect(network).toContain('/_aina/p/***/x.js')
    read.push(network)
    for (const [, n] of network.matchAll(/^\D*(\d+) (?:GET|POST) /gm)) {
      read.push((await tools({ show: 'request', request: Number(n) })).request)
    }
    expect(read.length).toBeGreaterThan(5)
    expect(read.join('\n')).not.toMatch(/Kp-|a1B_a1B_|short-one/)
  })

  test('a preview writes nothing, and says so the same way it does to a person', async () => {
    await closeAll()
    const t = await open()
    const { name, body } = await m.insert('預覽寫的')
    const said = await order(t.tab, { do: 'call', name, body })
    const person = await m.asPerson(m.previewUrl, `/_aina/api/${name}`, body)
    expect(said).toContain('只能讀資料，不能寫入')
    expect(said).toContain(`${person.status} ${await person.text()}`)
    expect(await m.rows()).not.toContain('預覽寫的')
  })

  test('the live page writes as the agent through the app, and the button is held like any other', async () => {
    await closeAll()
    const t = await open('live')
    const at = await textOf(t.tab)
    const what = await m.insert('清水寺')
    await ask('browser.act', { tab: t.tab, action: 'type', ref: refOf(at, /命令/), text: JSON.stringify(what) })
    const press = { tab: t.tab, action: 'click', ref: refOf(at, /刪除全部/) }
    expect(await refusal('browser.act', { ...press, reason: '測試' })).toContain('要先由主人核准')
    await ask('browser.act', { tab: t.tab, action: 'press', key: 'Tab' })
    const asked = browse<{ approvalId: string }>('request_approval', {
      ...{ tab: t.tab, ref: press.ref, what: '新增一列', waitSeconds: 20 },
    })
    type State = { agents: { approvals: { id: string }[] }[] }
    let approvalId = ''
    await settled(async () => {
      const now = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
      approvalId = now.agents[0]?.approvals[0]?.id ?? ''
      return approvalId !== ''
    })
    await m.s.world.ok(annSession(), 'browser.decide', { projectId: project, approvalId, decision: 'approve' })
    await asked
    await ask('browser.act', { ...press, approvalId })
    await settled(async () => (await m.rows()).includes('清水寺'))
    const history = JSON.stringify(await m.s.world.ok(annSession(), 'history.list_changes', { projectId: project }))
    expect(history).toContain('在瀏覽器裡測試 APP「行程地圖」')
    expect(history).toContain('Rakazo')
  })

  test('the live page keeps a file of more than one piece, once the person agrees to the press', async () => {
    await closeAll()
    const t = await open('live')
    const at = await textOf(t.tab)
    const text = JSON.stringify({ do: 'upload', name: '大.txt', ms: 5e6 })
    await ask('browser.act', { tab: t.tab, action: 'type', ref: refOf(at, /命令/), text })
    const ref = refOf(at, /刪除全部/)
    const asked = browse('request_approval', { tab: t.tab, ref, what: '存一個檔案', waitSeconds: 20 })
    type State = { agents: { agentId: AgentId; approvals: { id: string }[] }[] }
    let approvalId = ''
    await settled(async () => {
      const now = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
      approvalId = now.agents.find((a) => a.agentId === m.agent.id)?.approvals[0]?.id ?? ''
      return approvalId !== ''
    })
    await m.s.world.ok(annSession(), 'browser.decide', { projectId: project, approvalId, decision: 'approve' })
    await asked
    await ask('browser.act', { tab: t.tab, action: 'click', ref, approvalId })
    await settled(async () => (await textOf(t.tab)).includes('uploaded 5000000 v1'))
    expect(await saved()).toEqual(['大.txt'])
    const { files } = await m.s.world.ok<{ files: { id: string }[] }>(annSession(), 'files.list', {
      projectId: project,
    })
    await m.s.world.ok(annSession(), 'files.delete', {
      ...{ projectId: project, basis: await m.basis(), fileIds: files.map((f) => f.id) },
    })
  })

  test('a node the page did not declare is refused as for a person, and never named', async () => {
    await closeAll()
    const t = await open()
    const body = { nodeId: m.secret }
    const said = await order(t.tab, { do: 'call', name: 'database.query', body })
    expect(said).toContain('404')
    expect(said).not.toContain('薪資')
    // Nothing that is not made for pages is there either.
    expect(await order(t.tab, { do: 'call', name: 'projects.get', body: {} })).toContain('404')
    expect(await order(t.tab, { do: 'reach', url: '~/_aina/nothing' })).toContain('reached 404')
  })

  test('its program reaches its own address and nothing else', async () => {
    await closeAll()
    const t = await open()
    for (const url of [
      `${m.s.site}/healthz`,
      `${m.liveUrl}_aina/me`,
      `${m.s.site}/api/actions/projects.get`,
      'https://example.com/',
      'http://127.0.0.1:22/',
    ]) {
      expect([url, await order(t.tab, { do: 'reach', url })]).toEqual([url, expect.stringContaining('blocked')])
    }
    const socket = `${m.s.site.replace('http', 'ws')}/api/browser/live`
    expect(await order(t.tab, { do: 'socket', url: socket })).toContain('blocked')
    expect(await order(t.tab, { do: 'reach', url: '~/_aina/me' })).toContain('reached 200')
  })

  test('its address stays closed in every other tab, and its tab is for nothing else', async () => {
    await closeAll()
    const t = await open()
    for (const url of [m.previewUrl, m.liveUrl, `${m.s.site}/`]) {
      expect(await refusal('browser.open', { url })).toContain('不能連到')
      // The person has the tab at once, and it says that the proxy turned the address away.
      type State = { tabs: { id: string; url: string; title: string; trouble: { kind: string } | null }[] }
      const { tab } = await m.s.world.ok<{ tab: string }>(annSession(), 'browser.visit', {
        projectId: project,
        tab: null,
        url,
      })
      let mine: State['tabs'][number] | undefined
      await settled(async () => {
        const now = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
        mine = now.tabs.find((x) => x.id === tab)
        return !!mine?.trouble
      })
      expect([url, mine?.trouble?.kind]).toEqual([url, 'refused_address'])
    }
    expect(await refusal('browser.open', { url: 'https://example.com/', tab: t.tab })).toContain(
      '只用來測試一個自己寫的 APP',
    )
    const live = { nodeId: m.trip, version: 'live' }
    expect(await refusal('browser.open', { app: live, tab: t.tab })).toContain('只用來測試一個自己寫的 APP')
    const other = m.s.world.agent(m.ann, 'Bo', { grants: [{ project, role: 'develop' }] })
    await m.s.world.ok(annSession(), 'agents.set_browser', { agentId: other.id, projectId: project, allowed: true })
    const bo = m.s.world.agentSession(other)
    expect(await refusal('browser.read', { tab: t.tab }, bo)).toContain('沒有分頁')
  })

  test('tabs share nothing: not what a page saved, and no cookie', async () => {
    await closeAll()
    const [one, two] = [await open(), await open()]
    await order(one.tab, { do: 'keep', text: '第一個分頁的' })
    const there = await order(two.tab, { do: 'kept' })
    expect(there).toContain('kept: ')
    expect(there).not.toContain('第一個分頁的')
  })

  test('back with the agent while somebody watches, the tab is read once its page is there', async () => {
    await closeAll()
    const t = await open('preview', '/list?tab=2')
    const watching = m.s.world.aina.browser.live(annSession(), project, {
      tell: () => undefined,
      show: () => watching?.command({ type: 'drawn' }),
      end: () => undefined,
    })
    watching?.command({ type: 'watch', tab: t.tab })
    await Bun.sleep(500)
    const urls: string[] = []
    // Around the moment when the page is made but does not show its address yet.
    for (const ms of [30, 40, 50, 60, 70, 80]) {
      await control('take')
      await control('give_back')
      await Bun.sleep(ms)
      urls.push((await browse<Opened>('read', { tab: t.tab })).url)
    }
    watching?.close()
    expect(urls).toEqual(urls.map(() => t.url))
  })

  test('what a person types while in control is gone when the agent is back, and nothing was written or saved', async () => {
    await closeAll()
    const t = await open('preview', '/list?tab=2')
    const live = await open('live')
    const typed = '私底下說的話'
    await control('take')
    const sink: { menus: number } = { menus: 0 }
    const watching = m.s.world.aina.browser.live(annSession(), project, {
      tell: () => void sink.menus++,
      show: () => watching?.command({ type: 'drawn' }),
      end: () => undefined,
    })
    const type = async (tab: string, text: string) => {
      watching?.command({ type: 'watch', tab })
      await Bun.sleep(700)
      const at = { x: 60, y: 20, button: 'left', clicks: 1, modifiers: 0 } as const
      for (const kind of ['down', 'up'] as const) {
        const input = { type: 'pointer', kind, ...at, buttons: kind === 'down' ? 1 : 0, dx: 0, dy: 0 } as const
        watching?.command({ type: 'input', input })
      }
      watching?.command({ type: 'input', input: { type: 'text', text } })
      await Bun.sleep(300)
    }
    const run = async (tab: string, code: string) => {
      watching?.command({ type: 'devtools', ask: 1, tab, want: { kind: 'run', code } })
      await Bun.sleep(500)
    }
    await type(t.tab, typed)
    await type(live.tab, typed)
    const save = `(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['${typed}'])); a.download = 'h.txt'; a.click() })()`
    await run(live.tab, save)
    const { body } = await m.insert(typed)
    const post = `(({ base, token }) => fetch(base + '_aina/api/database.write_rows', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: '${JSON.stringify(body)}' }))(JSON.parse(document.querySelector('meta[name="aina-app"]').content))`
    await run(live.tab, post)
    expect(await m.rows()).not.toContain(typed)
    await control('give_back')
    watching?.close()

    for (const { tab } of [t, live]) {
      const back = await browse<Opened>('read', { tab })
      expect(JSON.stringify(back)).not.toContain(typed)
      expect(back.url).not.toContain('#')
      const { console: said } = await browse<{ console: string }>('devtools', {
        ...{ tab, show: 'console', level: 'debug', since: 0 },
      })
      expect(said).not.toContain(typed)
    }
    expect(await order(t.tab, { do: 'kept' })).toContain('/list?tab=2')
    expect(await textOf(t.tab)).not.toContain(typed)
    expect(await saved()).toEqual([])
    expect(await m.rows()).not.toContain(typed)
  })

  test('what a page has waiting when the person gives the tab back is never written as the agent', async () => {
    await closeAll()
    const t = await open('live')
    const typed = '私底下寫的'
    const { body } = await m.insert('TYPED')
    const at = await textOf(t.tab)
    const order = JSON.stringify({ do: 'at_private', name: m.trips, body })
    await ask('browser.act', { tab: t.tab, action: 'type', ref: refOf(at, /命令/), text: order })
    await control('take')
    const watching = m.s.world.aina.browser.live(annSession(), project, {
      tell: () => undefined,
      show: () => watching?.command({ type: 'drawn' }),
      end: () => undefined,
    })
    watching?.command({ type: 'watch', tab: t.tab })
    await Bun.sleep(700)
    const code = `document.querySelector('button').click(); document.querySelector('input').value = ''; document.querySelector('input').focus()`
    watching?.command({ type: 'devtools', ask: 1, tab: t.tab, want: { kind: 'run', code } })
    await Bun.sleep(300)
    watching?.command({ type: 'input', input: { type: 'text', text: typed } })
    await Bun.sleep(100)
    await control('give_back')
    watching?.close()
    expect((await browse<Opened>('read', { tab: t.tab })).url).toBe(m.liveUrl)
    await settled(async () => (await textOf(t.tab)).includes('hello Rakazo'))
    await Bun.sleep(2_000)
    expect(await m.rows()).not.toContain(typed)
  })

  test('taken over while it opens, the tab works once it is given back', async () => {
    for (const ms of [30, 150, 350]) {
      await closeAll()
      const opening = refusal('browser.open', { app: { nodeId: m.trip, version: 'live' } })
      await Bun.sleep(ms)
      await control('take')
      expect(await opening).toContain('正在接手')
      const { tabs } = await m.s.world.ok<{ tabs: { id: string; app: { title: string } | null }[] }>(
        ...([annSession(), 'browser.state', { projectId: project }] as const),
      )
      await control('give_back')
      for (const { id, app } of tabs) {
        expect([ms, app?.title]).toEqual([ms, '行程地圖'])
        await settled(async () => (await textOf(id)).includes('hello Rakazo'))
      }
    }
  })

  test('a preview saves no file in the library, by a press or by itself while paused', async () => {
    await closeAll()
    const preview = await open()
    await order(preview.tab, { do: 'save', text: '預覽' })
    type State = { log: { kind: string; reason: string | null }[] }
    await settled(async () => {
      const { log } = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
      return log.some((e) => e.kind === 'download_failed' && e.reason?.startsWith('預覽的下載不會'))
    })
    await order(preview.tab, { do: 'autosave', ms: 800, text: '暫停' })
    await control('pause')
    await Bun.sleep(1_800)
    expect(await saved()).toEqual([])
    await control('resume')
  })

  test('a request with far too much in it is told so, and the others go on', async () => {
    await closeAll()
    const t = await open()
    for (const bytes of [6e6, 40e6]) {
      expect([bytes, await order(t.tab, { do: 'send', ms: bytes })]).toEqual([bytes, expect.stringContaining('413')])
    }
    expect(await order(t.tab, { do: 'reach', url: '~/_aina/me' })).toContain('reached 200')
  })

  test('paused, its page writes nothing on its own', async () => {
    await closeAll()
    const t = await open('live')
    const { name, body } = await m.insert('暫停時寫的')
    await control('take')
    await control('give_back')
    const at = await textOf(t.tab)
    const later = JSON.stringify({ do: 'later', ms: 1_500, name, body })
    await ask('browser.act', { tab: t.tab, action: 'type', ref: refOf(at, /命令/), text: later })
    // Pressed by the person, who may press what they like, and handed back before it goes off.
    const press = { tab: t.tab, ref: refOf(at, /刪除全部/), what: '等一下寫入', waitSeconds: 20 }
    const asked = browse('request_approval', press)
    type State = { agents: { agentId: AgentId; approvals: { id: string }[] }[] }
    let approvalId = ''
    await settled(async () => {
      const now = await m.s.world.ok<State>(annSession(), 'browser.state', { projectId: project })
      approvalId = now.agents.find((a) => a.agentId === m.agent.id)?.approvals[0]?.id ?? ''
      return approvalId !== ''
    })
    await m.s.world.ok(annSession(), 'browser.decide', { projectId: project, approvalId, decision: 'approve' })
    await asked
    await ask('browser.act', { tab: t.tab, action: 'click', ref: press.ref, approvalId })
    await control('pause')
    await Bun.sleep(2_500)
    expect(await m.rows()).not.toContain('暫停時寫的')
    await control('resume')
    const { console: said } = await browse<{ console: string }>('devtools', { tab: t.tab, show: 'console' })
    expect(said).toContain('later 409')
  })
})
