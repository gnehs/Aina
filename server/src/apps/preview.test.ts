/**
 * The pictures of apps for the cards on a project's page (docs/decisions/52): who gets whose, and when one is
 * no longer anybody's. The app is really built and really answered; what stands in for the browser asks as
 * the page would, and its "picture" is what it was told.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, setSystemTime, test } from 'bun:test'
import type { AppPreview } from '../actions/app-previews'
import type { AppAnswer, AppRequest } from '../browser/app-requests'
import type { Link } from '../browser/link'
import { type BrowserEvent, BrowserFailure, type Requests } from '../browser/protocol'
import { checkout, createNode, metaOf, overview, publish, serveWorld } from '../testing/apps'
import { createInProcessRunner } from '../testing/backend-runner'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

setDefaultTimeout(120_000)
afterAll(cleanupTempDirs)

function shooter() {
  let tell: (e: BrowserEvent, body: Buffer) => void = () => undefined
  const waiting = new Map<number, (a: { head: AppAnswer | null; body: Buffer }) => void>()
  let asks = 0
  const self = {
    taken: 0,
    busy: false,
    /** Happens between the page's requests and the picture. */
    meanwhile: null as (() => unknown) | null,
    /** What the last page was told when it tried to write. */
    wrote: '',
    write: null as object | null,
    /** What the page asks the app's server, and what it was told. */
    server: [] as readonly { readonly method: string; readonly path: string }[],
    served: [] as string[],
    connect: (onEvent: typeof tell): Link => {
      tell = onEvent
      return link
    },
  }
  function ask(app: Requests['snapshot']['in']['app'], request: AppRequest, body = '') {
    const id = ++asks
    return new Promise<{ head: AppAnswer | null; body: Buffer }>((resolve) => {
      waiting.set(id, resolve)
      tell({ event: 'shot_request', value: { ask: id, app: app.ticket, request } }, Buffer.from(body))
    })
  }
  async function snapshot({ app }: Requests['snapshot']['in']) {
    if (self.busy) throw new BrowserFailure('busy')
    const base = new URL(app.base).pathname
    const page = await ask(app, { method: 'GET', path: base, headers: [['origin', 'null']] })
    const token = metaOf(page.body.toString())?.token
    const headers = [
      ['origin', 'null'],
      ['authorization', `Bearer ${token}`],
      ['content-type', 'application/json'],
    ] as const
    const me = await ask(app, { method: 'GET', path: `${base}_aina/me`, headers })
    if (self.write) {
      const write = { method: 'POST', path: `${base}_aina/api/database.write_rows`, headers }
      self.wrote = (await ask(app, write, JSON.stringify(self.write))).body.toString()
    }
    self.served = []
    for (const { method, path } of self.server) {
      self.served.push((await ask(app, { method, path: `${base}${path}`, headers })).body.toString())
    }
    await self.meanwhile?.()
    self.taken++
    return me.body
  }
  const link: Link = {
    rest: () => undefined,
    wake: () => undefined,
    async ask(name, input, body) {
      const i = input as Requests['snapshot']['in'] & Requests['shot_answer']['in']
      if (name === 'shot_answer') waiting.get(i.ask)?.({ head: i.head, body: Buffer.from(body ?? []) })
      if (name === 'snapshot') return { value: {}, body: await snapshot(i) } as never
      const hello = {
        version: '/chromium',
        problem: null,
        graphics: { asked: 'off', using: 'cpu', features: {}, device: '', note: 'none' },
        given: { values: {}, names: {} },
      }
      return { value: name === 'hello' ? hello : {}, body: Buffer.alloc(0) } as never
    },
    connected: true,
    stop: async () => undefined,
  }
  return self
}

