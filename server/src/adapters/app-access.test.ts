import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { VisitorRead } from '../actions/define'
import { createVisitorInvoke, visitors } from '../actions/invoke'
import type { AppOverview } from '../apps/service'
import { createAppPages, pageLimits } from '../auth/apps'
import { issueLink } from '../auth/logins'
import { agreedTo, visitorScope } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
import { z } from '../core/schema'
import { type AppVisitor, mintVisitor } from '../core/visitor'
import { visitorReads } from '../registry'
import { ainaJson } from '../testing/aina-json'
import {
  type Checkout,
  checkout,
  createNode,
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
import { everyChange, type TestAgent, type TestUser } from '../testing/world'
import { createGuestBudget } from './guest-budget'

setDefaultTimeout(30_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let vi: TestUser
let di: TestUser
let agent: TestAgent
let project: ProjectId
let trips: NodeId
let doc: NodeId
let sheet: NodeId
let salaries: NodeId
let page: NodeId
let repo: Checkout
let folder: string
let live: string

const loginOf = (u: TestUser) => visitor(s, s.world.login(u.id))
/** Someone with no account, in a browser of their own. They come at their leisure. */
const anyone = () => {
  s.advance(10_000)
  return visitor(s, null)
}
/** Asks for what a view link shows. */
const askShared = (world: ServedWorld, secret: string) =>
  world.fetch(`${world.site}/api/shared/open`, {
    method: 'POST',
    headers: { origin: world.site, 'content-type': 'application/json' },
    body: JSON.stringify({ secret }),
  })
const app = () => overview(s.world, ann.session, project, page)
const clock = async () =>
  (await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
const act = async <T = unknown>(action: string, input: object = {}) =>
  s.world.ok<T>(ann.session, action, { projectId: project, basis: await clock(), ...input })
/** The same for what has no basis. */
const run = async <T = unknown>(action: string, input: object = {}) =>
  s.world.ok<T>(ann.session, action, { projectId: project, ...input })
const open = (level: 'private' | 'members' | 'link') => openTo(s.world, ann, project, page, level)
const linkTo = async () => new URL((await open('link')).link ?? '').pathname
/** Pushes a version that declares this, and puts it live. */
async function release(manifest: object): Promise<AppOverview> {
  repo.write({ [`${folder}/aina.json`]: ainaJson(manifest) })
  const pushed = await repo.push('宣告')
  if (pushed.code !== 0) throw new Error(pushed.out)
  await publish(s.world, ann, project, page, (await app()).versions[0]?.buildId ?? null)
  return app()
}
const text = async (r: Promise<Response>) => {
  const res = await r
  return [res.status, await res.text()] as const
}

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('擁有者安安', { username: 'ann-secret-name' })
  bo = w.user('成員博博')
  vi = w.user('成員薇薇')
  di = w.user('開發者迪迪')
  project = await w.createProject(ann)
  // Which version is live is said by the tests.
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'use', ann)
  w.grant(vi, project, 'view', ann)
  w.grant(di, project, 'develop', ann)
  agent = w.agent(ann, '夥伴甲')
  trips = await createNode(w, ann.session, project, 'database', '行程')
  doc = await createNode(w, ann.session, project, 'doc', '說明')
  sheet = await createNode(w, ann.session, project, 'sheet', '預算')
  salaries = await createNode(w, ann.session, project, 'database', '薪資')
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  await act('database.write_rows', { nodeId: trips, rows: [{ cells: { 名稱: '清水寺' } }] })
  await act('doc.insert_blocks', { nodeId: doc, afterBlockId: null, markdown: '第一天' })
  await act('sheet.edit_range', { nodeId: sheet, tab: '工作表1', range: 'A1:B1', values: [[1, '=A1+1']] })
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await app()).folder
  await repo.git('pull', '-q', '--rebase')
  live = (await release({ read: [doc, sheet], write: [trips], files: true, sites: [] })).live?.url ?? ''
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

describe('who may open an app', () => {
  test('until its owner says otherwise, only they and the developers; to others nothing is there', async () => {
    const missing = await text(loginOf(bo).request('/app/no-such-app/', { headers: says.framing }))
    for (const who of [bo, vi]) {
      expect(await text(loginOf(who).request(live, { headers: says.framing }))).toEqual(missing)
      const seen = await overview(s.world, who.session, project, page)
      expect(seen).toMatchObject({ live: null, versions: [], latest: null, runtimeErrors: [] })
      expect(seen.access).toEqual({
        level: 'private',
        link: null,
        closesTo: null,
        exposes: [],
        visitorSites: [],
        newSites: [],
        asksForMore: false,
        onlyYou: false,
      })
    }
    for (const who of [ann, di]) expect((await loginOf(who).open(live)).status).toBe(200)
  })

  test('opened to members they get in, and closed again the next thing they ask for is refused', async () => {
    await open('members')
    const [a, b] = [await loginOf(bo).open(live), await loginOf(vi).open(live)]
    expect([(await a.ask('me')).status, (await b.ask('me')).status]).toEqual([200, 200])
    expect((await overview(s.world, vi.session, project, page)).live?.url).toBe(live)
    await open('private')
    expect([(await a.ask('me')).status, (await a.file(a.script())).status, await a.renew()]).toEqual([401, 404, 401])
    expect((await loginOf(bo).open(live)).status).toBe(404)
  })

  test('only the owner in person changes it', async () => {
    const w = s.world
    const { live: now } = await app()
    for (const [action, input] of [
      [
        'apps.set_access',
        { projectId: project, nodeId: page, level: 'link', buildId: now?.buildId ?? null, shown: [] },
      ],
      ['apps.renew_link', { projectId: project, nodeId: page }],
    ] as const) {
      for (const who of [bo, vi, di]) {
        expect(await w.invoke(who.session, action, input)).toMatchObject({ ok: false, error: { code: 'forbidden' } })
      }
      expect(await w.invoke(w.agentSession(agent), action, { ...input, reason: '開放' })).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      })
      const a = await loginOf(ann).open(live)
      expect((await a.api(action, input)).status).toBe(404)
    }
    expect((await app()).access.level).toBe('private')
  })
})

