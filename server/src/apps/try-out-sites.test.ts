/**
 * What the page of an app an agent tries out gets of the sites outside, and what those sites hear of it
 * (docs/decisions/61). A real Chromium, the real browser program and its proxy, a real Aina. The sites are
 * made up: their names lead to a server in this test, which has a certificate Chromium is told to take.
 */

import { afterAll, describe, expect } from 'bun:test'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostConfig } from '../browser/config'
import { startHost } from '../browser/host'
import { findChromium } from '../browser/launch'
import type { NodeId } from '../core/ids'
import { imageSizeOf } from '../core/image-size'
import type { Picture } from '../core/picture'
import { connectTo } from '../programs/dial'
import { ainaJson } from '../testing/aina-json'
import { checkout, createNode, metaOf, overview, publish, serveWorld } from '../testing/apps'
import { startOutsideSites } from '../testing/outside-sites'
import { sideBySide } from '../testing/side-by-side'
import { cleanupTempDirs, tempDir } from '../testing/tmp'

const exe = findChromium(process.env.AINA_CHROMIUM || null)

const tiles = 'tiles.example.com'
const weather = 'api.weather.example'
/** Asked for and closed by the owner. */
const closed = 'closed.example.org'
/** Asked for and open, and its name leads inside the network. */
const inside = 'inside.example.org'
/** Nobody asked for it. */
const other = 'other.example.org'
const leads: Readonly<Record<string, string>> = {
  [tiles]: '93.184.215.14',
  [weather]: '93.184.215.15',
  [closed]: '93.184.215.16',
  [inside]: '10.0.0.7',
  [other]: '93.184.215.17',
}

/** Does each thing it is told, and says how it went. */
const program = `const mine = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="aina-app"]')?.content ?? '')
const out = document.createElement('p')
out.style.overflowWrap = 'anywhere'
const field = document.createElement('input')
field.setAttribute('aria-label', '命令')
const button = document.createElement('button')
button.textContent = '開始'
type Order = { do: string; n: number; url: string; init?: RequestInit; ms?: number; all?: Order[] }
const loaded = (el: HTMLElement, parent: HTMLElement = document.body) =>
  new Promise((done) => {
    el.onload = () => done('got it')
    el.onerror = () => done('blocked')
    parent.append(el)
    setTimeout(() => done('blocked: never'), 4000)
  })
const made = <K extends keyof HTMLElementTagNameMap>(tag: K, more: object) => Object.assign(document.createElement(tag), more)
async function run({ do: what, url, init, ms, all }: Order): Promise<unknown> {
  switch (what) {
    case 'all':
      return JSON.stringify(await Promise.all((all ?? []).map(async (o) => String(await run(o)))))
    case 'image':
      return loaded(made('img', { src: url }))
    case 'fetch':
      return fetch(url, init).then(async (r) => 'got ' + r.status + ' ' + (await r.text()).slice(0, 200), () => 'blocked')
    case 'opaque':
      return fetch(url, { mode: 'no-cors', credentials: 'include' }).then((r) => 'got ' + r.type, () => 'blocked')
    case 'own':
      return fetch(mine.base + url, { headers: { authorization: 'Bearer ' + mine.token } }).then((r) => 'got ' + r.status, () => 'blocked')
    case 'sound':
      return new Promise((done) => {
        const a = new Audio(url)
        a.onloadedmetadata = () => done('got ' + a.duration)
        a.onerror = () => done('blocked')
        a.load()
      })
    case 'script':
      return loaded(made('script', { src: url }))
    case 'style':
      return loaded(made('link', { rel: 'stylesheet', href: url }))
    case 'font':
      return new FontFace('x', 'url(' + url + ')').load().then(() => 'got it', () => 'blocked')
    case 'frame': {
      const before = performance.now()
      await loaded(made('iframe', { src: url }))
      return 'framed after ' + (performance.now() - before)
    }
    case 'socket':
      return new Promise((done) => {
        const s = new WebSocket(url)
        s.onopen = () => done('got it')
        s.onerror = () => done('blocked')
      })
    case 'events':
      return new Promise((done) => {
        const s = new EventSource(url)
        s.onmessage = () => done('got it')
        s.onerror = () => done('blocked')
      })
    case 'beacon':
      return 'sent ' + navigator.sendBeacon(url, 'x')
    case 'hint':
      for (const rel of ['preconnect', 'dns-prefetch', 'prefetch', 'preload', 'modulepreload', 'prerender', 'icon', 'manifest']) {
        document.head.append(made('link', { rel, href: url + '?' + rel, as: rel === 'preload' ? 'image' : '' }))
      }
      return 'hinted'
    case 'worker':
      return new Promise((done) => {
        try {
          const w = new Worker(url)
          w.onerror = () => done('blocked')
          w.onmessage = () => done('got it')
          setTimeout(() => done('blocked: never'), 1000)
        } catch {
          done('blocked')
        }
      })
    case 'form': {
      const f = made('form', { action: url, method: 'POST' })
      f.append(made('input', { name: 'a', value: 'b' }))
      document.body.append(f)
      f.submit()
      return 'submitted'
    }
    case 'go':
      location.href = url
      return 'gone'
    case 'popup':
      return 'opened ' + (window.open(url) !== null)
    case 'every':
      setInterval(() => void fetch(url + '?every').catch(() => 0), ms)
      return 'on'
    case 'media':
      return JSON.stringify({
        width: innerWidth,
        screen: screen.width,
        narrow: matchMedia('(max-width: 480px)').matches,
        hover: matchMedia('(hover: hover)').matches,
        coarse: matchMedia('(pointer: coarse)').matches,
        dots: devicePixelRatio,
        touch: navigator.maxTouchPoints,
        by: field.dataset.by,
      })
  }
}
button.addEventListener('pointerdown', (e) => {
  field.dataset.by = e.pointerType
})
button.addEventListener('click', () => {
  const o = JSON.parse(field.value) as Order
  void run(o).then((said) => {
    out.textContent = 'said ' + o.n + ': ' + String(said)
  })
})
document.getElementById('root')?.append(field, button, out)
`