describe('the picture of an app on a card', () => {
  const browser = shooter()
  const backend = createInProcessRunner()
  let m: Awaited<ReturnType<typeof made>>
  async function made() {
    const s = serveWorld({ browserLink: browser.connect, backendRunner: backend.runner })
    const w = s.world
    const ann = w.user('小安')
    const bob = w.user('阿寶')
    const project = await w.createProject(ann)
    w.grant(bob, project, 'develop', ann)
    const agent = w.agent(ann, 'Rakazo')
    const session = w.agentSession(agent)
    const trips = await createNode(w, ann.session, project, 'database', '行程')
    const app = await createNode(w, ann.session, project, 'app', '行程地圖')
    const repo = await checkout(s, project, w.agentToken(agent))
    const { folder } = await overview(w, session, project, app)
    const push = async (words: string) => {
      await repo.git('pull', '-q', '--rebase')
      repo.write({
        [`${folder}/aina.json`]: JSON.stringify({ read: [], write: [trips] }),
        [`${folder}/src/main.tsx`]: `document.body.append(${JSON.stringify(words)})`,
      })
      const pushed = await repo.push(words)
      if (pushed.code !== 0) throw new Error(pushed.out)
      const now = await overview(w, session, project, app)
      await publish(w, ann, project, app, now.versions[0]?.buildId ?? null)
    }
    return { s, w, ann, bob, project, app, trips, repo, agent: session, push }
  }
  beforeAll(async () => {
    m = await made()
  })
  afterAll(async () => {
    setSystemTime()
    await m.s.close()
  })

  const call = (who: TestUser, have?: string) =>
    m.w.invoke(who.session, 'apps.preview', {
      ...{ projectId: m.project, nodeId: m.app, dark: false },
      ...(have && { have }),
    })
  const card = async (who: TestUser) => {
    const r = await call(who)
    if (!r.ok) throw new Error(r.error.code)
    return r.value as Extract<AppPreview, { unchanged: false }>
  }
  const settled = async (who: TestUser) => {
    for (let i = 0; i < 500; i++) {
      const now = await card(who)
      if (!now.pending) return now
      await Bun.sleep(10)
    }
    throw new Error('never settled')
  }
  const toldAs = (picture: string | null) =>
    picture ? Buffer.from(picture.split(',')[1] ?? '', 'base64').toString() : null

  test('there is none of an app that is not live', async () => {
    const r = await call(m.ann)
    expect(r.ok ? 'ok' : r.error.code).toBe('not_found')
    expect(browser.taken).toBe(0)
  })

  test('each person’s is taken as them, writes nothing, and is theirs alone', async () => {
    await m.push('第一版')
    const basis = (await m.w.ok<{ basis: number }>(m.ann.session, 'projects.get', { projectId: m.project })).basis
    browser.write = { nodeId: m.trips, basis, rows: [{ cells: { 名稱: '偷寫' } }] }
    expect(await card(m.ann)).toMatchObject({ picture: null, pending: true })
    const mine = await settled(m.ann)
    expect(toldAs(mine.picture)).toContain('小安')
    expect(browser.wrote).toContain('not_allowed')
    browser.write = null

    // The member has none yet, not the owner's.
    expect(await card(m.bob)).toMatchObject({ picture: null, pending: true })
    const theirs = await settled(m.bob)
    expect(toldAs(theirs.picture)).toContain('阿寶')
    expect(toldAs(theirs.picture)).not.toContain('小安')
    const taken = browser.taken
    expect(await call(m.ann, mine.mark)).toMatchObject({ value: { unchanged: true } })
    expect(browser.taken).toBe(taken)

    const agent = await m.w.invoke(m.agent, 'apps.preview', { projectId: m.project, nodeId: m.app, dark: false })
    expect(agent.ok ? 'ok' : agent.error.code).toBe('not_found')
  })

  test('is taken again only some time after the project’s content changed', async () => {
    const taken = browser.taken
    await createNode(m.w, m.ann.session, m.project, 'database', '新的')
    expect(await card(m.ann)).toMatchObject({ pending: false })
    setSystemTime(new Date(Date.now() + 11 * 60_000))
    // The old one stands in while the new one is taken.
    const stale = await card(m.ann)
    expect([toldAs(stale.picture), stale.pending]).toEqual([expect.stringContaining('小安'), true])
    await settled(m.ann)
    expect(browser.taken).toBe(taken + 1)
    setSystemTime()
  })

  test('another version or role and the old one is gone at once', async () => {
    await m.push('第二版')
    expect(await card(m.ann)).toMatchObject({ picture: null, pending: true })
    await settled(m.ann)
    await settled(m.bob)
    m.w.grant(m.bob, m.project, 'use', m.ann)
    // Members may not open it unless it was made so: nothing, and no word of why.
    const r = await call(m.bob)
    expect(r.ok ? 'ok' : r.error.code).toBe('not_found')
  })

  test('what is taken back while one is being taken means no picture', async () => {
    m.w.grant(m.bob, m.project, 'develop', m.ann)
    await m.push('第三版')
    browser.meanwhile = () => m.w.grant(m.bob, m.project, 'use', m.ann)
    expect(await card(m.bob)).toMatchObject({ pending: true })
    for (let i = 0; i < 500 && browser.meanwhile; i++) {
      await Bun.sleep(10)
      if ((await call(m.bob)).ok === false) browser.meanwhile = null
    }
    await Bun.sleep(50)
    m.w.grant(m.bob, m.project, 'develop', m.ann)
    expect(await card(m.bob)).toMatchObject({ picture: null })
    await settled(m.bob)
  })

  test('removed from the project, there is nothing', async () => {
    await m.w.ok(m.ann.session, 'members.remove', { projectId: m.project, userId: m.bob.id })
    const r = await call(m.bob)
    expect(r.ok ? 'ok' : r.error.code).toBe('not_found')
  })

  test('a browser that is in use leaves the card as it was', async () => {
    browser.busy = true
    await m.push('第四版')
    await card(m.ann)
    expect(await settled(m.ann)).toMatchObject({ picture: null, pending: false })
    browser.busy = false
  })

  test('the server of an app is not run for it', async () => {
    const { w, ann, project } = m
    const app = await createNode(w, ann.session, project, 'app', '有後端')
    const { folder } = await overview(w, ann.session, project, app)
    await m.repo.git('pull', '-q', '--rebase')
    m.repo.write({
      [`${folder}/src/main.tsx`]: `document.body.append('有後端')`,
      [`${folder}/server/index.ts`]: `export default { fetch: () => new Response('執行了') }`,
    })
    const pushed = await m.repo.push('有後端')
    if (pushed.code !== 0) throw new Error(pushed.out)
    await publish(w, ann, project, app, (await overview(w, ann.session, project, app)).versions[0]?.buildId ?? null)
    browser.server = [
      { method: 'GET', path: 'api/' },
      { method: 'POST', path: 'api/' },
    ]
    const picture = () =>
      w.ok<AppPreview>(ann.session, 'apps.preview', { projectId: project, nodeId: app, dark: false })
    for (let i = 0; i < 500 && (await picture()).pending; i++) await Bun.sleep(10)
    expect(browser.served).toEqual([expect.stringContaining('unavailable'), expect.stringContaining('unavailable')])
    expect([backend.seen, backend.units()]).toEqual([[], []])
  })
})