describe('someone who has the link', () => {
  test('opens it without an account, and reads what it declared', async () => {
    const { live: now, access } = await app()
    expect(access.exposes).toEqual([
      { kind: 'doc', id: doc, name: '說明', added: false },
      { kind: 'sheet', id: sheet, name: '預算', added: false },
      { kind: 'database', id: trips, name: '行程', added: false },
      { kind: 'own', id: 'own', name: '這個 APP 自己的檔案，包含之後加入的', added: false },
      { kind: 'file', id: 'all', name: '檔案庫的所有檔案，包含這個 APP 自己的資料夾和之後加入的', added: false },
    ])
    // The list the owner saw has to be of the version that is live, and have all of it.
    const shown = access.exposes.map((x) => x.id)
    for (const seen of [
      { buildId: null, shown },
      { buildId: now?.buildId ?? null, shown: shown.slice(1) },
    ]) {
      const other = { projectId: project, nodeId: page, level: 'link', ...seen }
      expect(await s.world.invoke(ann.session, 'apps.set_access', other)).toMatchObject({
        error: { code: 'not_allowed' },
      })
    }
    expect(now).not.toBeNull()

    const link = (await open('link')).link ?? ''
    expect(link).toMatch(new RegExp(`^${live}link/[\\w-]{32}/$`))
    const file = await filesClient(s.world, bo, project, s.site).upload('地圖.txt', '往左')
    const around = await anyone().request(link, { headers: says.opening })
    expect([around.status, around.headers.get('content-security-policy')?.match(/frame-src ([^;]+)/)?.[1]]).toEqual([
      200,
      link,
    ])
    const v = await anyone().open(link)
    expect(v.status).toBe(200)
    expect((await v.file(v.script())).status).toBe(200)
    expect(await (await v.ask('me')).json()).toEqual({
      ok: true,
      value: { id: null, name: null, preview: false, canWrite: false },
    })
    const answers = [
      ['database.query', { nodeId: trips }, '清水寺'],
      ['database.sql', { sql: 'SELECT * FROM "行程"' }, '清水寺'],
      ['database.tables', {}, '行程'],
      ['doc.read', { nodeId: doc }, '第一天'],
      ['sheet.read', { nodeId: sheet, tab: '工作表1', range: 'A1:B1' }, '2'],
      ['files.list', {}, '地圖.txt'],
      ['files.list_own', {}, '"files":[]'],
      ['apps.versions', { nodeIds: [trips] }, trips],
    ] as const
    expect(answers.map(([name]) => name as string).sort()).toEqual([...visitorReads.app.keys()].sort())
    for (const [action, input, word] of answers) {
      const [status, body] = await text(v.api(action, input))
      expect([action, status]).toEqual([action, 200])
      expect(body).toContain(word)
      // Nothing says who works here.
      for (const u of [ann, bo, vi, di]) expect(body).not.toContain(u.id)
      expect(body).not.toMatch(/安安|博博|薇薇|迪迪|夥伴甲|ann-secret-name|updatedBy|createdBy|usr_|agt_/)
    }
    // The same with the token in the body, and with somebody else's nothing.
    const [told, asked] = [v.tell('api/database.query', { nodeId: trips }), v.api('database.query', { nodeId: trips })]
    expect(await text(told)).toEqual([...(await text(asked))])
    expect(await text(v.tell('me'))).toEqual([...(await text(v.ask('me')))])
    expect((await v.tell('renew')).status).toBe(200)
    expect((await v.tell('api/database.query', { nodeId: trips }, { by: 'nobody' })).status).toBe(401)
    expect((await v.tell('api/database.query', { nodeId: trips, x: 'x'.repeat(65_536) })).status).toBe(413)
    expect(await text(s.fetch(v.fileUrl(file.id, file.version)))).toEqual([200, '往左'])
    // A login makes no difference: it is not looked at.
    const same = await loginOf(ann).open(link ?? '')
    expect(await (await same.ask('me')).json()).toMatchObject({ value: { id: null, canWrite: false } })
  })

  test('has nothing of anybody’s notifications, nor has the same page for someone logged in', async () => {
    const link = await linkTo()
    const mine = s.world.aina.registry.actions.filter((a) => a.name.startsWith('account.push_'))
    expect(mine).toHaveLength(7)
    for (const v of [await anyone().open(link), await loginOf(ann).open(live)]) {
      const unknown = await text(v.api('no.such_action', {}))
      for (const def of mine) expect([def.name, await text(v.api(def.name, def.example))]).toEqual([def.name, unknown])
    }
  })

  test('changes nothing, and no other action is there', async () => {
    const v = await anyone().open(await linkTo())
    const before = await clock()
    for (const def of s.world.aina.registry.actions) {
      if (visitorReads.app.has(def.name)) continue
      expect([def.name, (await v.api(def.name, def.example)).status]).toEqual([def.name, 404])
    }
    const write = { nodeId: trips, basis: before, rows: [{ cells: { 名稱: '壞的' } }] }
    expect((await v.api('database.write_rows', write)).status).toBe(404)
    expect((await v.api('files.list', { deleted: true })).status).toBe(422)
    expect((await v.api('database.query', { nodeId: salaries })).status).toBe(404)
    expect((await v.ask('error', { method: 'POST', body: '{"message":"假","stack":"","path":"/"}' })).status).toBe(200)
    expect(await clock()).toBe(before)
    expect((await app()).runtimeErrors).toEqual([])
    // Nor does what the page was given open Aina.
    const headers = { authorization: `Bearer ${v.meta?.token}` }
    expect((await s.fetch(`${s.site}/api/actions/account.me`, { method: 'POST', body: '{}', headers })).status).toBe(
      401,
    )
    expect((await s.fetch(`${live}_aina/me`, { headers: { ...says.asking, ...headers } })).status).toBe(401)
  })

  test('with a wrong, an old or a closed one there is nothing, as for an app that never was', async () => {
    const old = await linkTo()
    const v = await anyone().open(old)
    const none = old.replace(/^\/app\/[^/]+/, '/app/no-such-app')
    const look = (at: string) => text(anyone().request(at, { headers: says.opening }))
    const missing = await look(none)
    expect(missing[0]).toBe(404)
    expect(await look(old.replace(/.\/$/, (x) => (x === 'A/' ? 'B/' : 'A/')))).toEqual(missing)
    await run('apps.renew_link', { nodeId: page })
    expect((await v.ask('me')).status).toBe(401)
    expect(await look(old)).toEqual(missing)
    const next = new URL((await app()).access.link ?? '').pathname
    expect(next).not.toBe(old)
    const w = await anyone().open(next)
    expect(w.status).toBe(200)
    await open('members')
    expect([(await w.ask('me')).status, (await w.file(w.script())).status, await w.renew()]).toEqual([401, 404, 401])
    expect(await look(next)).toEqual(missing)
    expect(await linkTo()).not.toBe(next)
  })

  test('is not someone with a view link: neither link opens anything where the other does', async () => {
    const path = await linkTo()
    const secret = path.split('/').at(-2) ?? ''
    const { links } = await run<{ links: { id: string; url: string }[] }>('links.open', { nodeId: doc, library: false })
    const [view] = links
    const viewSecret = new URL(view?.url ?? '').hash.slice(1)
    const answer = async (r: Response) => [r.status, await r.text()]
    const nothing = await answer(await askShared(s, 'A'.repeat(43)))
    expect(nothing[0]).toBe(404)
    expect(await answer(await askShared(s, secret))).toEqual(nothing)
    expect((await askShared(s, viewSecret)).status).toBe(200)
    const headers = { origin: s.site, 'content-type': 'application/json', cookie: `aina_link=${secret}` }
    const body = JSON.stringify({ projectId: project })
    const at = `${s.site}/api/shared/${view?.id}/actions/shared.get`
    expect(await answer(await s.fetch(at, { method: 'POST', headers, body }))).toEqual(nothing)
    // In a frame, where the app itself is given to whoever has its link.
    const look = (secretThere: string) =>
      text(anyone().request(path.replace(secret, secretThere), { headers: says.framing }))
    expect((await look(secret))[0]).toBe(200)
    const there = await look(viewSecret)
    expect(there).toEqual(await look('A'.repeat(43)))
    expect(there[0]).toBe(401)
    await run('links.close', { linkId: view?.id })
  })

  test('a version that declares more shows them no more until the owner has seen it', async () => {
    const link = await linkTo()
    const more = await release({ read: [doc, sheet, salaries], write: [trips], files: true, sites: [] })
    expect(more.access).toMatchObject({ level: 'link', asksForMore: true })
    expect(more.access.exposes.filter((x) => x.added).map((x) => x.name)).toEqual(['薪資'])
    const v = await anyone().open(link)
    expect((await v.api('database.query', { nodeId: trips })).status).toBe(200)
    expect((await v.api('database.query', { nodeId: salaries })).status).toBe(404)
    expect((await text(v.api('database.tables', {})))[1]).not.toContain('薪資')
    expect(await linkTo()).toBe(link)
    expect((await app()).access.asksForMore).toBe(false)
    expect((await v.api('database.query', { nodeId: salaries })).status).toBe(200)
    // Kept from AI partners is kept from them.
    s.world.hide(ann, project, salaries)
    expect((await v.api('database.query', { nodeId: salaries })).status).toBe(404)
    await release({ read: [doc, sheet], write: [trips], files: true, sites: [] })
    expect((await app()).access.asksForMore).toBe(false)
  })

  test('gets nothing that was in the trash when the owner agreed, however it comes back', async () => {
    const shut = async (after: string) => {
      const v = await anyone().open(link)
      expect([after, (await v.api('database.query', { nodeId: pay })).status]).toEqual([after, 404])
      expect([after, (await text(v.api('database.tables', {})))[1].includes('獎金')]).toEqual([after, false])
      const { access } = await app()
      expect([after, access.asksForMore]).toEqual([after, true])
      expect(access.exposes.filter((x) => x.added).map((x) => x.id)).toEqual([pay])
    }
    const pay = await createNode(s.world, ann.session, project, 'database', '獎金')
    await release({ read: [doc, sheet, pay], write: [trips], files: true, sites: [] })
    await open('private')
    const { id: pointId } = await run<{ id: string }>('timemachine.create_restore_point')
    await act('tree.delete_node', { nodeId: pay })
    const { changes } = await s.world.ok<{ changes: { id: string }[] }>(ann.session, 'history.read_changes', {
      projectId: project,
      limit: 1,
    })
    const link = await linkTo()
    expect((await app()).access).toMatchObject({ asksForMore: false })
    expect((await app()).access.exposes.map((x) => x.id)).not.toContain(pay)

    await run('history.undo', { changeId: changes[0]?.id })
    await shut('undo')
    await act('tree.delete_node', { nodeId: pay })
    await act('tree.restore_node', { nodeId: pay })
    await shut('restore')
    await act('tree.delete_node', { nodeId: pay })
    await run('timemachine.rewind', { pointId })
    await shut('rewind')
    await release({ read: [doc, sheet], write: [trips], files: true, sites: [] })
  })

  test('gets a file as it is now, and no version from before', async () => {
    const files = filesClient(s.world, ann, project, s.site)
    const old = await files.upload('價目表.txt', '底價 100')
    const v = await anyone().open(await linkTo())
    expect(await text(s.fetch(v.fileUrl(old.id, old.version)))).toEqual([200, '底價 100'])
    const now = await files.upload('價目表.txt', '定價 150')
    expect([now.id, now.version]).toEqual([old.id, old.version + 1])
    expect(await text(s.fetch(v.fileUrl(old.id, now.version)))).toEqual([200, '定價 150'])
    const missing = await text(s.fetch(v.fileUrl(old.id, 99)))
    expect(missing[0]).toBe(404)
    expect(await text(s.fetch(v.fileUrl(old.id, old.version)))).toEqual(missing)
    // Members look back as they always could.
    const member = await loginOf(ann).open(live)
    expect((await s.fetch(member.fileUrl(old.id, old.version))).status).toBe(200)
  })

  test('gets no file at all through an app that did not declare the library', async () => {
    const link = await linkTo()
    const file = await filesClient(s.world, ann, project, s.site).upload('祕密.txt', '不給看')
    const before = await anyone().open(link)
    expect((await s.fetch(before.fileUrl(file.id, file.version))).status).toBe(200)
    await release({ read: [doc, sheet], write: [trips], files: false, sites: [] })
    const v = await anyone().open(link)
    expect((await v.api('files.list', {})).status).toBe(404)
    for (const page of [before, v]) expect((await s.fetch(page.fileUrl(file.id, file.version))).status).toBe(404)
    await release({ read: [doc, sheet], write: [trips], files: true, sites: [] })
  })

  test('opens it with everybody else at the same address, and all of them keep looking at it', async () => {
    const link = await linkTo()
    s.advance(10 * 60_000)
    const office = Array.from({ length: 20 }, () => visitor(s, null))
    const pages: Awaited<ReturnType<(typeof office)[number]['open']>>[] = []
    for (const one of office) {
      expect((await one.request(link, { headers: says.opening })).status).toBe(200)
      pages.push(await one.open(link))
    }
    expect(pages.map((p) => p.status)).toEqual(pages.map(() => 200))
    // A page that keeps itself up to date asks every few seconds: here a few minutes of it.
    for (let i = 0; i < 50; i++) {
      const asked = await Promise.all(pages.map((p) => p.api('apps.versions', { nodeIds: [trips] })))
      expect(new Set(asked.map((r) => r.status))).toEqual(new Set([200]))
    }
  })

  test('is one of so many at once', async () => {
    const link = await linkTo()
    const statuses: number[] = []
    for (let i = 0; i < 70; i++) statuses.push((await visitor(s, null).open(link)).status)
    expect(new Set(statuses)).toEqual(new Set([200, 429]))
    // One address never has every place there is.
    expect(statuses.filter((x) => x === 200).length).toBeLessThan(pageLimits.visitors)
    expect((await loginOf(ann).open(live)).status).toBe(200)
    s.advance(10 * 60_000)

    let time = Date.now()
    const build = (await app()).live?.buildId ?? fail('nothing live')
    const pages = createAppPages(s.world.aina.aina, () => new Date(time))
    const place = { label: 'x', at: { kind: 'link', link: 'y'.repeat(32) } } as const
    for (let i = 0; i < pageLimits.visitors; i++)
      expect(pages.openLink(place, { build: { id: build }, sites: [] })).not.toBeNull()
    expect(pages.openLink(place, { build: { id: build }, sites: [] })).toBeNull()
    expect(pages.openLink({ ...place, label: 'z' }, { build: { id: build }, sites: [] })).not.toBeNull()
    time += pageLimits.presentMs
    expect(pages.openLink(place, { build: { id: build }, sites: [] })).not.toBeNull()
  })
})

