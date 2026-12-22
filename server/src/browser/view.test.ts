/** What the frame around a page is told, and what it asks, with a real Chromium and local websites. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { startWebsites, type Websites } from '../testing/websites'
import { iconBytes, iconLimits, pngOf, readyToPaint } from './image'
import { findChromium } from './launch'
import { createLink, type Link } from './link'
import type { Events, HumanInput, TabInfo } from './protocol'
import { troubleFrom } from './trouble'

setDefaultTimeout(30_000)

test('what the proxy knows of a page that did not open comes before what Chromium says', () => {
  const why = (turnedAway: Parameters<typeof troubleFrom>[1], code: string) =>
    troubleFrom('https://a.test/', turnedAway, code)
  expect(why('no_name', 'ERR_TUNNEL_CONNECTION_FAILED')).toEqual({ kind: 'no_name', url: 'https://a.test/', code: '' })
  expect(why('not_opened', '').kind).toBe('closed_address')
  const codes = ['ERR_NAME_NOT_RESOLVED', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_TIMED_OUT', 'ERR_CERT_DATE_INVALID']
  expect(codes.map((c) => why(null, c).kind)).toEqual(['no_name', 'no_answer', 'timeout', 'certificate'])
  expect(why(null, 'ERR_SSL_PROTOCOL_ERROR').kind).toBe('secure')
  expect(why(null, `ERR_${'A'.repeat(9000)}`)).toMatchObject({
    kind: 'other',
    code: expect.stringMatching(/^.{1,60}$/),
  })
})

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)

/** Pages this file needs, and a server that answers only when it is told to. */
function startOddSite(secretPort: number) {
  const hits: { path: string; cookie: string | null }[] = []
  const red = Buffer.alloc(iconBytes, Buffer.from([255, 0, 0, 255]))
  const image = (body: Uint8Array | string, type = 'image/png') =>
    new Response(body, { headers: { 'content-type': type } })
  const page = (title: string, head: string, body = '') =>
    new Response(`<!doctype html><meta charset="utf-8"><title>${title}</title>${head}<body>${body}`, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'who=mei' },
    })
  const icon = (href: string) => page('圖示', `<link rel="icon" href="${href}">`)
  const svg = (inside: string) =>
    image(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inside}</svg>`, 'image/svg+xml')
  const endless = () =>
    image(
      new ReadableStream({
        async pull(c) {
          c.enqueue(new Uint8Array(65_536))
          await Bun.sleep(20)
        },
      }) as unknown as string,
    )
  const made: Readonly<Record<string, () => Response | Promise<Response>>> = {
    '/slow': async () => {
      await Bun.sleep(60_000)
      return page('慢', '')
    },
    '/icon-png': () => icon('/i/ok.png'),
    '/icon-svg': () => icon('/i/ok.svg'),
    '/icon-script': () => icon('/i/script.svg'),
    '/icon-html': () => icon('/i/page.png'),
    '/icon-huge': () => icon('/i/huge.png'),
    '/icon-endless': () => icon('/i/endless.png'),
    '/icon-inside': () => icon(`http://127.0.0.1:${secretPort}/icon.png`),
    '/icon-sent-inside': () => icon('/i/away.png'),
    '/i/ok.png': () => image(pngOf(red)),
    '/i/ok.svg': () => svg('<rect width="10" height="10" fill="#00f"/>'),
    '/i/script.svg': () => svg('<script>fetch("/ran")</script><rect width="10" height="10"/>'),
    '/i/page.png': () => image('<!doctype html><script>fetch("/ran")</script>'),
    '/i/huge.png': () => {
      const png = Buffer.from(pngOf(red))
      png.writeUInt32BE(iconLimits.side * 40, 16)
      return image(png)
    },
    '/i/endless.png': endless,
    '/i/away.png': () => Response.redirect(`http://127.0.0.1:${secretPort}/icon.png`, 302),
    '/long': () =>
      page(
        'x'.repeat(3_000_000),
        '',
        `<a id="a" style="position:fixed;inset:0" href="http://localhost/${'y'.repeat(3_000_000)}">長</a>`,
      ),
    '/turned': () => page('正常\u202egpj.exe\n第二行', ''),
    '/hover': () =>
      page(
        '游標',
        '<style>body{margin:0}body>*{position:absolute;margin:0;width:300px;height:40px;left:0;font:20px/40px sans-serif}</style>',
        `<a style="top:0" href="/menu?a=1">一個連結</a><p style="top:50px">一段普通的文字內容</p><input style="top:100px">
         <div style="top:150px;cursor:url(/i/ok.png), wait"></div><div style="top:200px;cursor:grab"></div>
         <iframe style="top:250px;border:0;height:60px" srcdoc="<style>body{margin:0}</style><a href='https://inner.test/' style='display:block;height:60px'>裡面</a>"></iframe>
         <script>window.seen = [typeof ainaUnder, typeof ainaWatching]; document.title = window.seen.join()</script>`,
      ),
    '/find': () =>
      page(
        '找',
        '',
        `<p>咖<b>啡</b> 好喝</p><p>COFFEE coffee</p><p style="display:none">咖啡</p><p>一咖</p><p>啡二</p><div style="height:3000px"></div><p>咖啡 在下面</p>
         <iframe srcdoc="<p>框裡的咖啡</p>"></iframe><textarea>咖啡</textarea><p id="many">${'蘋果 '.repeat(1500)}</p>`,
      ),
    '/find-trap': () =>
      page('陷阱', '<script>Object.defineProperty(document, "body", { get() { for (;;); } })</script>', '<p>咖啡</p>'),
    '/spin': () =>
      page(
        '改網址',
        '<script>let i=0;setInterval(()=>{for(let k=0;k<50;k++)history.pushState(0,"","/spin/"+(i++))},10)</script>',
      ),
    '/form': () => page('表單', '', '<p>ok</p>'),
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    fetch(req) {
      const { pathname } = new URL(req.url)
      hits.push({ path: pathname, cookie: req.headers.get('cookie') })
      return made[pathname]?.() ?? new Response('nope', { status: 404 })
    },
  })
  return {
    url: `http://localhost:${server.port}`,
    host: `localhost:${server.port}`,
    hits,
    stop: () => server.stop(true),
  }
}

