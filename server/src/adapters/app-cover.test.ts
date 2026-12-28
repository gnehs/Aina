/** The covers of apps on their way out: to members, to agents, and to whoever has a link (docs/decisions/81). */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { coverAddress } from '../core/app-places'
import { type CoverColor, coverColorNames, coverColors } from '../core/covers'
import type { NodeId, ProjectId } from '../core/ids'
import { imageSizeOf } from '../core/image-size'
import { readPng } from '../core/png'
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
import { putFiles } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestAgent, TestUser } from '../testing/world'
import { createGuestBudget } from './guest-budget'

// Builds and pushes for real, which takes a while on a busy machine.
setDefaultTimeout(60_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let vi: TestUser
let agent: TestAgent
let project: ProjectId
let page: NodeId
let repo: Checkout
let folder: string

const app = () => overview(s.world, ann.session, project, page)
const act = async (action: string, input: object) => {
  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await s.world.ok(ann.session, action, { projectId: project, basis, ...input })
}
type Card = { unchanged: boolean; mark: string; ground: string; picture: string }
const card = (who: TestUser = ann, have?: string) =>
  s.world.ok<Card>(who.session, 'apps.cover', { projectId: project, nodeId: page, ...(have && { have }) })
/** Pushes, and says what the push said and which version came of it. */
async function push(files: Record<string, string>) {
  repo.write(Object.fromEntries(Object.entries(files).map(([path, content]) => [`${folder}/${path}`, content])))
  const pushed = await repo.push('改封面')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const now = await app()
  return { said: pushed.out, app: now, build: now.versions[0]?.buildId ?? null }
}
const golive = (build: string | null) => publish(s.world, ann, project, page, build)
const manifest = (cover?: object) => ainaJson({ read: [], write: [], ...(cover && { cover }) })
const own = (inside: string, ground = '#0b5257') =>
  `<div style="display:flex;width:1200px;height:630px;background:${ground};color:#fff;font-size:90px">${inside}</div>`

const pathTo = async () => new URL((await openTo(s.world, ann, project, page, 'link')).link ?? '').pathname
const look = async (url: string, who: TestUser | null = null, headers: Record<string, string> = {}) => {
  s.advance(10_000)
  const res = await visitor(s, who && s.world.login(who.id)).request(url, { headers })
  const body = Buffer.from(await res.arrayBuffer())
  return { status: res.status, headers: Object.fromEntries([...res.headers].filter(([n]) => n !== 'date')), body }
}
const tags = (html: Buffer) =>
  Object.fromEntries(
    [...html.toString().matchAll(/<meta (?:property|name)="((?:og|twitter):[\w:]+)" content="([^"]*)">/g)].map((m) => [
      m[1],
      m[2],
    ]),
  )

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  vi = w.user('路人')
  project = await w.createProject(ann)
  await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })
  w.grant(bo, project, 'view', ann)
  agent = w.agent(ann, '小幫手')
  page = await createNode(w, ann.session, project, 'app', '京都旅行')
  repo = await checkout(s, project, w.agentToken(agent))
  folder = (await app()).folder
  await repo.git('pull', '-q', '--rebase')
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

describe('on the project’s page', () => {
  test('an app that says nothing has one, and neither its name nor its icon changes the colour', async () => {
    const before = await card()
    expect(before.picture).toStartWith('data:image/png;base64,')
    expect(await card(ann, before.mark)).toEqual({ unchanged: true } as Card)
    await act('tree.rename_node', { nodeId: page, title: '展覽行程' })
    const renamed = await card(ann, before.mark)
    await act('tree.set_icon', { nodeId: page, icon: 'map-point' })
    const after = await card(ann, renamed.mark)
    expect(new Set([before.mark, renamed.mark, after.mark]).size).toBe(3)
    expect([renamed.ground, after.ground]).toEqual([before.ground, before.ground])
    await act('tree.rename_node', { nodeId: page, title: '京都旅行' })
  })

  test('it goes with the version that is live, forward and back, and says nothing to whoever it is not open to', async () => {
    const plain = await card()
    const one = await push({ 'src/main.tsx': "document.title = '一'", 'aina.json': manifest({ color: 'pink' }) })
    // Built, and not live yet.
    expect(await card()).toEqual(plain)
    await golive(one.build)
    const pink = await card()
    expect(pink.ground).toBe(coverColors.pink.deep)
    const two = await push({ 'aina.json': manifest({ color: 'pink', points: ['行程', '分帳'] }) })
    await golive(two.build)
    expect((await card()).ground).toBe(coverColors.pink.pale)
    await golive(one.build)
    expect(await card()).toEqual(pink)
    // A member it is not open to is not told that anything is live.
    expect(await card(bo)).toEqual(plain)
    await openTo(s.world, ann, project, page, 'members')
    expect(await card(bo)).toEqual(pink)
    await openTo(s.world, ann, project, page, 'private')
  })

  test('someone who may not see the app gets what they get for one that is not there', async () => {
    const ask = (who: TestUser, nodeId: string) =>
      s.world.invoke(who.session, 'apps.cover', { projectId: project, nodeId })
    const none = await ask(ann, `${page.slice(0, -4)}0000`)
    expect(none).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await ask(vi, page)).toEqual(none)
  })
})