describe('what was closed stays closed', () => {
  test('closing the link leaves it open to whom it was before', async () => {
    const as = { bo: async () => (await loginOf(bo).open(live)).status }
    for (const before of ['private', 'members'] as const) {
      await open(before)
      await linkTo()
      const { closesTo } = await open('link')
      expect(closesTo).toBe(before)
      expect(await as.bo()).toBe(200)
      await open(closesTo ?? fail('it is open'))
      expect(await as.bo()).toBe(before === 'members' ? 200 : 404)
    }
    // The owner alone is told.
    await linkTo()
    expect((await overview(s.world, di.session, project, page)).access.closesTo).toBeNull()
  })

  test('through a deletion that is taken back, an undo, and a rewind to when it was open', async () => {
    const w = s.world
    const closed = async (link: string) => {
      expect((await anyone().open(link)).status).toBe(404)
      expect((await app()).access.level).toBe('private')
    }
    const byAgent = (action: string, input: object) =>
      w.ok<{ changeId?: string }>(w.agentSession(agent), action, { projectId: project, reason: '測試', ...input })

    let link = await linkTo()
    await byAgent('tree.delete_node', { basis: await clock(), nodeId: page })
    expect((await anyone().open(link)).status).toBe(404)
    const said = await w.ok<{ changes: { action: string; detail: unknown; actor: { name: string } }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project, limit: 5 },
    )
    expect(said.changes.find((c) => (c.detail as { how?: string } | null)?.how === 'deleted')).toMatchObject({
      action: 'tree.delete_node',
      actor: { name: '夥伴甲' },
      detail: { change: 'app_access', title: '行程地圖', from: 'link', to: 'private' },
    })
    await byAgent('tree.restore_node', { basis: await clock(), nodeId: page })
    await closed(link)

    link = await linkTo()
    await byAgent('tree.delete_node', { basis: await clock(), nodeId: page })
    const { changes } = await w.ok<{ changes: { id: string; kind: string; action: string }[] }>(
      ann.session,
      'history.read_changes',
      { projectId: project, limit: 20 },
    )
    const deletion = changes.find((c) => c.kind === 'content' && c.action === 'tree.delete_node')
    await byAgent('history.undo', { changeId: deletion?.id })
    await closed(link)

    link = await linkTo()
    const { id: pointId } = await run<{ id: string }>('timemachine.create_restore_point')
    await open('private')
    await run('timemachine.rewind', { pointId })
    await closed(link)
  })

  test('the link rests while the project is archived', async () => {
    const link = await linkTo()
    const v = await anyone().open(link)
    await run('projects.retire')
    expect((await v.ask('me')).status).toBe(401)
    expect((await anyone().open(link)).status).toBe(404)
    await run('projects.activate')
    expect((await anyone().open(link)).status).toBe(200)
  })

  test('the link goes with the owner who gave it out', async () => {
    const link = await linkTo()
    const v = await anyone().open(link)
    s.world.aina.aina.disableUser(ann.id)
    expect((await v.ask('me')).status).toBe(401)
    expect((await anyone().open(link)).status).toBe(404)
    s.world.aina.aina.enableUser(ann.id)
    expect((await anyone().open(link)).status).toBe(200)

    await open('members')
    const again = await linkTo()
    await s.world.ok(ann.session, 'members.transfer', { projectId: project, userId: di.id })
    expect((await anyone().open(again)).status).toBe(404)
    expect((await anyone().open(link)).status).toBe(404)
    expect((await loginOf(bo).open(live)).status).toBe(200)
    await s.world.ok(di.session, 'members.transfer', { projectId: project, userId: ann.id })
    expect((await anyone().open(link)).status).toBe(404)
    expect((await app()).access).toMatchObject({ level: 'members', link: null })
  })
})

