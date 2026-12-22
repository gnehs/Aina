import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { AppOverview } from '../apps/service'
import type { NodeId, ProjectId } from '../core/ids'
import {
  type Checkout,
  checkout,
  createNode,
  onward,
  overview,
  publish,
  type ServedWorld,
  serveWorld,
  visitor,
} from '../testing/apps'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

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
let origin: string
let previewOrigin: string

const write = async (files: Record<string, string>, message = '改') => {
  // A page made since has put its template in the repo.
  await repo.git('pull', '-q', '--rebase')
  repo.write(files)
  const r = await repo.push(message)
  if (r.code !== 0) throw new Error(r.out)
  app = await overview(s.world, ann.session, project, page)
}
const originOf = (url: string | null | undefined) => new URL(url ?? '').origin
const loginOf = (u: TestUser) => visitor(s, s.world.login(u.id))

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('小薇')
  project = await w.createProject(ann)
  w.grant(bo, project, 'use', ann)
  w.grant(vi, project, 'view', ann)
  agent = w.agent(ann, '小幫手', { grants: [{ project, role: 'develop' }] })
  trips = await createNode(w, ann.session, project, 'database', '行程')
  notes = await createNode(w, ann.session, project, 'database', '備註')
  secret = await createNode(w, ann.session, project, 'database', '薪資')
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  repo = await checkout(s, project, w.agentToken(agent))
  app = await overview(w, ann.session, project, page)
  const manifest = JSON.stringify({ read: [notes], write: [trips] })
  await write(
    { [`${app.folder}/aina.json`]: manifest, [`${app.folder}/src/main.tsx`]: "document.title = '一'" },
    '第一版',
  )
  previewOrigin = originOf(app.versions[0]?.previewUrl)
  await publish(w, ann, project, page, app.versions[0]?.buildId ?? null)
  app = await overview(w, ann.session, project, page)
  origin = originOf(app.live?.url)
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
  test('a person who is logged in at Aina arrives logged in, with a cookie Aina never sees the other way', async () => {
    const b = loginOf(bo)
    const r = await b.open(`${origin}/list?tab=2`)
    expect(r.status).toBe(200)
    expect(r.url).toBe(`${origin}/list?tab=2`)
    expect(r.body).toContain('<title>行程地圖</title>')
    expect(r.body).toMatch(/<script type="module" src="\/app-[A-Z0-9]+\.js">/)
    expect([...b.cookies(new URL(origin).host).keys()]).toEqual(['aina_app'])
    expect([...b.cookies(new URL(s.site).host).keys()]).toEqual(['aina_login'])
    const script = r.body.match(/src="(\/app-[A-Z0-9]+\.js)"/)?.[1]
    expect(await (await b.request(`${origin}${script}`)).text()).toContain('"一"')
  })

  test('every answer keeps the page in: nothing outside to load, to call, or to be framed by', async () => {
    const b = loginOf(bo)
    const { headers } = await b.open(origin)
    const csp = headers.get('content-security-policy') ?? ''
    for (const rule of ["default-src 'none'", "connect-src 'self'", "frame-ancestors 'none'", "worker-src 'none'"]) {
      expect(csp).toContain(rule)
    }
    expect(csp).not.toContain('unsafe')
    expect(csp).toContain('sandbox allow-scripts allow-same-origin')
    expect(headers.get('connection-allowlist')).toBe('(response-origin)')
    // The page on the way to Aina is the one without it, and has nothing of the app in it.
    const passage = await visitor(s, null).request(origin)
    expect(passage.headers.get('connection-allowlist')).toBeNull()
    expect(passage.headers.get('content-security-policy')).toBe(csp)
    expect(await passage.text()).not.toContain('<script')
    const outside = await s.fetch(`${origin}/_aina/me`)
    expect(outside.status).toBe(401)
    expect(outside.headers.get('content-security-policy')).toBe(csp)
  })

  test('someone who is not logged in is sent to log in, and their way back is kept', async () => {
    const r = await visitor(s, null).open(`${origin}/list`)
    const url = new URL(r.url)
    expect(url.origin + url.pathname).toBe(`${s.site}/open-app`)
    expect(url.searchParams.get('to')).toBe('/list')
  })

  test('no access, no such app, and an app that is not live all look the same', async () => {
    const w = s.world
    const stranger = w.user('路人')
    const draft = await createNode(w, ann.session, project, 'app', 'draft')
    await overview(w, ann.session, project, draft)
    const label = w.aina.aina.apps.hostOf(draft)?.label
    const missing = await loginOf(ann).open(`http://no-such-app.localhost:${s.port}/`)
    expect(missing.status).toBe(404)
    for (const [who, at] of [
      [stranger, origin],
      [ann, `http://${label}.localhost:${s.port}`],
      [bo, previewOrigin],
    ] as const) {
      const r = await loginOf(who).open(at)
      expect([r.status, r.body]).toEqual([404, missing.body])
    }
  })

  test('a code works once, for one minute, at one address and in one browser', async () => {
    const b = loginOf(bo)
    const start = await b.request(`${origin}/`)
    const back = (await b.request((await onward(start)) ?? '')).headers.get('location') ?? ''
    expect(back).toStartWith(`${origin}/_aina/enter?code=`)
    // Someone else's browser: a link with a code of theirs must not log this person in as them.
    expect((await visitor(s, null).request(back)).status).toBe(403)
    expect((await b.request(back)).status).toBe(303)
    const state = b.cookies(new URL(origin).host)
    expect((await b.request(back)).status).toBe(403)
    expect(state.has('aina_app_state')).toBe(false)

    const codeFor = async (who: ReturnType<typeof visitor>) => {
      const sent = await who.request(`${origin}/`)
      const to = (await who.request((await onward(sent)) ?? '')).headers.get('location') ?? ''
      return { to, cookie: `aina_app_state=${who.cookies(new URL(origin).host).get('aina_app_state')}` }
    }
    const replayed = await codeFor(loginOf(bo))
    const use = (to: string, cookie: string) => s.fetch(to, { headers: { cookie } })
    expect((await use(replayed.to, replayed.cookie)).status).toBe(303)
    expect((await use(replayed.to, replayed.cookie)).status).toBe(403)
    const elsewhere = await codeFor(loginOf(ann))
    expect((await use(elsewhere.to.replace(origin, previewOrigin), elsewhere.cookie)).status).toBe(403)
    const late = await codeFor(loginOf(bo))
    s.advance(61_000)
    expect((await use(late.to, late.cookie)).status).toBe(403)
    expect((await b.request(`${origin}/_aina/me`)).status).toBe(200)
  })

  test('the way back never leaves the app', async () => {
    for (const to of ['https://evil.example/', '//evil.example/', '/\\evil.example', '/_aina/open']) {
      const r = await loginOf(bo).open(
        `${s.site}/auth/app?app=${new URL(origin).hostname.split('.')[0]}&state=${'0'.repeat(64)}&to=${encodeURIComponent(to)}`,
      )
      expect(new URL(r.url).searchParams.get('to')).toBe('/')
    }
  })
})