test('a PNG made here has the size and pixels it was given', () => {
  const png = pngOf(Buffer.alloc(iconBytes, 7))
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32])
  expect(png.includes(deflateSync(Buffer.alloc(0)))).toBe(false)
  expect(() => pngOf(Buffer.alloc(iconBytes - 1))).toThrow()
})

test('only plain pictures of a plain size are opened at all', () => {
  const type = (b: Buffer | string) => readyToPaint(Buffer.from(b))?.type ?? null
  const svg = (inside: string, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${more}>${inside}</svg>`
  const png = pngOf(Buffer.alloc(iconBytes))
  expect(type(png)).toBe('png')
  const wide = Buffer.from(png)
  wide.writeUInt32BE(40_000, 16)
  expect(type(wide)).toBeNull()
  // One that says it is small, with a large one inside.
  const ico = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0]), Buffer.alloc(8), wide])
  ico.writeUInt32LE(22, 18)
  expect(type(ico)).toBeNull()
  png.copy(ico, 22)
  expect(type(ico)).toBe('ico')

  expect(type(svg('<g><path d="M0 0h9"/></g>'))).toBe('svg')
  expect(
    type(`<?xml version="1.0"?><!-- a --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">${svg('<path/>')}`),
  ).toBe('svg')
  // Forty of these, each drawing the one before it twice, keep Chromium busy for good.
  const twice = Array.from({ length: 40 }, (_, i) => `<g id="a${i + 1}"><use href="#a${i}"/><use href="#a${i}"/></g>`)
  const refused = [
    svg(twice.join('')),
    svg('<x:use xmlns:x="http://www.w3.org/2000/svg"/>'),
    svg('<script>1</script>'),
    svg('<foreignObject><iframe/></foreignObject>'),
    svg('<image href="http://10.0.0.1/"/>'),
    svg('<style>*{filter:blur(9px)}</style>'),
    svg('<path style="filter:blur(9px)"/>'),
    svg('<path filter="url(#f)"/>'),
    svg('<path/>', 'onload="1"'),
    svg('<pattern/>'),
    `<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]>${svg('<title>&b;</title>')}`,
    svg(`<path d="${'M0 0h9'.repeat(5_000)}"/>`),
    '<!doctype html><svg></svg><p>12345678',
    'a'.repeat(iconLimits.bytes + 1),
  ]
  for (const s of refused) expect([s.slice(0, 120), type(s)]).toEqual([s.slice(0, 120), null])
})