test('what visitors may reach is named one by one, and each thing only when the owner was shown it', () => {
  const agreed = agreedTo([
    { kind: 'doc', id: doc, name: '說明' },
    { kind: 'file', id: 'all', name: '檔案庫' },
  ])
  const scope = visitorScope(project, page, { read: [doc, sheet], write: [trips], files: true, sites: [] }, agreed)
  // Whoever gives an app more to reach finds out here whether visitors get it. They do not by themselves.
  expect(scope).toStrictEqual({
    project,
    page: null,
    nodes: new Map([[doc, 'read']]),
    files: true,
    preview: true,
    visitor: true,
  })
  const files = agreedTo([{ kind: 'own', id: 'own', name: '它的檔案' }])
  expect(visitorScope(project, page, { read: [doc], write: [], files: true, sites: [] }, files)).toStrictEqual({
    project,
    page: { id: page, title: null },
    nodes: new Map(),
    files: false,
    preview: true,
    visitor: true,
  })
})

describe('what visitors ask for is counted by the time it takes', () => {
  test('over it they wait, whatever they ask, and people with an account do not', async () => {
    const rule = { size: 100, perSecond: 1 }
    let now = 0
    let cost = 0
    const budget = createGuestBudget({ address: rule, everyone: rule }, () => {
      now += cost
      return now
    })
    const t = serveWorld({ guestBudget: budget })
    try {
      const w = t.world
      const owner = w.user('主人')
      const p = await w.createProject(owner)
      const table = await createNode(w, owner.session, p, 'database', '資料')
      const node = await createNode(w, owner.session, p, 'app', '展示')
      const clone = await checkout(t, p, w.agentToken(w.agent(owner, '夥伴')))
      const { folder: dir } = await overview(w, owner.session, p, node)
      await clone.git('pull', '-q', '--rebase')
      clone.write({ [`${dir}/aina.json`]: ainaJson({ read: [table] }) })
      expect((await clone.push()).code).toBe(0)
      const { versions } = await overview(w, owner.session, p, node)
      await publish(w, owner, p, node, versions[0]?.buildId ?? null)
      const { link } = await openTo(w, owner, p, node, 'link')
      const v = await visitor(t, null).open(new URL(link ?? '').pathname)
      expect((await v.api('database.query', { nodeId: table })).status).toBe(200)

      cost = 500
      expect((await v.api('database.query', { nodeId: table })).status).toBe(200)
      cost = 0
      const slow = await v.api('database.query', { nodeId: table })
      expect([slow.status, Number(slow.headers.get('retry-after')) > 100]).toEqual([429, true])
      for (const r of [
        v.ask('me'),
        v.tell('me'),
        v.file(v.script()),
        visitor(t, null).open(new URL(link ?? '').pathname),
      ]) {
        expect((await r).status).toBe(429)
      }
      const url = (await overview(w, owner.session, p, node)).live?.url ?? ''
      const mine = await visitor(t, w.login(owner.id)).open(url)
      expect((await mine.api('database.query', { nodeId: table })).status).toBe(200)
      now += 1_000_000
      expect((await v.api('database.query', { nodeId: table })).status).toBe(200)

      // Whoever came with a view link draws on the same.
      const { links } = await w.ok<{ links: { url: string }[] }>(owner.session, 'links.open', {
        ...{ projectId: p, nodeId: table, library: false },
      })
      const look = async () => (await askShared(t, new URL(links[0]?.url ?? '').hash.slice(1))).status
      expect(await look()).toBe(200)
      cost = 500
      await look()
      cost = 0
      expect([await look(), (await v.api('database.query', { nodeId: table })).status]).toEqual([429, 429])
    } finally {
      await t.close()
    }
  })

  test('all of them take turns as one, so they never hold every place where heavy work is done', async () => {
    const payers: string[] = []
    const read: VisitorRead = {
      input: z.object({ projectId: z.string() }),
      example: {},
      run: async (_view, _input, { payer }) => payers.push(payer),
    }
    const invoke = createVisitorInvoke({
      gate: s.world.aina.gate,
      reads: { app: new Map([['it', read]]), link: new Map() },
    })
    const another = await createNode(s.world, ann.session, project, 'app', '另一個')
    for (const nodeId of [page, another]) {
      const { link } = await openTo(s.world, ann, project, nodeId, 'link')
      const scope = visitorScope(project, nodeId, { read: [], write: [], files: false, sites: [] }, agreedTo([]))
      const who = mintVisitor<AppVisitor>({ kind: 'app', project, nodeId, link: link?.split('/').at(-2) ?? '', scope })
      expect(await invoke('it', who, { projectId: project })).toMatchObject({ ok: true })
    }
    expect(payers).toEqual([visitors, visitors])
  })
})