describe('what an app may do', () => {
  test('it reads and writes what it declared, as its visitor, and the history says through what', async () => {
    const b = loginOf(bo)
    await b.open(origin)
    const added = await b.api(origin, 'database.write_rows', insert(trips, await basis()))
    expect(added.status).toBe(200)
    const read = await (await b.api(origin, 'database.query', rowsOf(trips))).json()
    expect(JSON.stringify(read)).toContain('清水寺')
    expect((await b.api(origin, 'database.query', rowsOf(notes))).status).toBe(200)
    const { changes } = await s.world.ok<{ changes: { actor: unknown; via: unknown }[] }>(
      ann.session,
      'history.list_changes',
      { projectId: project, limit: 1 },
    )
    expect(changes[0]).toMatchObject({ actor: { kind: 'human', name: '小博' }, via: { kind: 'app', appId: page } })
    const me = await (await b.request(`${origin}/_aina/me`)).json()
    expect(me).toEqual({ ok: true, value: { id: bo.id, name: '小博', preview: false, canWrite: true } })
  })

  test('a node it did not declare is not there, by any way of asking', async () => {
    const b = loginOf(ann)
    await b.open(origin)
    const at = await basis()
    const unknown = await b.api(origin, 'database.query', rowsOf(s.world.unknownNodeId()))
    const same = [unknown.status, await unknown.text()]
    expect(same[0]).toBe(404)
    for (const [action, input] of [
      ['database.query', rowsOf(secret)],
      ['database.write_rows', insert(secret, at)],
      ['apps.versions', { nodeIds: [secret] }],
      ['doc.read', { nodeId: secret }],
    ] as const) {
      const r = await b.api(origin, action, input)
      expect([r.status, await r.text()]).toEqual(same)
    }
    const all = [
      await b.api(origin, 'database.tables', {}),
      await b.api(origin, 'database.sql', { sql: 'SELECT name FROM sqlite_schema' }),
      await b.api(origin, 'database.sql', { sql: 'SELECT * FROM "薪資"' }),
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
    const clone = await checkout(
      s,
      p,
      w.agentToken(w.agent(ann, '寫的', { grants: [{ project: p, role: 'develop' }] })),
    )
    const { folder } = await overview(w, ann.session, p, reader)
    clone.write({ [`${folder}/aina.json`]: JSON.stringify({ write: [diary] }) })
    expect((await clone.push()).out).toContain('建置成功')
    const { versions } = await overview(w, ann.session, p, reader)
    await publish(w, ann, p, reader, versions[0]?.buildId ?? null)
    const at = originOf((await overview(w, ann.session, p, reader)).live?.url)
    const b = loginOf(ann)
    await b.open(at)
    expect((await b.api(at, 'database.query', rowsOf(diary))).status).toBe(200)
    w.hide(ann, p, diary)
    expect((await b.api(at, 'database.query', rowsOf(diary))).status).toBe(404)
    const { basis: now } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })
    expect((await b.api(at, 'database.write_rows', insert(diary, now))).status).toBe(404)
    expect(await (await b.api(at, 'database.tables', {})).text()).not.toContain('日記')
    // The person still has it in Aina itself.
    await w.ok(ann.session, 'database.query', { projectId: p, nodeId: diary })
  })

  test('it cannot write what it only declared to read', async () => {
    const b = loginOf(ann)
    await b.open(origin)
    const r = await b.api(origin, 'database.write_rows', insert(notes, await basis()))
    expect(r.status).toBe(409)
    expect(await r.text()).toContain('沒有宣告要寫入')
  })

  test('another project is out of reach even when the visitor owns it', async () => {
    const other = await s.world.createProject(ann, '別的專案')
    const there = await createNode(s.world, ann.session, other, 'database', '別的')
    const b = loginOf(ann)
    await b.open(origin)
    const r = await b.api(origin, 'database.query', { projectId: other, nodeId: there })
    expect(r.status).toBe(404)
  })

  test('everything that is not made for apps does not exist there', async () => {
    const b = loginOf(ann)
    await b.open(origin)
    const open = s.world.aina.registry.actions.filter((a) => a.app).map((a) => a.name)
    expect(open.sort()).toEqual([
      'apps.versions',
      'database.query',
      'database.sql',
      'database.tables',
      'database.write_rows',
      'database.write_tables',
      'doc.read',
      'files.get',
      'files.list',
      'sheet.read',
    ])
    for (const def of s.world.aina.registry.actions) {
      if (def.app === true) continue
      expect([def.name, (await b.api(origin, def.name, def.example)).status]).toEqual([def.name, 404])
    }
    for (const path of [
      '/api/actions/account.me',
      '/mcp',
      '/scim/v2/Users',
      `/git/${project}.git/info/refs`,
      '/healthz',
    ]) {
      const r = await b.request(`${origin}${path}`, { headers: { accept: 'application/json' } })
      expect(await r.text()).not.toContain('小安')
      expect(r.headers.get('content-security-policy')).toContain("default-src 'none'")
    }
  })

  test('the project files only when declared', async () => {
    const b = loginOf(ann)
    await b.open(origin)
    expect((await b.api(origin, 'files.list', {})).status).toBe(404)
    expect((await b.request(`${origin}/_aina/files/file_01JEXAMPLE0000000000000000/1`)).status).toBe(404)
  })

  test('a viewer reads and cannot write', async () => {
    const b = loginOf(vi)
    await b.open(origin)
    expect((await b.api(origin, 'database.query', rowsOf(trips))).status).toBe(200)
    expect((await b.api(origin, 'database.write_rows', insert(trips, await basis()))).status).toBe(403)
    expect(await (await b.request(`${origin}/_aina/me`)).json()).toMatchObject({ value: { canWrite: false } })
  })

  test('a write must come from its own page', async () => {
    const b = loginOf(ann)
    await b.open(origin)
    for (const from of [previewOrigin, s.site, 'https://evil.example', 'null']) {
      const r = await b.api(origin, 'database.query', rowsOf(trips), { origin: from })
      expect(r.status).toBe(403)
    }
  })

  test('its cookie opens neither Aina nor another app', async () => {
    const w = s.world
    const second = await createNode(w, ann.session, project, 'app', 'second')
    const built = await overview(w, ann.session, project, second)
    const id = built.latest?.buildId ?? (await overview(w, w.agentSession(agent), project, second)).latest?.buildId
    await publish(w, ann, project, second, id ?? null)
    const other = originOf((await overview(w, ann.session, project, second)).live?.url)
    const b = loginOf(ann)
    await b.open(origin)
    const cookie = `aina_app=${b.cookies(new URL(origin).host).get('aina_app')}`
    const json = { accept: 'application/json' }
    expect((await s.fetch(`${origin}/_aina/me`, { headers: { cookie, ...json } })).status).toBe(200)
    for (const at of [other, previewOrigin]) {
      expect((await s.fetch(`${at}/_aina/me`, { headers: { cookie, ...json } })).status).toBe(401)
    }
    const value = cookie.split('=')[1]
    const asAina = await s.fetch(`${s.site}/api/actions/account.me`, {
      method: 'POST',
      headers: { cookie: `aina_login=${value}; ${cookie}`, origin: s.site },
      body: '{}',
    })
    expect(asAina.status).toBe(401)
    // And Aina refuses writes that name an app as where they come from.
    const fromApp = await s.fetch(`${s.site}/api/actions/account.me`, {
      method: 'POST',
      headers: { cookie: `aina_login=${w.login(ann.id)}`, origin },
      body: '{}',
    })
    expect(fromApp.status).toBe(403)
  })
})

