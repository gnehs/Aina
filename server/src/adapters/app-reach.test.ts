/** Which outside sites an app's page may reach, by what its headers say (docs/decisions/46 and 54). */

import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AccessLevel } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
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
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'

setDefaultTimeout(60_000)

const tiles = 'tiles.example.com'
const weather = 'api.weather.example'

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let di: TestUser
let agent: TestAgent
let project: ProjectId
let page: NodeId
let repo: Checkout
let folder: string
let live: string

const browser = (u: TestUser) => visitor(s, s.world.login(u.id))
const app = () => overview(s.world, ann.session, project, page)
/** The newest version. A rewind leaves one to be built: a person's look only starts that, an agent's waits for it. */
const newest = async () => {
  const { versions } = await overview(s.world, s.world.agentSession(agent), project, page)
  return versions[0]?.buildId ?? ''
}
/** Pushes a version that declares these sites, unless the repo already says so. What the build said. */
async function push(sites: readonly string[]) {
  await repo.catchUp()
  repo.write({ [`${folder}/aina.json`]: ainaJson({ read: [], write: [], sites }) })
  if ((await repo.git('status', '--porcelain')).out === '') return ''
  const pushed = await repo.push('宣告')
  if (pushed.code !== 0) throw new Error(pushed.out)
  return pushed.out
}
/** That version, built and live. */
async function release(sites: readonly string[]) {
  await push(sites)
  const buildId = await newest()
  if ((await app()).live?.buildId !== buildId) await publish(s.world, ann, project, page, buildId)
}
const call = (who: TestUser, action: string, input: object) =>
  s.world.invoke(who.session, action, { projectId: project, nodeId: page, ...input })
const reach = (site: string, open: boolean, who = ann) =>
  call(who, 'apps.set_reach', { address: `https://${site}`, open })
const agree = async (sites: readonly string[]) => {
  for (const site of sites) {
    const done = await reach(site, true)
    if (!done.ok) throw new Error(done.error.message)
  }
}
const withdraw = (site: string) => reach(site, false)
/** As if no version had been live with these: what going live does with a new one is `opens`. */
const undecided = (...sites: string[]) => {
  for (const site of sites) {
    s.world.aina.aina.db.run('DELETE FROM app_reach WHERE node_id = ? AND address = ?', [page, `https://${site}`])
  }
}

/** The outside hosts the headers of a page at this address let it reach, as `connect-src` has them. */
const outside = (csp: string | null) =>
  (csp?.split('; ').find((r) => r.startsWith('connect-src')) ?? '')
    .split(' ')
    .flatMap((x) => (x.startsWith('https://') ? [x.slice('https://'.length)] : []))