test('the history says who opened it to whom, to people only, and never the link', async () => {
  const secret = (await linkTo()).split('/').at(-2) ?? ''
  type Seen = { changes: { action: string; detail: { change: string } | null; actor: { name: string } }[] }
  const list = { projectId: project, limit: 100 }
  const mine = await s.world.ok<Seen>(ann.session, 'history.read_changes', list)
  const opened = mine.changes.filter((c) => c.detail?.change === 'app_access')
  expect(opened[0]).toMatchObject({ actor: { name: '擁有者安安' }, detail: { to: 'link', title: '行程地圖' } })
  expect(opened.some((c) => c.action === 'apps.renew_link')).toBe(true)
  expect(JSON.stringify(mine)).not.toContain(secret)
  const theirs = await everyChange(s.world, s.world.agentSession(agent), project)
  expect(JSON.stringify(theirs)).not.toContain('app_access')
  // The people who may look at the project are told how open it is, and only the owner has the link.
  for (const session of [bo.session, di.session, s.world.agentSession(agent)]) {
    expect(await overview(s.world, session, project, page)).toMatchObject({ access: { level: 'link', link: null } })
  }
})

test('Aina moved on the settings page takes its apps along: every address they are given, and what holds them in', async () => {
  const { settings } = s.world.aina
  const by = { userId: ann.id, name: '擁有者安安' }
  const move = (to: string | null) => settings.save(new Map([['origins', to]]), by, new Date().toISOString())
  await open('link')
  const before = await app()
  const to = 'https://moved.example'
  try {
    move(`${to},${s.site}`)
    const after = await app()
    const moved = (url: string | null | undefined) => url?.replace(s.site, to)
    expect(after.live?.url).toBe(moved(before.live?.url) ?? '')
    expect(after.access.link).toBe(moved(before.access.link) ?? '')
    expect(after.versions.map((v) => v.previewUrl)).toEqual(before.versions.map((v) => moved(v.previewUrl) ?? ''))

    s.advance(10_000)
    const opened = await s.fetch(after.access.link ?? '', { headers: says.framing })
    expect(opened.status).toBe(200)
    expect(opened.headers.get('content-security-policy')).toContain(`${to}/app/`)
    expect(opened.headers.get('content-security-policy')).not.toContain(s.site)
    const frames = (await s.fetch(`${to}/healthz`)).headers.get('content-security-policy')
    expect(frames).toContain(`frame-src ${to}/app/ `)

    move(s.site)
    expect((await s.fetch(after.access.link ?? '', { headers: says.framing })).status).toBe(403)
  } finally {
    move(null)
  }
})