describe('access is asked again on every request', () => {
  test('taking someone out, logging out, and disabling the account all end it at once', async () => {
    const w = s.world
    const di = w.user('小迪')
    w.grant(di, project, 'use', ann)
    const secretOf = w.login(di.id)
    const b = visitor(s, secretOf)
    await b.open(origin)
    const status = async () => (await b.api(origin, 'database.query', rowsOf(trips))).status
    expect(await status()).toBe(200)
    w.aina.aina.setGrant({ user: di.id }, project, 'view', ann.id)
    expect((await b.api(origin, 'database.write_rows', insert(trips, await basis()))).status).toBe(403)
    await w.ok(ann.session, 'members.remove', { projectId: project, userId: di.id })
    expect(await status()).toBe(401)
    w.grant(di, project, 'use', ann)
    expect(await status()).toBe(200)
    await s.fetch(`${s.site}/api/actions/account.logout`, {
      method: 'POST',
      headers: { cookie: `aina_login=${secretOf}`, origin: s.site },
      body: '{}',
    })
    expect(await status()).toBe(401)
  })

  test('a page in the trash closes, and opens again when it is restored', async () => {
    const w = s.world
    const b = loginOf(bo)
    await b.open(origin)
    await w.ok(ann.session, 'tree.delete_node', { projectId: project, basis: await basis(), nodeId: page })
    expect(await (await b.request(`${origin}/`)).text()).not.toContain('<script')
    expect((await b.open(origin)).status).toBe(404)
    await w.ok(ann.session, 'tree.restore_node', { projectId: project, basis: await basis(), nodeId: page })
    expect((await b.open(origin)).status).toBe(200)
  })
})