describe('in aina.json', () => {
  const wrong = async (cover: object) => {
    const { app: now } = await push({ 'aina.json': manifest(cover) })
    return now.latest?.ok ? 'built' : (now.latest?.issues.map((i) => i.text).join('\n') ?? '')
  }
  test('what cannot be is said with where it is', async () => {
    expect(await wrong({ color: '#ff0000' })).toMatch(/cover\.color.*teal/)
    expect(await wrong({ template: 'fancy' })).toMatch(/cover\.template.*plain/)
    expect(await wrong({ colour: 'red' })).toContain('colour')
    expect(await wrong({ line: '長'.repeat(41) })).toMatch(/cover\.line.*40/)
    expect(await wrong({ points: ['長'.repeat(12)] })).toMatch(/cover\.points\.0.*11/)
    expect(await wrong({ template: 'points' })).toContain('cover.points')
    expect(await wrong({ template: 'bold', points: ['一'] })).toContain('cover.points')
    expect(await wrong({ points: ['一', '二', '三', '四', '五'] })).toContain('1 到 4')
    expect(await wrong({ line: '每天去哪裡', color: 'sky', template: 'plain' })).toBe('built')
  })
})

describe('drawn by the app itself', () => {
  test('it is the cover of its version, and an agent sees it', async () => {
    const files = { 'aina.json': manifest({ line: '一起排行程' }), 'cover.html': own('<b>京都</b>') }
    const { said, build } = await push(files)
    expect(said).not.toContain('封面')
    const mcp = await s.world.mcp(s.world.agentSession(agent))
    const seen = async (cover: string) => {
      const r = await mcp.call('get_app', { projectId: project, nodeId: page, cover })
      return { picture: r.images[0], text: r.text }
    }
    const { picture, text } = await seen('preview')
    const bytes = Buffer.from(picture?.data ?? '', 'base64')
    expect([picture?.mimeType, imageSizeOf(bytes, bytes.length)]).toEqual([
      'image/png',
      { type: 'png', width: 1200, height: 630 },
    ])
    expect(text).not.toContain(picture?.data?.slice(0, 100) ?? '?')
    await golive(build)
    expect((await card()).picture).toBe(`data:image/png;base64,${picture?.data}`)
    expect((await seen('live')).picture).toEqual(picture)
    await mcp.close()
  })

  test('one that cannot be drawn stops nothing, is said at the push and by get_app, and Aina’s stands in', async () => {
    // One that is really there, and that whoever pushes may see.
    const [file] = putFiles(s.world, ann, project, () => ({ name: '照片.png' }), 1)
    const html = own(`<img src="photo.png"><img src="file:${file}">한`)
    const { said, app: now, build } = await push({ 'cover.html': html })
    for (const text of [said, now.latest?.issues.map((i) => i.text).join('\n') ?? '']) {
      expect(text).toContain('photo.png')
      // Nothing of the project gets on a cover: neither its files nor its data.
      expect(text).toContain(`不能用外部的「file:${file}」`)
      expect(text).toContain('cover.html')
    }
    expect(now.latest?.ok).toBe(true)
    await golive(build)
    expect(coverColorNames.map((c) => coverColors[c].deep as string)).toContain((await card()).ground)
  })

  test('only the pictures it names count, whatever else in the folder is called the same', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#fff"/></svg>'
    const others = Array.from({ length: 9 }, (_, i) => [`src/brands/${i}/logo.svg`, svg])
    const { app: now } = await push({
      ...Object.fromEntries(others),
      'art/logo.svg': svg,
      'cover.html': own('<img src="./art/logo.svg" style="width:90px;height:90px">'),
    })
    expect(now.latest).toMatchObject({ ok: true, issues: [] })
  })

  test('a version somebody may not try out has a cover they may not see', async () => {
    await openTo(s.world, ann, project, page, 'members')
    const ask = (who: TestUser, cover: string) =>
      s.world.invoke(who.session, 'apps.get', { projectId: project, nodeId: page, cover })
    expect(await ask(bo, 'preview')).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await ask(bo, 'live')).toMatchObject({ ok: true })
    await openTo(s.world, ann, project, page, 'private')
    expect(await ask(bo, 'live')).toMatchObject({ ok: false, error: { code: 'not_allowed' } })
    expect(await ask(vi, 'live')).toMatchObject({ ok: false, error: { code: 'not_found' } })
  })
})