test('someone with a link is told no name of Aina’s but the one they use, and an agent is told none', async () => {
  const { settings } = s.world.aina
  const names = (to: string | null) =>
    settings.save(new Map([['origins', to]]), { userId: ann.id, name: '擁有者安安' }, new Date().toISOString())
  const others = ['192.0.2.77', 'nas-internal.lan']
  const path = await linkTo()
  try {
    names([s.site, ...others.map((name) => `http://${name}:8096`)].join(','))
    // The page around the app, the app, what it asks for, and every way to be told no.
    const guest = anyone()
    const own = await guest.open(path)
    const gone = path.replace(/link\/[^/]+/, `link/${'x'.repeat(32)}`)
    const answers = {
      around: await guest.request(path, { headers: says.opening }),
      app: await guest.request(path, { headers: says.framing }),
      silent: await guest.request(path),
      script: await own.file(own.script()),
      me: await own.ask('me'),
      refused: await own.ask('apps.get'),
      gone: await guest.request(gone, { headers: says.opening }),
      goneInFrame: await guest.request(gone, { headers: says.framing }),
      live: await guest.request(live, { headers: says.opening }),
      liveInFrame: await guest.request(live, { headers: says.framing }),
      moved: await guest.request(live, { headers: says.moving }),
    }
    expect([answers.around.status, answers.app.status, answers.script.status, answers.gone.status]).toEqual([
      ...[200, 200, 200],
      404,
    ])
    for (const [what, res] of Object.entries(answers)) {
      const said = `${JSON.stringify([...res.headers])}${await res.text()}`
      for (const name of others) expect([what, name, said.includes(name)]).toEqual([what, name, false])
    }

    // Who is logged in is kept from every one of them, inside Aina and in the page around the app.
    const all = ['localhost', ...others]
    const { ownHosts } = await app()
    expect(ownHosts).toEqual(all)
    const around = await (await loginOf(ann).request(live, { headers: says.opening })).text()
    expect(around).toContain(`data-own="${all.join(' ')}"`)

    const told = await s.world.mcp(s.world.agentSession(agent))
    const { isError, text } = await told.call('get_app', { projectId: project, nodeId: page })
    expect([isError, text.includes(page)]).toEqual([false, true])
    for (const word of ['ownHosts', ...others]) expect([word, text.includes(word)]).toEqual([word, false])
  } finally {
    names(null)
  }
})