describe.skipIf(!exe)('around the page', () => {
  let sites: Websites
  let odd: ReturnType<typeof startOddSite>
  let link: Link
  let dir: string
  const events: { name: string; value: unknown }[] = []
  const profile = 'u_one/p_one'
  /** May be reached, and nothing is there. */
  const nobody = 'localhost:47111'
  const folder = () => join(dir, 'users', 'u_one', 'browser', 'p_one')

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'aina-view-test-'))
    sites = startWebsites()
    odd = startOddSite(sites.secret.port)
    link = createLink(
      {
        socket: null,
        ownSocket: join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock'),
        users: join(dir, 'users'),
        origins: 'https://aina.test',
        env: {
          ...process.env,
          NO_PROXY: '*',
          AINA_BROWSER_ALLOW_PRIVATE: [...sites.allow, odd.host, nobody].join(','),
        },
      },
      (e) => events.push({ name: e.event, value: e.value }),
    )
  })
  afterAll(async () => {
    await link.stop()
    await sites.stop()
    odd.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  const visit = async (url: string | null, tab: string | null = null, lane = 'owner') =>
    (await link.ask('visit', { profile, lane, tab, url: url?.startsWith('/') ? odd.url + url : url })).value
  const tabs = async () => (await link.ask('tabs', { profile })).value.tabs
  const tabNow = async (id: string) => (await tabs()).find((t) => t.id === id)
  const until = async (id: string, what: (t: TabInfo) => boolean, ms = 10_000): Promise<TabInfo> => {
    const end = Date.now() + ms
    for (;;) {
      const t = await tabNow(id)
      if (t && what(t)) return t
      if (Date.now() > end) throw new Error(`still ${JSON.stringify(t).slice(0, 600)}`)
      await Bun.sleep(25)
    }
  }
  const loaded = (t: TabInfo) => !t.loading && (t.title !== '' || t.trouble !== null)
  const human = (tab: string, input: HumanInput) => link.ask('input', { profile, tab, input })
  const close = (tab: string) => link.ask('close_tab', { profile, lane: null, tab })
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => 'none',
      (e: { code?: string }) => e.code ?? String(e),
    )

  test('a new tab is there without starting a browser, and an address is gone to without waiting for it', async () => {
    const empty = await visit(null)
    expect(empty).toMatchObject({ lane: 'owner', url: '', title: '', loading: false, trouble: null })
    expect((await link.ask('tabs', { profile })).value.running).toBe(false)

    const slow = await visit('/slow', empty.id)
    expect(slow).toMatchObject({ id: empty.id, url: `${odd.url}/slow`, loading: true })
    await human(empty.id, { type: 'go', to: 'stop' })
    await until(empty.id, (t) => !t.loading)

    // Another address while the first is still on its way: only the last counts.
    await visit('/slow', empty.id)
    await visit(`${sites.url}/menu`, empty.id)
    const there = await until(empty.id, (t) => !t.loading && t.title === '菜單')
    expect(there).toMatchObject({ url: `${sites.url}/menu`, trouble: null, back: false })
    await visit(`${sites.url}/`, empty.id)
    expect(await until(empty.id, (t) => !t.loading && t.title === '小島咖啡' && t.back)).toMatchObject({
      forward: false,
    })
    await human(empty.id, { type: 'go', to: 'back' })
    await until(empty.id, (t) => t.title === '菜單' && t.forward && !t.back)
    await close(empty.id)
  })

  test('says why a page did not open, and tries again', async () => {
    const cases = [
      [`http://127.0.0.1:${sites.secret.port}/x`, 'refused_address'],
      [`http://${nobody}/`, 'no_answer'],
    ] as const
    const t = await visit(null)
    for (const [url, kind] of cases) {
      await visit(url, t.id)
      expect((await until(t.id, (x) => x.trouble !== null)).trouble).toMatchObject({ kind, url })
    }
    expect(sites.secret.hits).toEqual([])
    await close(t.id)
  })

  const iconOf = async (path: string) => {
    const t = await visit(path)
    await until(t.id, loaded)
    // Told a moment after the page has loaded, or never.
    const { icon } = await until(t.id, (x) => x.icon !== null, 3_000).catch(() => ({ icon: null }))
    await close(t.id)
    return icon
  }
  const picture = async (icon: string) => (await link.ask('icon', { profile, icon })).body

  test('an icon is fetched and drawn anew, whatever the site sent', async () => {
    for (const path of ['/icon-png', '/icon-svg']) {
      const icon = await iconOf(path)
      expect(icon).toMatch(/^[0-9a-f]{24}$/)
      const png = await picture(icon ?? '')
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32])
    }
    expect(readdirSync(join(folder(), 'aina-icons'))).toHaveLength(2)
    // Nothing of the person's goes along. Chromium asks for them as well, for itself, with their cookies.
    for (const path of ['/i/ok.png', '/i/ok.svg']) {
      expect(odd.hits.filter((h) => h.path === path).map((h) => h.cookie)).toContain(null)
    }
    for (const key of ['../aina-cookies', '../../../../x', 'f'.repeat(24), '']) {
      expect((await picture(key)).length).toBe(0)
    }
  })

  test('an icon never leads inside the network and never runs', async () => {
    const paths = ['inside', 'sent-inside', 'script', 'html', 'huge', 'endless']
    for (const path of paths) expect([path, await iconOf(`/icon-${path}`)]).toEqual([path, null])
    expect(sites.secret.hits).toEqual([])
    expect(odd.hits.some((h) => h.path === '/ran')).toBe(false)
    expect(await iconOf('/icon-png')).not.toBeNull()
  })

  test('what a page says is cut to a length and to one line before it is told', async () => {
    const t = await visit('/long')
    await until(t.id, (x) => !x.loading && x.title === 'x'.repeat(300))
    await link.ask('watch', { profile, tab: t.id })
    await link.ask('resize', { profile, tab: t.id, size: { width: 800, height: 600, touch: false, sharp: false } })
    await under(t.id, 100, 100, 'pointer', `http://localhost/${'y'.repeat(2000 - 17)}`)
    await close(t.id)

    const turned = await visit('/turned')
    await until(turned.id, (x) => x.title === '正常 gpj.exe 第二行')
    await close(turned.id)
    const long = `${odd.url}/form?${'z'.repeat(1_000_000)}`
    const far = await visit(long)
    expect(far.url).toHaveLength(4000)
    await until(far.id, (x) => !x.loading)
    expect((await tabNow(far.id))?.url.length).toBeLessThanOrEqual(4000)
    await Bun.sleep(200)
    expect(readFileSync(join(folder(), 'aina-tabs.json')).length).toBeLessThan(200_000)
    await close(far.id)
  })

  test('a page that changes its address without end is told of now and then', async () => {
    const t = await visit('/spin')
    await until(t.id, loaded)
    const before = events.length
    await Bun.sleep(1_000)
    expect(events.length - before).toBeLessThan(15)
    await close(t.id)
  })

  const move = (tab: string, x: number, y: number) =>
    human(tab, {
      type: 'pointer',
      kind: 'move',
      x,
      y,
      button: 'none',
      buttons: 0,
      clicks: 0,
      modifiers: 0,
      dx: 0,
      dy: 0,
    })
  /** Moves there and waits until that is what is said last. */
  const under = async (tab: string, x: number, y: number, cursor: string, to: string | null) => {
    const from = events.length
    await move(tab, x, y)
    const end = Date.now() + 3_000
    for (;;) {
      const said = events.slice(from).findLast((e) => e.name === 'under')?.value as Events['under'] | undefined
      if (said?.cursor === cursor && said.link === to) return
      if (Date.now() > end) throw new Error(`under ${x},${y}: ${JSON.stringify(said).slice(0, 300)}`)
      await Bun.sleep(20)
    }
  }

  test('says what the pointer is over, unseen by the page, and only for the person', async () => {
    const t = await visit('/hover')
    await until(t.id, (x) => !x.loading && x.title === 'undefined,undefined')
    await link.ask('watch', { profile, tab: t.id })
    const at = (y: number, cursor: string, to: string | null) => under(t.id, 30, y, cursor, to)
    await at(20, 'pointer', `${odd.url}/menu?a=1`)
    await at(70, 'text', null)
    await at(400, 'default', null)
    await at(120, 'text', null)
    // The page's own drawing is not used, only the shape it names after it.
    await at(170, 'wait', null)
    await at(220, 'grab', null)
    await at(280, 'pointer', 'https://inner.test/')
    await at(170, 'wait', null)
    await close(t.id)

    const theirs = (
      await link.ask('navigate', { profile, lane: 'a_one', tab: null, url: `${odd.url}/hover`, person: false })
    ).value
    await link.ask('watch', { profile, tab: theirs.id })
    const from = events.length
    await move(theirs.id, 30, 20)
    await Bun.sleep(300)
    expect(events.slice(from).some((e) => e.name === 'under')).toBe(false)
    expect(await failure(visit('/form', theirs.id, 'a_one'))).toBe('interrupted')
    expect((await link.ask('find', { profile, tab: theirs.id, text: '連結', step: 'first' })).value.count).toBe(0)
    await close(theirs.id)
  })

  test('finds text across elements, blocks and frames', async () => {
    const t = await visit('/find')
    await until(t.id, loaded)
    const find = async (text: string, step: 'first' | 'next' | 'previous' | 'stop' = 'first') =>
      (await link.ask('find', { profile, tab: t.id, text, step })).value
    expect(await find('咖啡')).toEqual({ at: 1, count: 3 })
    expect(await find('咖啡', 'next')).toEqual({ at: 2, count: 3 })
    expect(await find('咖啡', 'next')).toEqual({ at: 3, count: 3 })
    expect(await find('咖啡', 'next')).toEqual({ at: 1, count: 3 })
    expect(await find('咖啡', 'previous')).toEqual({ at: 3, count: 3 })
    expect(await find('coffee')).toEqual({ at: 1, count: 2 })
    expect(await find('啡 好')).toMatchObject({ count: 1 })
    expect(await find('蘋果')).toEqual({ at: 1, count: 1000 })
    for (const odd of ['.*', '(', '[a', '\\', '`$1`', '   ', '']) expect(await find(odd)).toEqual({ at: 0, count: 0 })
    await find('咖啡')
    await find('', 'stop')
    // The one it stopped at stays selected.
    expect((await link.ask('selection', { profile, tab: t.id })).value.text).toBe('咖啡')
    await close(t.id)

    const trap = await visit('/find-trap')
    await until(trap.id, (x) => x.title === '陷阱')
    const begun = Date.now()
    await link.ask('find', { profile, tab: trap.id, text: '咖啡', step: 'first' }).catch(() => null)
    expect(Date.now() - begun).toBeLessThan(8_000)
    await close(trap.id)
  })

  test('a site keeps the size the person chose for it, and an agent’s page keeps its own', async () => {
    const t = await visit('/form')
    await until(t.id, loaded)
    await link.ask('watch', { profile, tab: t.id })
    const size = { width: 1000, height: 600, touch: false, sharp: false }
    await link.ask('resize', { profile, tab: t.id, size })
    const seen = async (width: number) => {
      const from = events.length
      const end = Date.now() + 5_000
      for (;;) {
        const f = events.slice(from).findLast((e) => e.name === 'frame')?.value as Events['frame'] | undefined
        if (f?.width === width) return
        if (Date.now() > end) throw new Error(`no picture ${width} wide`)
        await Bun.sleep(25)
      }
    }
    const [bigger] = await Promise.all([seen(500), link.ask('zoom', { profile, tab: t.id, zoom: 2 })])
    expect(bigger).toBeUndefined()
    expect((await tabNow(t.id))?.zoom).toBe(2)
    await link.ask('zoom', { profile, tab: t.id, zoom: 7 })
    expect((await tabNow(t.id))?.zoom).toBe(2)
    await visit('about:blank', t.id).catch(() => undefined)
    const other = await visit(`${sites.other}/menu`)
    await until(other.id, loaded)
    expect((await tabNow(other.id))?.zoom).toBe(1)
    const theirs = (
      await link.ask('navigate', { profile, lane: 'a_one', tab: null, url: `${odd.url}/form`, person: false })
    ).value
    expect(theirs.zoom).toBe(1)
    expect(await failure(link.ask('zoom', { profile, tab: theirs.id, zoom: 2 }))).toBe('no_tab')
    for (const x of [t, other, theirs]) await close(x.id)
  })

  test('a tab opened from another says so, and never one of somebody else’s', async () => {
    const make = async (lane: string, beside: string | null) =>
      (await link.ask('visit', { profile, lane, tab: null, url: null, beside })).value
    const first = await make('owner', null)
    const second = await make('owner', first.id)
    expect([first.opener, second.opener]).toEqual([null, first.id])
    const { value: theirs } = await link.ask('navigate', {
      profile,
      lane: 'a_one',
      tab: null,
      url: `${odd.url}/form`,
      person: false,
    })
    const third = await make('owner', theirs.id)
    expect(third.opener).toBeNull()
    for (const x of [first, second, theirs, third]) await close(x.id)
  })

  test('clearing the browser leaves no icon and no size behind', async () => {
    expect(existsSync(join(folder(), 'aina-icons'))).toBe(true)
    expect(existsSync(join(folder(), 'aina-zooms.json'))).toBe(true)
    await link.ask('wipe', { profile })
    await Bun.sleep(300)
    expect(readdirSync(folder())).toEqual([])
    expect(await tabs()).toEqual([])
    const t = await visit('/form')
    expect((await until(t.id, loaded)).zoom).toBe(1)
    await close(t.id)
  })
})