describe('in the preview of a link', () => {
  test('a chat is told the name, the line and where the picture is, whichever page it is given', async () => {
    const { build } = await push({
      'aina.json': manifest({ line: '"每天" <b>去哪裡</b>' }),
      'cover.html': own('<b>京都</b>'),
    })
    await golive(build)
    const link = await pathTo()
    for (const headers of [{}, says.opening, says.framing]) {
      const { body, status } = await look(link, null, headers)
      const said = tags(body)
      expect([status, said['og:title'], said['og:description']]).toEqual([
        200,
        '京都旅行',
        '&quot;每天&quot; &lt;b&gt;去哪裡&lt;/b&gt;',
      ])
      expect(said).toMatchObject({
        'og:url': `${s.site}${link}`,
        'og:image:type': 'image/png',
        'og:image:width': '1200',
        'og:image:height': '630',
        'twitter:card': 'summary_large_image',
      })
      expect(said['og:image']).toStartWith(`${s.site}${link}${coverAddress}?v=`)
      const picture = await look(said['og:image'] ?? '')
      expect(picture.status).toBe(200)
      expect(picture.headers).toMatchObject({
        'content-type': 'image/png',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      })
      expect((await card()).picture).toBe(`data:image/png;base64,${picture.body.toString('base64')}`)
    }
  })

  test('with a closed, an old or a guessed link the picture is as if there had never been an app', async () => {
    const old = await pathTo()
    const at = (link: string, who: TestUser | null = null) => look(`${link}${coverAddress}`, who)
    expect((await at(old)).status).toBe(200)
    const none = await at(old.replace(/^\/app\/[^/]+/, '/app/no-such-app'))
    expect(none.status).toBe(404)
    expect(await at(old.replace(/.\/$/, (x) => (x === 'A/' ? 'B/' : 'A/')))).toEqual(none)
    await s.world.ok(ann.session, 'apps.renew_link', { projectId: project, nodeId: page })
    expect(await at(old)).toEqual(none)
    const next = new URL((await app()).access.link ?? '').pathname
    expect((await at(next)).status).toBe(200)
    await openTo(s.world, ann, project, page, 'members')
    // Closed is closed, to its owner's browser as well.
    expect([await at(next), await at(next, ann)]).toEqual([none, none])
  })

  test('an app that asks for a login says neither its name nor what it looks like before it', async () => {
    await openTo(s.world, ann, project, page, 'members')
    const { live } = await app()
    const url = live?.url ?? ''
    for (const headers of [{}, says.opening, says.framing]) {
      const { body } = await look(url, null, headers)
      expect(tags(body)).toEqual({})
      expect(body.toString()).not.toContain('京都旅行')
    }
    const none = await look(`${s.site}/app/no-such-app/${coverAddress}`)
    expect(await look(`${url}${coverAddress}`)).toEqual(none)
    // Members see it in the project; there is no address for it.
    expect(await look(`${url}${coverAddress}`, bo)).toEqual(none)
    expect(tags((await look(url, bo, says.opening)).body)).toEqual({})
  })
})

test('on a home screen it has the colour of its cover', async () => {
  const { live } = await app()
  const colour = async (color: CoverColor) => {
    await golive((await push({ 'aina.json': manifest({ color }) })).build)
    const { body } = await look(live?.url ?? '', ann, says.opening)
    const icon = body.toString().match(/apple-touch-icon" href="data:image\/png;base64,([^"]+)"/)?.[1] ?? ''
    return `#${Buffer.from(readPng(Buffer.from(icon, 'base64')).data.subarray(0, 3)).toString('hex')}`
  }
  expect(await colour('olive')).toBe(coverColors.olive.main)
  expect(await colour('indigo')).toBe(coverColors.indigo.main)
})

test('pictures count for what visitors may ask for, and the drawing does not take it from the others', async () => {
  const rule = { size: 100, perSecond: 1 }
  let now = 0
  const t = serveWorld({ guestBudget: createGuestBudget({ address: rule, everyone: rule }, () => now++) })
  try {
    const w = t.world
    const owner = w.user('小安')
    const p = await w.createProject(owner)
    const node = await createNode(w, owner.session, p, 'app', '咖啡店')
    const clone = await checkout(t, p, w.agentToken(w.agent(owner, '小幫手')))
    const { folder: dir } = await overview(w, owner.session, p, node)
    await clone.git('pull', '-q', '--rebase')
    clone.write({ [`${dir}/src/main.tsx`]: "document.title = '一'" })
    expect((await clone.push()).code).toBe(0)
    await publish(w, owner, p, node, (await overview(w, owner.session, p, node)).versions[0]?.buildId ?? null)
    const link = new URL((await openTo(w, owner, p, node, 'link')).link ?? '').pathname
    const ask = async (at: string) => {
      const res = await visitor(t, null).request(`${at}${coverAddress}`)
      return [res.status, res.headers.get('content-type'), await res.arrayBuffer().then((b) => b.byteLength > 5000)]
    }
    const all = await Promise.all(Array.from({ length: 20 }, () => ask(link)))
    expect(new Set(all.map(String))).toEqual(new Set(['200,image/png,true']))
    let last = 200
    for (let i = 0; i < 200 && last === 200; i++) last = Number((await ask(link))[0])
    expect(last).toBe(429)
    // Said to everybody alike, so it tells nobody whether there is an app.
    expect((await ask(link.replace(/^\/app\/[^/]+/, '/app/no-such-app')))[0]).toBe(429)
  } finally {
    await t.close()
  }
})
