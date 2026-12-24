import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { installQuery } from '../core/app-places'
import type { NodeId, ProjectId } from '../core/ids'
import { readPng } from '../core/png'
import {
  type Checkout,
  checkout,
  createNode,
  onward,
  openTo,
  overview,
  publish,
  type ServedWorld,
  says,
  serveWorld,
  visitor,
} from '../testing/apps'
import { cleanupTempDirs } from '../testing/tmp'
import type { TestUser } from '../testing/world'

// Builds and pushes for real, which takes a while on a busy machine.
setDefaultTimeout(30_000)

let s: ServedWorld
let ann: TestUser
let bo: TestUser
let project: ProjectId
let page: NodeId
let repo: Checkout
let folder: string
let live: string
let preview: string

/** What a browser says when it asks for a page's manifest. */
const wanting = { 'sec-fetch-dest': 'manifest', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' }
type Manifest = { id: string; name: string; start_url: string; scope: string; icons: { src: string; sizes: string }[] }
const file = '_aina/manifest.webmanifest'

const at = (who: TestUser | null) => visitor(s, who && s.world.login(who.id))
const app = () => overview(s.world, ann.session, project, page)
const manifestAt = async (who: TestUser | null, url: string, headers: Record<string, string> = wanting) => {
  s.advance(10_000)
  const res = await at(who).request(`${url}${file}`, { headers })
  const body = await res.text()
  return { status: res.status, body, headers: Object.fromEntries([...res.headers].filter(([name]) => name !== 'date')) }
}
const read = async (who: TestUser | null, url: string, headers?: Record<string, string>) => {
  const r = await manifestAt(who, url, headers)
  expect(r.status).toBe(200)
  return JSON.parse(r.body) as Manifest
}
const act = async (action: string, input: object) => {
  const { basis } = await s.world.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
  await s.world.ok(ann.session, action, { projectId: project, basis, ...input })
}

beforeAll(async () => {
  s = serveWorld()
  const w = s.world
  ann = w.user('小安')
  bo = w.user('小博')
  project = await w.createProject(ann)
  w.grant(bo, project, 'use', ann)
  page = await createNode(w, ann.session, project, 'app', '行程地圖')
  repo = await checkout(s, project, w.agentToken(w.agent(ann, '小幫手')))
  folder = (await app()).folder
  await repo.git('pull', '-q', '--rebase')
  repo.write({ [`${folder}/src/main.tsx`]: "document.title = '一'" })
  const pushed = await repo.push('第一版')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const { versions } = await app()
  preview = versions[0]?.previewUrl ?? ''
  await publish(w, ann, project, page, versions[0]?.buildId ?? null)
  live = (await app()).live?.url ?? ''
})
afterAll(async () => {
  await s.close()
  cleanupTempDirs()
})

describe('an app on a home screen', () => {
  test('has the name and icon it has in Aina, is apart from Aina, and keeps its identity', async () => {
    const base = new URL(live).pathname
    const before = await read(ann, live)
    expect([before.id, before.start_url, before.scope]).toEqual([base, base, base])
    expect(before.name).toBe('行程地圖')
    const around = await (await at(ann).request(live, { headers: says.opening })).text()
    expect(around).toContain(`<link rel="manifest" crossorigin="use-credentials" href="${base}${file}">`)
    const touch = around.match(/<link rel="apple-touch-icon" href="data:image\/png;base64,([^"]+)">/)?.[1] ?? ''
    expect(readPng(Buffer.from(touch, 'base64')).width).toBe(180)

    await act('tree.rename_node', { nodeId: page, title: '京都行程' })
    await act('tree.set_icon', { nodeId: page, icon: 'map-point' })
    const after = await read(ann, live)
    expect([after.id, after.name]).toEqual([base, '京都行程'])
    expect(after.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512', '512x512'])
    for (const [i, { src }] of after.icons.entries()) {
      expect(src).toStartWith('data:image/png;base64,')
      expect(src).not.toBe(before.icons[i]?.src ?? '')
    }
    await act('tree.rename_node', { nodeId: page, title: '行程地圖' })
  })

  test('is there for a browser that says which page asks, as Safari does, and not for the app itself', async () => {
    const from = (origin: string) => ({ ...wanting, origin })
    expect((await read(ann, live, from(new URL(s.site).origin))).name).toBe('行程地圖')
    const none = await manifestAt(ann, `${s.site}/app/no-such-app/`)
    for (const other of ['null', 'https://elsewhere.test'])
      expect(await manifestAt(ann, live, from(other))).toEqual(none)
  })

  test('to whoever may not open it is the same as no app: no manifest, no name, no icon', async () => {
    const none = await manifestAt(bo, `${s.site}/app/no-such-app/`)
    expect(none.status).toBe(404)
    // A page beside Aina on the same host can tell apart what its browser lets through and what it does not.
    expect(none.headers['cross-origin-resource-policy']).toBe('same-origin')
    // Closed to members; logged in or not, and from the app's own page, whoever is at it.
    expect(await manifestAt(bo, live)).toEqual(none)
    expect(await manifestAt(null, live)).toEqual(none)
    expect(await manifestAt(ann, live, says.asking)).toEqual(none)
    for (const headers of [says.opening, {}]) {
      const open = async (url: string) => {
        const res = await at(bo).request(`${url}_aina/open`, { headers })
        return [res.status, await res.text()]
      }
      expect(await open(live)).toEqual(await open(`${s.site}/app/no-such-app/`))
    }
    await openTo(s.world, ann, project, page, 'members')
    expect((await read(bo, live)).name).toBe('行程地圖')
    await openTo(s.world, ann, project, page, 'private')
    expect(await manifestAt(bo, live)).toEqual(none)
  })

  test('is never a preview or what is being written', async () => {
    const none = await manifestAt(ann, `${s.site}/app/no-such-app/`)
    for (const url of [preview, `${live}dev/`]) {
      expect(await manifestAt(ann, url)).toEqual(none)
      expect((await at(ann).request(`${url}_aina/open`, { headers: says.opening })).status).toBe(404)
    }
    const around = await (await at(ann).request(preview, { headers: says.opening })).text()
    expect(around).toContain('<iframe')
    expect(around).not.toMatch(/rel="(manifest|apple-touch-icon)"/)
  })

  test('is asked about only when Aina’s own page opens the live app and says so', async () => {
    const fromAina = { ...says.opening, 'sec-fetch-site': 'same-origin' }
    const around = async (who: TestUser | null, url: string, headers: Record<string, string>) => {
      s.advance(10_000)
      const res = await at(who).request(url, { headers })
      return [res.status, await res.text()] as const
    }
    const plain = await around(ann, live, fromAina)
    expect(plain[1]).not.toContain('安裝')
    const [, asked] = await around(ann, `${live}${installQuery}`, fromAina)
    expect(asked).toContain('安裝到這個裝置')
    // The dialog is all that differs.
    expect(asked.replace(/<dialog class="leave add"[\s\S]*?<\/dialog>/, '')).toBe(plain[1])
    // A link from somewhere else, an address typed or bookmarked, and a browser that says nothing.
    for (const site of ['cross-site', 'same-site', 'none', null]) {
      const headers: Record<string, string> = { ...says.opening }
      if (site) headers['sec-fetch-site'] = site
      else delete headers['sec-fetch-site']
      expect(await around(ann, `${live}${installQuery}`, headers)).toEqual(plain)
    }
    expect((await around(ann, `${preview}${installQuery}`, fromAina))[1]).not.toContain('安裝')
    const link = (await openTo(s.world, ann, project, page, 'link')).link ?? ''
    expect((await around(null, `${link}${installQuery}`, fromAina))[1]).not.toContain('安裝')
    await openTo(s.world, ann, project, page, 'private')

    // To whoever may not open it, as to whoever asks for an app that is not there.
    const none = `${s.site}/app/no-such-app/${installQuery}`
    expect(await around(bo, `${live}${installQuery}`, fromAina)).toEqual(await around(bo, none, fromAina))
    const toLogin = async (url: string) => {
      const [status, body] = await around(null, url, fromAina)
      return [status, body.replaceAll(encodeURIComponent(new URL(url).pathname), '')]
    }
    expect(await toLogin(`${live}${installQuery}`)).toEqual(await toLogin(none))
  })

  test('can be one that opens by the link, for as long as the link is there', async () => {
    const link = new URL((await openTo(s.world, ann, project, page, 'link')).link ?? '').pathname
    const m = await read(null, link)
    expect([m.id, m.start_url, m.scope, m.name]).toEqual([link, link, link, '行程地圖'])
    await openTo(s.world, ann, project, page, 'private')
    expect(await manifestAt(null, link)).toEqual(await manifestAt(null, `${s.site}/app/no-such-app/`))
    expect((await at(null).request(link, { headers: says.opening })).status).toBe(404)
  })

  test('starts, over plain HTTP, at an address that always gives the page around it and the way to log in', async () => {
    const plain = await read(ann, live, {})
    expect(plain.start_url).toBe(`${plain.id}_aina/open`)
    const start = `${s.site}${plain.start_url}`
    const res = await at(ann).request(start)
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(await res.text()).toContain('<iframe')
    const to = new URL((await onward(await at(null).request(start))) ?? '')
    expect([to.pathname, to.searchParams.get('to')]).toEqual(['/open-app', plain.start_url])
  })
})