describe('versions', () => {
  test('a new build changes nothing for people until a person publishes it; going back is one step', async () => {
    const w = s.world
    const first = app.live?.buildId ?? null
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '二'" }, '第二版')
    const second = app.versions[0]?.buildId ?? null
    const shown = async () => {
      const b = loginOf(vi)
      const { body } = await b.open(origin)
      const script = body.match(/src="(\/app-[A-Z0-9]+\.js)"/)?.[1]
      return (await (await b.request(`${origin}${script}`)).text()).includes('"二"') ? 2 : 1
    }
    expect(second).not.toBe(first)
    expect(await shown()).toBe(1)

    // An agent can ask, and nothing else.
    const asked = await w.ok<{ number: number }>(w.agentSession(agent), 'apps.request_publish', {
      projectId: project,
      nodeId: page,
      note: '標題改成二',
      reason: '做好了',
    })
    expect(asked.number).toBe(app.versions[0]?.number ?? 0)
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
    expect((await loginOf(vi).open(origin)).status).toBe(404)
    expect(await publish(w, ann, project, page, first)).toMatchObject({ ok: true })
  })

  test('undo cannot be used to change what is live', async () => {
    const w = s.world
    const { changes } = await w.ok<{ changes: { id: string; action: string }[] }>(ann.session, 'history.list_changes', {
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
    const w = s.world
    await write({ [`${app.folder}/src/main.tsx`]: "document.title = '三'" }, '第三版')
    const [newest, older] = app.versions
    const b = loginOf(ann)
    for (const v of [older, newest]) {
      const r = await b.open(v?.previewUrl ?? '')
      expect(r.status).toBe(200)
      expect(new URL(r.url).origin).toBe(previewOrigin)
    }
    const { body } = await b.open(previewOrigin)
    const script = body.match(/src="(\/app-[A-Z0-9]+\.js)"/)?.[1]
    expect(await (await b.request(`${previewOrigin}${script}`)).text()).toContain('"三"')
    expect((await b.api(previewOrigin, 'database.query', rowsOf(trips))).status).toBe(200)
    const wrote = await b.api(previewOrigin, 'database.write_rows', insert(trips, await basis()))
    expect(wrote.status).toBe(409)
    expect(await wrote.text()).toContain('只能讀資料')
    expect(await (await b.request(`${previewOrigin}/_aina/me`)).json()).toMatchObject({
      value: { preview: true, canWrite: false },
    })
    expect((await loginOf(bo).open(newest?.previewUrl ?? '')).status).toBe(404)
    void w
  })
})

test('a document, a sheet and a file it declared are read through its own address', async () => {
  const w = s.world
  const p = await w.createProject(ann, '素材')
  const doc = await createNode(w, ann.session, p, 'doc', '說明')
  const sheet = await createNode(w, ann.session, p, 'sheet', '預算')
  const showing = await createNode(w, ann.session, p, 'app', '展示')
  const clock = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: p })).basis
  await w.ok(ann.session, 'doc.insert_blocks', {
    projectId: p,
    basis: await clock(),
    nodeId: doc,
    afterBlockId: null,
    markdown: '第一天去清水寺',
  })
  await w.ok(ann.session, 'sheet.edit_range', {
    projectId: p,
    basis: await clock(),
    nodeId: sheet,
    tab: '工作表1',
    range: 'A1:B1',
    values: [['機票', 12000]],
  })
  const files = filesClient(w, ann, p, s.site)
  const page = await files.upload('note.html', '<script>top.stolen = 1</script>')
  const clone = await checkout(s, p, w.agentToken(w.agent(ann, '展示', { grants: [{ project: p, role: 'develop' }] })))
  const { folder } = await overview(w, ann.session, p, showing)
  await clone.git('pull', '-q', '--rebase')
  const declare = async (manifest: object) => {
    clone.write({ [`${folder}/aina.json`]: JSON.stringify(manifest) })
    const pushed = await clone.push('宣告')
    expect(pushed.code).toBe(0)
    const { versions } = await overview(w, ann.session, p, showing)
    await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
    return originOf((await overview(w, ann.session, p, showing)).live?.url)
  }

  const at = await declare({ read: [doc, sheet], files: true })
  const b = loginOf(ann)
  await b.open(at)
  const value = async (action: string, input: object) =>
    ((await (await b.api(at, action, input)).json()) as { value: Record<string, unknown> }).value
  expect((await value('doc.read', { nodeId: doc })).markdown).toContain('第一天去清水寺')
  expect((await value('sheet.read', { nodeId: sheet, tab: '工作表1', range: 'A1:B1' })).values).toEqual([
    ['機票', 12000],
  ])
  expect(await value('files.list', {})).toMatchObject({ total: 1, files: [{ id: page.id, name: 'note.html' }] })
  const url = `${at}/_aina/files/${page.id}/${page.version}`
  const file = await b.request(url)
  expect(file.status).toBe(200)
  expect(await file.text()).toContain('top.stolen')
  // Someone's upload must not become a page with the app's session.
  expect(file.headers.get('content-security-policy')).toContain('sandbox')
  expect(file.headers.get('content-security-policy')).not.toContain('allow-same-origin')

  await declare({ read: [doc] })
  expect((await b.request(url)).status).toBe(404)
  expect((await b.api(at, 'sheet.read', { nodeId: sheet })).status).toBe(404)
  expect((await b.api(at, 'doc.read', { nodeId: doc })).status).toBe(200)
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
    const clone = await checkout(
      s,
      p,
      w.agentToken(w.agent(ann, '寫的', { grants: [{ project: p, role: 'develop' }] })),
    )
    const { folder } = await overview(w, ann.session, p, showing)
    clone.write({ [`${folder}/aina.json`]: JSON.stringify({ write: [shop] }) })
    expect((await clone.push('宣告')).code).toBe(0)
    const { versions } = await overview(w, ann.session, p, showing)
    await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
    const at = originOf((await overview(w, ann.session, p, showing)).live?.url)
    const b = loginOf(ann)
    await b.open(at)
    const ask = async <T>(action: string, input: object, to = at) => {
      const r = await b.api(to, action, input)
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
    const preview = originOf(versions[0]?.previewUrl)
    await b.open(preview)
    expect((await ask('database.query', { nodeId: shop, table: '訂單' }, preview)).status).toBe(200)
    expect((await ask('database.write_tables', await both('x'), preview)).body.error).toMatchObject({
      code: 'not_allowed',
    })
    // Someone who may only look can do no more through a page that may write.
    const looking = loginOf(bo)
    await looking.open(at)
    expect((await looking.api(at, 'database.write_tables', await both('x'))).status).toBe(403)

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
    const develop = w.agent(ann, '寫的', { grants: [{ project: p, role: 'develop' }] })
    const clone = await checkout(s, p, w.agentToken(develop))
    const { folder } = await overview(w, ann.session, p, showing)
    const declare = async (manifest: object) => {
      clone.write({ [`${folder}/aina.json`]: JSON.stringify(manifest) })
      expect((await clone.push('宣告')).code).toBe(0)
      const { versions } = await overview(w, ann.session, p, showing)
      await publish(w, ann, p, showing, versions[0]?.buildId ?? null)
      return originOf((await overview(w, ann.session, p, showing)).live?.url)
    }
    const b = loginOf(ann)
    const ask = async (at: string, action: string, input: object) => {
      const r = await b.api(at, action, input)
      return { status: r.status, body: await r.text() }
    }
    const linked = async () => {
      const { rows } = await w.ok<{ rows: { cells: Record<string, unknown> }[] }>(ann.session, 'database.query', {
        projectId: p,
        nodeId: costs,
        rowIds: [cost],
      })
      return rows[0]?.cells.地點
    }

    const at = await declare({ write: [costs] })
    await b.open(at)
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
    expect((await ask(at, 'database.write_rows', await write({ 收據: null }))).body).toContain('讀不到檔案庫')
    // Saying what someone else changed is a way of reading too.
    const before = await clock()
    await act('database.write_rows', { nodeId: costs, rows: [{ rowId: cost, cells: { 名稱: '票' } }] })
    const late = { nodeId: costs, basis: before, rows: [{ rowId: cost, cells: { 名稱: '車票' } }] }
    const conflict = await ask(at, 'database.write_rows', late)
    expect(conflict.body).toContain('"code":"conflict"')
    for (const id of [places, spot, receipt.id]) expect(conflict.body).not.toContain(id)
    expect(conflict.body).toContain('票')
    expect((await b.api(at, 'database.save_rows', late)).status).toBe(404)
    // What it was not shown stays, whatever else it saves in the row.
    expect((await ask(at, 'database.write_rows', await write({ 地點: null }))).status).toBe(422)
    expect((await ask(at, 'database.write_rows', await write({ 名稱: '船票' }))).status).toBe(200)
    expect(await linked()).toEqual([`山洞 (${spot})`])

    const wider = await declare({ read: [places], write: [costs] })
    await b.open(wider)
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
  const b = loginOf(ann)
  const { body } = await b.open(newest?.previewUrl ?? '')
  const script = body.match(/src="(\/app-[A-Z0-9]+\.js)"/)?.[1] ?? ''
  const code = await (await b.request(`${previewOrigin}${script}`)).text()
  const column = code.split('\n')[0]?.indexOf('throw') ?? 0
  const send = (message: string) =>
    b.request(`${previewOrigin}/_aina/error`, {
      method: 'POST',
      headers: { origin: previewOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({
        message,
        stack: `Error: 壞了\n    at ${previewOrigin}${script}:1:${column + 1}`,
        path: '/',
      }),
    })
  await send('Error: 壞了')
  await send('Error: 壞了')
  const { runtimeErrors } = await overview(w, w.agentSession(agent), project, page)
  expect(runtimeErrors[0]).toMatchObject({ message: 'Error: 壞了', count: 2, number: newest?.number })
  expect(runtimeErrors[0]?.stack).toContain(`${app.folder}/src/main.tsx:3:`)
  expect(runtimeErrors[0]?.stack).not.toContain(import.meta.dir)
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