/** A server with an app that is live, a browser program with its Chromium, and sites that are all one test's while it runs. */
async function setUp() {
  const dir = tempDir('aina-sites')
  const sites = startOutsideSites(dir)
  /** Every address the proxy connected to. */
  const connected: string[] = []
  const wrapped = join(dir, 'chromium')
  writeFileSync(wrapped, `#!/bin/sh\nexec '${exe}' --ignore-certificate-errors "$@"\n`)
  chmodSync(wrapped, 0o755)
  // A Unix socket's path has to be short.
  const socket = join(tempDir('s'), 's')
  const env = { ...process.env, AINA_CHROMIUM: wrapped }
  const host = await startHost(
    {
      ...hostConfig(env, { users: join(dir, 'users'), socket }),
      lookup: {
        resolve: async (name) => {
          const to = leads[name]
          if (!to && name !== 'localhost') throw new Error(`no such name: ${name}`)
          return [to ?? '127.0.0.1']
        },
        connect: async (to) => {
          connected.push('host' in to ? to.host : to.path)
          return connectTo({ host: '127.0.0.1', port: sites.port })
        },
      },
    },
    () => undefined,
  )
  const s = serveWorld({ browser: { AINA_BROWSER_SOCKET: socket } }, dir)
  const w = s.world
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const agent = w.agent(ann, 'Rakazo')
  const session = w.agentSession(agent)
  await createNode(w, ann.session, project, 'browser', '測試')
  const map = await createNode(w, ann.session, project, 'app', '地圖')
  const repo = await checkout(s, project, w.agentToken(agent))
  const { folder } = await overview(w, session, project, map)
  await repo.catchUp()
  repo.write({
    [`${folder}/aina.json`]: ainaJson({ read: [], write: [], sites: [tiles, weather, closed, inside] }),
    [`${folder}/src/main.tsx`]: program,
  })
  const pushed = await repo.push('第一版')
  if (pushed.code !== 0) throw new Error(pushed.out)
  const first = await overview(w, session, project, map)
  await publish(w, ann, project, map, first.versions[0]?.buildId ?? null)
  const reach = (site: string, open: boolean, nodeId: NodeId = map) =>
    w.ok(ann.session, 'apps.set_reach', { projectId: project, nodeId, address: `https://${site}`, open })
  const browse = <T>(name: string, input: object) =>
    w.ok<T>(session, `browser.${name}`, {
      ...{ projectId: project, ...(name === 'act' ? { reason: '測試' } : {}) },
      ...input,
    })
  const open = async (version: 'preview' | 'live' = 'preview') =>
    (await browse<{ tab: string }>('open', { app: { nodeId: map, version } })).tab
  type Read = { page: string; size: string }
  const read = (tab: string) => browse<Read>('read', { tab })
  const refOf = (text: string, name: string) =>
    text
      .split('\n')
      .find((l) => l.includes(name))
      ?.match(/\[(e\d+)\]/)?.[1] ?? ''
  let orders = 0
  /** Has the page do something, by typing and pressing as an agent does. */
  async function start(tab: string, what: object) {
    const { page } = await read(tab)
    const text = JSON.stringify({ n: ++orders, ...what })
    await browse('act', { tab, action: 'type', ref: refOf(page, '命令'), text })
    await browse('act', { tab, action: 'click', ref: refOf(page, '開始') })
  }
  /** Same, and the page's answer. */
  async function order(tab: string, what: object): Promise<string> {
    await start(tab, what)
    for (const end = Date.now() + 40_000; Date.now() < end; await Bun.sleep(50)) {
      const [, n, said] = (await read(tab)).page.match(/said (\d+): (.*)/) ?? []
      if (Number(n) === orders && said !== undefined) return said
    }
    throw new Error(`no answer to ${JSON.stringify(what)}`)
  }
  type Order = { do: string; url: string; init?: object }
  /** Many at once. Each order of its own takes most of a second, to type and press it and for the page to come to rest. */
  const orderAll = async (tab: string, all: readonly Order[]) =>
    JSON.parse(await order(tab, { do: 'all', all })) as string[]
  const control = (to: string) => w.ok(ann.session, 'browser.control', { projectId: project, agentId: agent.id, to })
  const heard = () => sites.heard.map((h) => `${h.method} ${h.host}${h.path}`)
  /** No tab, every site as it was, and nothing heard. */
  const tidy = async () => {
    type State = { tabs: { id: string }[] }
    const { tabs } = await w.ok<State>(ann.session, 'browser.state', { projectId: project })
    for (const t of tabs) await w.invoke(ann.session, 'browser.close_tab', { projectId: project, tab: t.id })
    for (const site of [tiles, weather, inside]) await reach(site, true)
    await reach(closed, false)
    sites.heard.length = 0
    connected.length = 0
  }
  await tidy()
  const end = async () => {
    await s.close()
    await host.stop()
    await sites.stop()
  }
  return {
    ...{ m: { s, w, ann, project, session, map }, sites, connected, tidy, end },
    ...{ reach, browse, open, read, start, order, orderAll, control, heard },
  }
}