test('someone who logs in at the second address opens apps and files there', async () => {
  const w = s.world
  const { settings } = w.aina
  const names = (to: string | null) =>
    settings.save(new Map([['origins', to]]), { userId: ann.id, name: '擁有者安安' }, new Date().toISOString())
  const file = await filesClient(w, ann, project, s.site).upload('地圖二.txt', '往右')
  const second = 'http://nas.lan:8096'
  try {
    names(`https://aina.example,${second}`)
    const link = `${second}/auth/login/${issueLink(w.aina.aina, { purpose: 'login', userId: ann.id })}`
    const login = await s.fetch(link, { method: 'POST', headers: { origin: second } })
    const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
    const frames = (await s.fetch(second, { headers: { cookie } })).headers.get('content-security-policy') ?? ''
    const at = `${second}${new URL((await app()).live?.url ?? '').pathname}`
    const [inFrame, preview] = [at, `${second}/api/files/content/${project}/${file.id}/${file.version}`]
    for (const url of [inFrame, preview]) {
      const allowed = frames.match(/frame-src ([^;]+)/)?.[1]?.split(' ') ?? []
      expect([url, allowed.some((from) => url.startsWith(from))]).toEqual([url, true])
      expect([url, (await s.fetch(url, { headers: { ...says.framing, cookie } })).status]).toEqual([url, 200])
    }
  } finally {
    names(null)
  }
})

function fail(why: string): never {
  throw new Error(why)
}