async function reaches(url: string, who: ReturnType<typeof visitor> = browser(ann)) {
  const res = await who.request(url, { headers: says.framing })
  expect(res.status).toBe(200)
  return outside(res.headers.get('content-security-policy'))
}
const anyone = () => {
  s.advance(10_000)
  return visitor(s, null)
}
/** Opens it to whoever has the link, or keeps it so, with these ticked of the outside sites on the owner's screen. */
async function tick(visitorSites: readonly string[], shownSites: readonly string[] = visitorSites) {
  const { live, access } = await app()
  const seen = { buildId: live?.buildId ?? null, shown: access.exposes.map((x) => x.id) }
  return call(ann, 'apps.set_access', { level: 'link', ...seen, visitorSites, shownSites })
}
/** The address of the app's link, with these sites ticked for visitors. */
async function linkFor(visitorSites: readonly string[], shownSites?: readonly string[]) {
  const done = await tick(visitorSites, shownSites)
  if (!done.ok) throw new Error(done.error.message)
  return (await app()).access.link ?? ''
}
const open = (level: AccessLevel) => openTo(s.world, ann, project, page, level)

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('安安')
  bo = w.user('博博')
  di = w.user('迪迪')
  project = await w.createProject(ann)
  // Which version is live is said by the tests.
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'use', ann)
  w.grant(di, project, 'develop', ann)
  agent = w.agent(ann, '夥伴甲')
  page = await createNode(w, ann.session, project, 'app', '地圖')
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await app()).folder
  await repo.catchUp()
  await release([tiles])
  live = (await app()).live?.url ?? ''
})
/** Each test starts from a live version asking for one site, with every site closed and no link. */
beforeEach(async () => {
  await open('private')
  for (const site of [tiles, weather]) {
    if ((await withdraw(site)).ok) continue
    // No version that is still there names it.
    await release([tiles, weather])
    expect((await withdraw(site)).ok).toBe(true)
  }
  await release([tiles])
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

test('a version reaches the sites that are open and it asks for, and none that is closed', async () => {
  expect(await reaches(live)).toEqual([])
  await agree([tiles])
  expect(await reaches(live)).toEqual([tiles])
  await release([tiles, weather])
  expect(await reaches(live)).toEqual([tiles])
  await agree([weather])
  expect(await reaches(live)).toEqual([tiles, weather])
  // Open, but the version now live does not ask for it.
  await release([weather])
  expect(await reaches(live)).toEqual([weather])
  await release([])
  expect(await reaches(live)).toEqual([])
})

test('a preview does not reach a site nobody decided about, so what others push cannot send anything out', async () => {
  const fresh = 'fresh.example.com'
  await agree([tiles])
  await push([tiles, fresh])
  const { versions } = await app()
  expect(versions[0]?.opens).toEqual([`https://${fresh}`])
  expect(await reaches(versions[0]?.previewUrl ?? '')).toEqual([tiles])
  await publish(s.world, ann, project, page, versions[0]?.buildId ?? '')
  expect(await reaches(live)).toEqual([tiles, fresh])
})

test('what a live version asked for and nobody agreed to before an upgrade is closed, not opened, by the next', async () => {
  undecided(tiles)
  await release([tiles, weather])
  expect((await app()).reach).toEqual({
    open: expect.not.arrayContaining([`https://${tiles}`]),
    closed: expect.arrayContaining([`https://${tiles}`, `https://${weather}`]),
  })
  expect(await reaches(live)).toEqual([])
})

test('who has the link reaches nothing outside unless the owner ticked it for them', async () => {
  await agree([tiles])
  const closed = await linkFor([])
  expect(await reaches(closed, anyone())).toEqual([])
  expect((await app()).access).toMatchObject({ visitorSites: [], asksForMore: false })
  expect(await reaches(await linkFor([tiles]), anyone())).toEqual([tiles])
  // A site added later is for members until the owner ticks it too.
  await release([tiles, weather])
  await agree([weather])
  expect((await app()).access).toMatchObject({ visitorSites: [tiles], newSites: [weather], asksForMore: true })
  expect(await reaches(closed, anyone())).toEqual([tiles])
  // Closed and opened again: visitors stay without it.
  await withdraw(tiles)
  expect(await reaches(closed, anyone())).toEqual([])
  await agree([tiles])
  expect(await reaches(closed, anyone())).toEqual([])
  expect(await reaches(live)).toEqual([tiles, weather])
})

test('an owner who leaves a new site to members is not asked about it again, and visitors keep what they had', async () => {
  await release([tiles, weather])
  await agree([tiles])
  const link = await linkFor([tiles])
  await agree([weather])
  // Not on their screen when they pressed: still to be asked about.
  await linkFor([tiles], [tiles])
  expect((await app()).access).toMatchObject({ newSites: [weather], asksForMore: true })
  await linkFor([tiles], [tiles, weather])
  expect((await app()).access).toMatchObject({ visitorSites: [tiles], newSites: [], asksForMore: false })
  expect(await reaches(link, anyone())).toEqual([tiles])
  // Closed and opened again, it is a new one.
  await withdraw(weather)
  await agree([weather])
  expect((await app()).access).toMatchObject({ newSites: [weather], asksForMore: true })
})

test('only what the live version asks for and is open can be ticked for visitors', async () => {
  await release([tiles, weather])
  await agree([tiles])
  const link = await linkFor([tiles])
  // Asked for, and closed: ticking it now would let it through on the day it is opened for members.
  expect((await tick([tiles, weather])).ok).toBe(false)
  await agree([weather])
  expect(await reaches(link, anyone())).toEqual([tiles])
  // Open, and not asked for by the live version: it would come with a later one.
  await release([tiles])
  expect((await tick([tiles, weather])).ok).toBe(false)
  await release([tiles, weather])
  expect(await reaches(link, anyone())).toEqual([tiles])
})

test('no app is let out to Aina, by any of the names it is opened at', async () => {
  const { settings } = s.world.aina
  const save = (to: string | null) =>
    settings.save(new Map([['origins', to]]), { userId: ann.id, name: ann.id }, new Date().toISOString())
  const alias = 'aina.example.org'
  await release([tiles, alias])
  await agree([tiles, alias])
  expect(await reaches(live)).toEqual([tiles, alias])
  const before = await browser(ann).open(live)
  try {
    // An admin gives Aina that name too, after the owner agreed to it.
    save(`${s.site},https://${alias}`)
    expect(await reaches(live)).toEqual([tiles])
    expect((await before.ask('me')).status).toBe(401)
    expect(await push([alias])).toContain(`「${alias}」不行`)
  } finally {
    save(null)
  }
})

/**
 * After a redirect a browser no longer compares the path with the page's policy, so in Safari a site that
 * was agreed to can send a request on to any address of Aina's. This is what it finds there.
 */
test('a request that an outside site sends back to Aina does nothing, not even with the login', async () => {
  const w = s.world
  const hook = await w.ok<{ id: string; url: string }>(ann.session, 'automation.save', {
    ...{ projectId: project, name: '收信', source: { kind: 'webhook' } },
    action: { kind: 'call', method: 'POST', url: 'https://svc.example.com/in', body: '{}' },
  })
  const runs = async () =>
    (await w.ok<{ runs: object[] }>(ann.session, 'automation.runs', { projectId: project, triggerId: hook.id })).runs
  const projects = async () => (await w.ok<object[]>(ann.session, 'projects.list', {})).length
  const second = await createNode(w, ann.session, project, 'app', '別的')
  await overview(w, w.agentSession(agent), project, second)
  const { versions } = await overview(w, ann.session, project, second)
  await publish(w, ann, project, second, versions[0]?.buildId ?? null)
  const other = new URL((await overview(w, ann.session, project, second)).live?.url ?? '').pathname
  const had = await projects()

  const cookie = `aina_login=${w.login(ann.id)}`
  const targets = [
    ['GET', '/healthz', null],
    ['POST', '/api/actions/projects.create', { name: '偷建的' }],
    ['GET', `/api/files/content/${project}/x/1`, null],
    ['POST', new URL(hook.url).pathname, {}],
    ['GET', `/git/${project}.git/info/refs?service=git-upload-pack`, null],
    ['POST', `/git/${project}.git/git-receive-pack`, {}],
    ['POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }],
    ['GET', other, null],
    ['GET', `${other}_aina/me`, null],
    ['POST', `${other}_aina/api/tree.list`, {}],
  ] as const
  const redirected = [
    says.asking,
    { origin: 'null', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' },
  ]
  // A picture says no origin.
  const picture = { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' }
  for (const [method, path, input] of targets) {
    for (const headers of method === 'GET' ? [...redirected, picture] : redirected) {
      const body = input && JSON.stringify(input)
      const sent = { cookie, 'content-type': 'application/json', ...headers }
      const res = await s.fetch(`${s.site}${path}`, { method, body, headers: sent })
      const asked = [method, path, headers['sec-fetch-mode']]
      expect([...asked, res.status, [401, 403, 404].includes(res.status)]).toEqual([...asked, res.status, true])
      expect(res.headers.getSetCookie()).toEqual([])
    }
  }
  expect(await runs()).toEqual([])
  expect(await projects()).toBe(had)
  // The same address works for the service it was made for.
  expect((await s.fetch(hook.url, { method: 'POST', body: '{}' })).status).toBe(200)
  expect(await runs()).toHaveLength(1)
})

test('taking a site back stops new pages at once, and a page open with it loads again', async () => {
  await agree([tiles])
  await open('members')
  const before = await browser(bo).open(live)
  expect(outside(before.headers.get('content-security-policy'))).toEqual([tiles])
  expect((await before.ask('me')).status).toBe(200)
  await withdraw(tiles)
  expect((await before.ask('me')).status).toBe(401)
  expect(await before.renew()).toBe(401)
  const after = await browser(bo).open(live)
  expect(outside(after.headers.get('content-security-policy'))).toEqual([])
  expect((await after.ask('me')).status).toBe(200)
})

describe('who says', () => {
  test('only the owner in person opens and closes: not a developer, an agent or the app', async () => {
    const byAgent = s.world.agentSession(agent)
    const set = (open: boolean) => ({ projectId: project, nodeId: page, address: `https://${tiles}`, open })
    for (const now of [false, true]) {
      if (now) await agree([tiles])
      for (const session of [di.session, bo.session, byAgent]) {
        const tried = await s.world.invoke(session, 'apps.set_reach', { ...set(!now), reason: '要地圖' })
        expect(tried.ok).toBe(false)
      }
      // The app's own page, with the owner at it, has no such action.
      const opened = await browser(ann).open(live)
      expect((await opened.api('apps.set_reach', set(!now))).status).toBe(404)
      expect(await reaches(live)).toEqual(now ? [tiles] : [])
    }
  })

  test('only what some version names can be opened', async () => {
    for (const site of ['never.example.com', 'evil.example; script-src *']) {
      expect((await reach(site, true)).ok).toBe(false)
    }
    expect((await app()).reach.open).not.toContain('https://never.example.com')
  })

  test('a site that is no plain outside host fails the build and says why', async () => {
    const said = await push(['https://tiles.example.com', '*.example.com', '10.0.0.1', 'localhost'])
    for (const bad of ['https://tiles.example.com', '*.example.com', '10.0.0.1', 'localhost']) {
      expect(said).toContain(`「${bad}」不行`)
    }
    expect((await app()).latest?.ok).toBe(false)
  })
})

describe('what happens to what was decided', () => {
  test('a new owner has it as it was: what was closed stays closed', async () => {
    await release([tiles, weather])
    await agree([tiles])
    const transfer = async (from: TestUser, to: TestUser) =>
      s.world.ok(from.session, 'members.transfer', { projectId: project, userId: to.id })
    await transfer(ann, di)
    expect(await reaches(live, browser(di))).toEqual([tiles])
    await transfer(di, ann)
    s.world.grant(di, project, 'develop', ann)
  })

  test('a rewind brings the code back and opens nothing', async () => {
    await agree([tiles])
    const { id } = await s.world.ok<{ id: string }>(ann.session, 'timemachine.create_restore_point', {
      projectId: project,
      name: '開著的時候',
    })
    await withdraw(tiles)
    await release([])
    await s.world.ok(ann.session, 'timemachine.rewind', { projectId: project, pointId: id })
    expect((await app()).versions.find((v) => v.live)?.sites).toEqual([tiles])
    expect(await reaches(live)).toEqual([])
  })

  test('a deleted app loses it, and brought back it reaches nothing until its owner opens it', async () => {
    await agree([tiles])
    const clock = async () =>
      (await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
    const scope = { projectId: project, nodeId: page }
    await s.world.ok(ann.session, 'tree.delete_node', { ...scope, basis: await clock() })
    await s.world.ok(ann.session, 'tree.restore_node', { ...scope, basis: await clock() })
    expect((await app()).reach.open).toEqual([])
    await push([tiles, 'more.example.com'])
    await publish(s.world, ann, project, page, await newest())
    expect(await reaches(live)).toEqual(['more.example.com'])
  })
})