const beside = sideBySide(() => {
  const ready = setUp()
  return { ready, tidy: async () => (await ready).tidy(), end: async () => (await ready).end() }
}, 180_000)
type Work = (made: Awaited<ReturnType<typeof setUp>>) => Promise<void>
const test = (name: string, work: Work) => beside.test(name, async ({ ready }) => work(await ready))
afterAll(cleanupTempDirs)

describe.skipIf(!exe)('the sites outside, from the page of an app an agent tries out', () => {
  test('pictures, sound and what the program asks come from the sites that are open', async (made) => {
    const { sites, connected, open, orderAll, heard } = made
    const tab = await open()
    const said = await orderAll(tab, [
      { do: 'image', url: `https://${tiles}/pixel.gif` },
      { do: 'sound', url: `https://${tiles}/sound.wav` },
      { do: 'fetch', url: `https://${weather}/now?at=25,121` },
      { do: 'fetch', url: `https://${weather}/now`, init: { headers: { 'x-key': 'abc' } } },
      { do: 'opaque', url: `https://${weather}/unread` },
      // CORS holds as it does for a person.
      { do: 'fetch', url: `https://${weather}/unread` },
      { do: 'fetch', url: `https://${weather}/login` },
    ])
    const now = 'got 200 {"rain":3}'
    expect(said).toEqual(['got it', 'got 1', now, now, 'got opaque', 'blocked', 'got 401 who are you'])
    expect(heard()).toContain(`OPTIONS ${weather}/now`)
    expect(sites.heard.find((h) => h.headers['x-key'] === 'abc')?.path).toBe('/now')
    expect(new Set(connected)).toEqual(new Set(['93.184.215.14', '93.184.215.15']))
  })

  test('a site is told neither who asks nor from where, and leaves nothing behind', async (made) => {
    const { m, sites, open, orderAll } = made
    const live = await open('live')
    const url = (path: string) => `https://${weather}${path}`
    const all = { credentials: 'include', headers: { authorization: 'Bearer of-the-app' } } as const
    // Twice: the second would bring back what the first was given.
    for (const n of [1, 2]) {
      await orderAll(live, [
        { do: 'opaque', url: url(`/unread?${n}`) },
        { do: 'fetch', url: url(`/now?${n}`), init: all },
        { do: 'image', url: url(`/pixel.gif?${n}`) },
        { do: 'fetch', url: url(`/login?${n}`) },
      ])
    }
    expect(sites.heard.length).toBeGreaterThanOrEqual(8)
    const [page] = [await m.s.fetch((await overview(m.w, m.ann.session, m.project, m.map)).live?.url ?? '')]
    expect(metaOf(await page.text())).toBeNull()
    for (const h of sites.heard) {
      const names = Object.keys(h.headers)
      for (const no of ['cookie', 'authorization', 'proxy-authorization', 'referer']) expect(names).not.toContain(no)
      expect(['null', undefined]).toContain(h.headers.origin)
      expect(JSON.stringify(h)).not.toMatch(
        new RegExp(`/app/|_aina|localhost|${m.project}|${m.map}|Rakazo|HeadlessChrome`),
      )
    }
  })

  test('what is closed, never asked for, inside the network or another kind of address is not asked at all', async (made) => {
    const { connected, open, orderAll, heard } = made
    const tab = await open()
    const orders = [
      `https://${closed}/now`,
      `https://${other}/now`,
      `https://${inside}/now`,
      `http://${weather}/now`,
      `https://${weather}:8443/now`,
      `https://a.${weather}/now`,
      `https://${weather}./now`,
      `https://me:pw@${weather}/pixel.gif`,
      'https://93.184.215.15/now',
      'https://10.0.0.7/now',
      'https://127.0.0.1/now',
    ].flatMap((url) => ['fetch', 'opaque', 'image'].map((what) => ({ do: what, url })))
    const said = await orderAll(tab, orders)
    expect(orders.map((o, i) => [o.do, o.url, said[i]])).toEqual(
      orders.map((o) => [o.do, o.url, expect.stringMatching(/^blocked/)]),
    )
    expect(heard()).toEqual([])
    expect(connected).toEqual([])
  })

  test('an address inside the network stays closed to an app, also once an admin opened it for the browser', async (made) => {
    const { m, open, order, heard } = made
    const admin = m.w.user('管理', { admin: true })
    const opened = { host: '10.0.0.0/24', ports: [443], browser: true, terminal: false, automation: false }
    await m.w.ok(admin.session, 'admin.open_address', opened)
    // A tab for any website gets there from now on, and the app does not.
    let got = false
    for (let i = 0; i < 40 && !got; i++) {
      got = (await m.w.invoke(m.session, 'browser.open', { projectId: m.project, url: `https://${inside}/now` })).ok
      if (!got) await Bun.sleep(100)
    }
    expect([got, heard()[0]]).toEqual([true, `GET ${inside}/now`])
    expect(await order(await open(), { do: 'fetch', url: `https://${inside}/now?app` })).toBe('blocked')
    // The other tab may still be asking for its icon.
    expect(heard()).not.toContain(`GET ${inside}/now?app`)
  })

  test('once the owner closes a site, the tab that is open gets nothing more of it', async (made) => {
    const { sites, reach, open, order, orderAll, heard } = made
    const tab = await open()
    const url = `https://${weather}/now`
    expect(await order(tab, { do: 'fetch', url })).toContain('got 200')
    await reach(weather, false)
    sites.heard.length = 0
    const again = await orderAll(tab, [
      { do: 'fetch', url },
      { do: 'image', url: `https://${weather}/pixel.gif?again` },
    ])
    expect(again).toEqual(['blocked', expect.stringMatching(/^blocked/)])
    expect(heard()).toEqual([])
  })

  test('nowhere a site sends it on to is asked, whether open or not', async ({ m, open, orderAll, heard }) => {
    const tab = await open()
    const to = (at: string) => `https://${weather}/to?at=${encodeURIComponent(at)}`
    const all = [
      `https://${closed}/pixel.gif`,
      `https://${other}/pixel.gif`,
      `https://${inside}/pixel.gif`,
      `http://${tiles}/pixel.gif`,
      `https://${tiles}/pixel.gif`,
      '/pixel.gif',
      `${m.s.site}/healthz`,
    ].map(to)
    const orders = all.flatMap((url) => ['fetch', 'opaque', 'image'].map((what) => ({ do: what, url })))
    const said = await orderAll(tab, orders)
    expect(orders.map((o, i) => [o.do, o.url, said[i]])).toEqual(
      orders.map((o) => [o.do, o.url, expect.stringMatching(/^blocked/)]),
    )
    expect(new Set(heard())).toEqual(new Set(all.map((url) => `GET ${url.slice('https://'.length)}`)))
  })

  test('programs, styles, fonts, frames, sockets, hints and leaving the page reach no open site', async (made) => {
    const { open, start, order, orderAll, heard } = made
    const tab = await open('live')
    const at = (path: string) => `https://${weather}${path}`
    const orders = [
      { do: 'script', url: at('/page.js') },
      { do: 'style', url: at('/page.css') },
      { do: 'font', url: at('/font.woff2') },
      { do: 'socket', url: at('/socket').replace('https', 'wss') },
      { do: 'worker', url: at('/page.js') },
      { do: 'events', url: at('/events') },
    ]
    const said = await orderAll(tab, orders)
    expect(orders.map((o, i) => [o.do, said[i]])).toEqual(orders.map((o) => [o.do, expect.stringMatching(/^blocked/)]))
    // `connect-src` is for these too, but an answer without an end is not handed on.
    expect(new Set(heard())).toEqual(new Set([`GET ${weather}/events`]))
    await orderAll(
      tab,
      ['popup', 'frame', 'beacon', 'hint'].map((what) => ({ do: what, url: at(`/${what}`) })),
    )
    await order(tab, { do: 'form', url: at('/form') })
    await start(tab, { do: 'go', url: at('/go') })
    await Bun.sleep(500)
    // A picture that is loaded ahead is a picture.
    expect(new Set(heard())).toEqual(new Set([`GET ${weather}/events`, `GET ${weather}/hint?preload`]))
  })

  test('an answer larger than there is room for is not given, and the next one is', async ({ open, order }) => {
    const tab = await open()
    expect(await order(tab, { do: 'fetch', url: `https://${weather}/big` })).toBe('blocked')
    expect(await order(tab, { do: 'fetch', url: `https://${weather}/now` })).toContain('got 200')
  })

  test('a preview only asks, and the live version may also send', async ({ sites, open, order, heard }) => {
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":"中文"}' }
    const url = `https://${weather}/now`
    expect(await order(await open(), { do: 'fetch', url, init })).toBe('blocked')
    expect(heard()).toEqual([])
    expect(await order(await open('live'), { do: 'fetch', url, init })).toBe('got 200 {"rain":3}')
    const sent = sites.heard.find((h) => h.method === 'POST')
    expect([sent?.body, sent?.headers['content-type']]).toEqual(['{"a":"中文"}', 'application/json'])
  })

  test('nothing leaves while the agent is paused or a person has the tab, and it goes on afterwards', async (made) => {
    const { sites, open, order, control, heard } = made
    const tab = await open()
    const url = `https://${weather}/now`
    await order(tab, { do: 'every', url, ms: 100 })
    for (const [stop, go] of [
      ['pause', 'resume'],
      ['take', 'give_back'],
    ] as const) {
      await control(stop)
      await Bun.sleep(300)
      sites.heard.length = 0
      await Bun.sleep(500)
      expect([stop, heard()]).toEqual([stop, []])
      await control(go)
    }
    expect(await order(tab, { do: 'fetch', url })).toContain('got 200')
    expect(await order(tab, { do: 'own', url: '_aina/me' })).toBe('got 200')
  })

  test('a tab is a phone until it is said to be a computer again, also after a person had it', async (made) => {
    const { browse, open, read, order, control } = made
    const tab = await open()
    const media = async () => JSON.parse(await order(tab, { do: 'media', url: '' }))
    const picture = async () => {
      const { width, height } =
        imageSizeOf((await browse<{ picture: Picture }>('screenshot', { tab })).picture.bytes) ?? {}
      return [width, height]
    }
    const desktop = { width: 1280, narrow: false, hover: true, coarse: false, dots: 1, by: 'mouse' }
    const phone = { width: 390, screen: 390, narrow: true, hover: false, coarse: true, dots: 1, touch: 5, by: 'mouse' }
    const resize = (size: string) => browse<{ tab: { size: string } }>('act', { tab, action: 'resize', size })
    expect(await media()).toMatchObject(desktop)
    expect((await read(tab)).size).toBe('desktop')
    expect(await picture()).toEqual([1280, 800])
    expect(JSON.stringify(await resize('phone'))).toContain('"size":"phone"')
    expect(await media()).toMatchObject(phone)
    expect((await read(tab)).size).toBe('phone')
    expect(await picture()).toEqual([390, 844])
    await control('take')
    await control('give_back')
    expect(await media()).toMatchObject(phone)
    await resize('desktop')
    // Where there is no mouse, as in a container, Chromium says so again of a page that was a phone.
    const { hover: _, ...again } = desktop
    expect(await media()).toMatchObject(again)
  })
})
