/** What the frame around a page is told, and what it asks, with a real Chromium and local websites. */
import { describe, expect, test as quick } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { sideBySide } from '../testing/side-by-side'
import { startWebsites } from '../testing/websites'
import { eased } from './hover'
import { iconBytes, iconLimits, pngOf, readyToPaint } from './image'
import { findChromium } from './launch'
import { createLink } from './link'
import type { Events, HumanInput, TabInfo } from './protocol'
import { troubleFrom } from './trouble'

quick('what the proxy knows of a page that did not open comes before what Chromium says', () => {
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

quick('of many things said at once only the first and the last are told', async () => {
  const told: string[] = []
  const say = eased<object, string>(50, (_, what) => told.push(what))
  const [one, other] = [{}, {}]
  for (let i = 0; i < 1000; i++) say(one, `one ${i}`)
  say(other, 'other')
  expect(told).toEqual(['one 0', 'other'])
  await Bun.sleep(200)
  expect(told).toEqual(['one 0', 'other', 'one 999'])
  say(one, 'later')
  expect(told.at(-1)).toBe('later')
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
  /** Answers of `/held/…`, by path, until they are let go. */
  const held = new Map<string, () => void>()
  let agains = 0
  let lasts = 0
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
    '/icon-long': () => icon(`/i/ok.png?${'x'.repeat(5_000)}`),
    '/icon-long-data': () => icon(`data:image/png;base64,${pngOf(red).toString('base64')}${'A'.repeat(40_000)}`),
    '/icon-moves': () =>
      page(
        '改網址',
        '<link rel="icon" href="/i/late.png"><script>let i=0;setInterval(()=>history.pushState(0,"","/icon-moves/"+(i++)),5)</script>',
      ),
    // Never there for long, and asks each time for icons that never come.
    '/again': () => {
      const n = ++agains
      const links = [1, 2, 3].map((i) => `<link rel="icon" sizes="32x32" href="/i/never.png?${n}-${i}">`)
      return page(
        '又來了',
        links.join(''),
        '<script>onload=()=>setTimeout(()=>location.replace("/again?"+Math.random()),60)</script>',
      )
    },
    '/icon-after': () => icon('/i/ok.png?after'),
    // Another icon each time, so it is always fetched.
    '/icon-last': () => icon(`/i/ok.png?last${++lasts}`),
    '/i/late.png': async () => {
      await Bun.sleep(400)
      return image(pngOf(red))
    },
    '/i/never.png': async () => {
      await Bun.sleep(60_000)
      return image('')
    },
    '/nothing': () => new Response(null, { status: 204 }),
    '/file': () => new Response('a,b', { headers: { 'content-disposition': 'attachment; filename="a.csv"' } }),
    '/away': () => Response.redirect('/first', 302),
    '/to-a-file': () => Response.redirect('file:///etc/hosts', 302),
    '/first': () => page('第一頁', ''),
    '/second': async () => {
      await Bun.sleep(300)
      return page('第二頁', '')
    },
    '/moves-made-up': () =>
      page(
        '假的',
        '<style>body{margin:0}iframe{position:absolute;top:100px}</style>',
        `<a href="/menu" style="position:absolute;inset:0 0 auto;height:40px">真的</a>${`<iframe srcdoc="<a id=a>x</a><script>let n=0;setInterval(()=>{a.href='http://made.up/'+n++;for(const k of ['mousemove','mouseover','mouseout'])a.dispatchEvent(new MouseEvent(k,{bubbles:true,composed:true}))},30)</script>"></iframe>`.repeat(30)}`,
      ),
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
    async fetch(req) {
      const { pathname } = new URL(req.url)
      hits.push({ path: pathname, cookie: req.headers.get('cookie') })
      if (pathname.startsWith('/held/')) {
        await new Promise<void>((go) => held.set(pathname, go))
        return page(pathname, '')
      }
      return made[pathname]?.() ?? new Response('nope', { status: 404 })
    },
  })
  return {
    url: `http://localhost:${server.port}`,
    host: `localhost:${server.port}`,
    hits,
    held,
    stop: () => server.stop(true),
  }
}

quick('a PNG made here has the size and pixels it was given', () => {
  const png = pngOf(Buffer.alloc(iconBytes, 7))
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32])
  expect(png.includes(deflateSync(Buffer.alloc(0)))).toBe(false)
  expect(() => pngOf(Buffer.alloc(iconBytes - 1))).toThrow()
})

quick('only plain pictures of a plain size are opened at all', () => {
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

/** The width and height a JPEG says it has. */
const sizeOf = (jpeg: Buffer) => {
  for (let i = 2; i + 9 < jpeg.length; i += 2 + jpeg.readUInt16BE(i + 2)) {
    const marker = jpeg[i + 1] ?? 0
    if (marker >= 0xc0 && marker <= 0xc2) return { width: jpeg.readUInt16BE(i + 7), height: jpeg.readUInt16BE(i + 5) }
  }
  return null
}

/** A browser program, the websites it opens and the person's side of it. */
function setUp() {
  const dir = mkdtempSync(join(tmpdir(), 'aina-view-test-'))
  const sites = startWebsites()
  const odd = startOddSite(sites.secret.port)
  const events: { name: string; value: unknown; body: Buffer }[] = []
  const profile = 'u_one/p_one'
  /** The pages of an app, as aina answers a tab that tries it out. One that is not here gets no answer. */
  const app = { base: 'https://aina.test/app/a/preview/5/', pages: new Map<string, string>() }
  const answerApp = ({ ask, request }: Events['app_request']) => {
    const page = app.pages.get(request.path)
    const head = page === undefined ? null : { status: 200, headers: [['content-type', 'text/html']] as const }
    void link.ask('app_answer', { profile, ask, head }, Buffer.from(page ?? ''))
  }
  /** May be reached, and nothing is there. */
  const nobody = 'localhost:47111'
  const folder = () => join(dir, 'users', 'u_one', 'browser', 'p_one')

  const link = createLink(
    {
      socket: null,
      ownSocket: join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock'),
      users: join(dir, 'users'),
      told: () => ({ set: {}, origins: 'https://aina.test' }),
      env: {
        ...process.env,
        NO_PROXY: '*',
        AINA_BROWSER_ALLOW_PRIVATE: [...sites.allow, odd.host, nobody].join(','),
      },
    },
    (e, body) => {
      events.push({ name: e.event, value: e.value, body })
      if (e.event === 'app_request') answerApp(e.value)
    },
  )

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

  /** Every process of its Chromium. */
  const below = () => {
    const all = Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,command=']).stdout.toString().split('\n')
    const rows = all.map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m !== null)
    const found = new Set(
      rows.flatMap(([, pid, , command]) => (pid && command?.includes(`--user-data-dir=${dir}`) ? pid : [])),
    )
    for (let n = 0; n !== found.size; ) {
      n = found.size
      for (const [, pid, parent] of rows) if (pid && parent && found.has(parent)) found.add(pid)
    }
    return rows.filter(([, pid]) => pid && found.has(pid))
  }

  const signalPages = (signal: 'SIGSTOP' | 'SIGCONT' | 'SIGKILL') => {
    for (const [, pid, , command] of below()) {
      if (!command?.includes('--type=renderer')) continue
      try {
        process.kill(Number(pid), signal)
      } catch {
        // It ended since the list was made.
      }
    }
  }
  const letGo = (path: string) => {
    odd.held.get(path)?.()
    odd.held.delete(path)
  }
  /** The page was asked for, and waits. */
  const asked = async (path: string) => {
    for (const end = Date.now() + 10_000; !odd.held.has(path); await Bun.sleep(10))
      if (Date.now() > end) throw new Error(`${path} was never asked for`)
  }
  /**
   * Lets the held page answer while no page can move, so Chromium has said it goes there and the page itself
   * is not there yet: usually too short to see. `meanwhile` happens then.
   */
  const between = async (path: string, meanwhile: () => Promise<unknown>) => {
    await asked(path)
    try {
      signalPages('SIGSTOP')
      letGo(path)
      await Bun.sleep(300)
      await meanwhile()
    } finally {
      signalPages('SIGCONT')
    }
  }
  /** Sends the tab there, and gives every address it is said to be at from then on, while the work goes on. */
  const addressesFrom = async (id: string, path: string, work: () => Promise<unknown>) => {
    const seen = new Set<string>()
    const see = (all: readonly TabInfo[]) => {
      for (const t of all) if (t.id === id) seen.add(t.url.replace(odd.url, ''))
    }
    await visit(path, id)
    const from = events.length
    let goesOn = true
    const looks = (async () => {
      for (; goesOn; await Bun.sleep(1)) see(await tabs())
    })()
    await work().finally(() => {
      goesOn = false
    })
    await looks
    for (const e of events.slice(from)) if (e.name === 'tabs') see((e.value as Events['tabs']).tabs)
    return [...seen]
  }
  const there = (id: string, title: string) => until(id, (x) => !x.loading && x.title === title)

  const iconOf = async (path: string) => {
    const t = await visit(path)
    await until(t.id, loaded)
    // Told a moment after the page has loaded, or never.
    const { icon } = await until(t.id, (x) => x.icon !== null, 3_000).catch(() => ({ icon: null }))
    await close(t.id)
    return icon
  }
  const picture = async (icon: string) => (await link.ask('icon', { profile, icon })).body

  /** Icons are fetched in turn: once one asked for after theirs is there, theirs would be as well. */
  const expectNoIcon = async (paths: string[]) => {
    const opened: { path: string; id: string }[] = []
    for (const path of paths) {
      const { id } = await visit(path)
      opened.push({ path, id })
      await until(id, loaded)
    }
    expect(await iconOf('/icon-last')).not.toBeNull()
    for (const { path, id } of opened) {
      expect([path, (await tabNow(id))?.icon]).toEqual([path, null])
      await close(id)
    }
  }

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

  const tidy = async () => {
    for (const lane of ['owner', 'a_one', 'agent:one']) await link.ask('close_lane', { profile, lane })
    events.length = 0
    odd.hits.length = 0
  }
  const end = async () => {
    await link.stop()
    await sites.stop()
    odd.stop()
    rmSync(dir, { recursive: true, force: true })
  }
  return {
    ...{ sites, odd, link, events, profile, app, nobody, folder, tidy, end },
    ...{ visit, tabs, tabNow, until, loaded, human, close, failure, there },
    ...{ below, signalPages, letGo, asked, between, addressesFrom },
    ...{ iconOf, picture, expectNoIcon, under, move },
  }
}

describe.skipIf(!exe)('around the page', () => {
  const { test, beforeRelease } = sideBySide(setUp)

  test('a new tab is there without starting a browser, and an address is gone to without waiting for it', async ({
    sites,
    odd,
    link,
    profile,
    visit,
    until,
    human,
    close,
  }) => {
    await link.ask('sleep', { profile })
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

  test('says why a page did not open, and tries again', async ({ sites, nobody, visit, until, close }) => {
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

  test('an app an agent tries out is shown though the proxy turns its address away, and says so when it fails', async ({
    link,
    profile,
    app,
    until,
    close,
    failure,
  }) => {
    const { base, pages } = app
    const { pathname, host } = new URL(base)
    // It goes on once the proxy has refused it something, so the next page always comes right after that.
    const refusedFirst = `<title>one</title><script>new WebSocket('wss://${host}/').onerror = () => location.replace('two')</script>`
    pages.set(pathname, refusedFirst).set(`${pathname}two`, '<title>two</title>')
    const lane = 'agent:one'
    const open = async (tab: string | null, url: string) =>
      (await link.ask('navigate', { profile, lane, tab, url, app: { base, ticket: 't', readOnly: true } })).value
    const { id } = await open(null, base)
    expect(await until(id, (t) => !t.loading && t.title === 'two')).toMatchObject({ url: `${base}two`, trouble: null })

    expect(await failure(open(id, `${base}gone`))).toBe('unreachable')
    expect((await until(id, (t) => t.trouble !== null)).trouble).toEqual({
      kind: 'other',
      url: `${base}gone`,
      code: 'ERR_BLOCKED_BY_CLIENT',
    })
    await close(id)
  })

  const sentWhileAsleep = async (made: ReturnType<typeof setUp>, waits: readonly number[]) => {
    const { odd, link, profile, visit, until, loaded, close } = made
    const t = await visit('/first')
    await until(t.id, loaded)
    for (const ms of waits) {
      await link.ask('sleep', { profile })
      odd.hits.length = 0
      const sent = visit('/second', t.id)
      await Bun.sleep(ms)
      await Promise.all([sent, link.ask('watch', { profile, tab: t.id })])
      // The title is asked for once it has loaded.
      expect((await until(t.id, (x) => loaded(x) && x.title === '第二頁')).url).toBe(`${odd.url}/second`)
      await Bun.sleep(300)
      expect(odd.hits.map((h) => h.path)).not.toContain('/first')
      await link.ask('unwatch', { profile, tab: t.id })
      await visit('/first', t.id)
      await until(t.id, (x) => loaded(x) && x.title === '第一頁')
    }
    await close(t.id)
  }
  test('a sleeping tab opens where it is sent, not where it was, though it is looked at meanwhile', (made) =>
    sentWhileAsleep(made, [50]))
  beforeRelease('and so it does however soon or late it is looked at', (made) => sentWhileAsleep(made, [0, 200]))

  test('a tab is at the address it was sent to from then on, not where it was, until the page is there', async ({
    visit,
    until,
    close,
    between,
    addressesFrom,
    there,
  }) => {
    const { id } = await visit('/nothing')
    expect(await until(id, (x) => !x.loading)).toMatchObject({ url: '', trouble: null })
    const seen = (path: string) =>
      addressesFrom(id, path, async () => {
        await between(path, () => Bun.sleep(100))
        await there(id, path)
      })
    // From a tab that was nowhere yet, and from a page.
    expect([await seen('/held/one'), await seen('/held/two')]).toEqual([['/held/one'], ['/held/two']])
    await close(id)
  })

  test('sent on just before a page is there, a tab stays at the last address when that page comes after all', async ({
    odd,
    link,
    profile,
    visit,
    tabNow,
    until,
    loaded,
    close,
    letGo,
    asked,
    between,
    addressesFrom,
    there,
  }) => {
    const { id } = await visit('/first')
    await until(id, loaded)
    const sentOn = async (from: string, to: string) => {
      let seen: Promise<readonly string[]> = Promise.resolve([])
      await between(from, async () => {
        seen = addressesFrom(id, to, async () => {
          // The first has come, and then the second is asked for.
          await asked(to)
          await Bun.sleep(300)
          expect(await tabNow(id)).toMatchObject({ url: odd.url + to, loading: true })
          letGo(to)
          await there(id, to)
        })
        await Bun.sleep(100)
      })
      expect(await seen).toEqual([to])
    }
    await link.ask('forget_history', { profile, url: null })
    await visit('/held/three', id)
    await sentOn('/held/three', '/held/four')
    // The first was never looked at.
    const { items } = (await link.ask('history', { profile, find: 'held/', before: null })).value
    expect(items.map((v) => v.url.replace(odd.url, ''))).toEqual(['/held/four'])

    // And when it was only waking up where it was.
    await link.ask('sleep', { profile })
    const looks = link.ask('watch', { profile, tab: id })
    await sentOn('/held/four', '/held/five')
    await looks
    await link.ask('unwatch', { profile, tab: id })
    await close(id)
  })

  test('whatever comes of an address, the tab is there until it has come of it, and not on its way for good', async ({
    sites,
    odd,
    nobody,
    visit,
    tabNow,
    until,
    loaded,
    human,
    close,
    addressesFrom,
  }) => {
    const { id } = await visit('/first')
    await until(id, loaded)
    const refused = `http://127.0.0.1:${sites.secret.port}/x`
    const stop = () => human(id, { type: 'go', to: 'stop' })
    const cases: readonly { to: string; ends: string; trouble?: string; meanwhile?: () => Promise<unknown> }[] = [
      { to: '/first#part', ends: '/first#part' },
      { to: '/nothing', ends: '/first#part' },
      { to: '/file', ends: '/first#part' },
      { to: '/slow', ends: '/first#part', meanwhile: stop },
      { to: '/away', ends: '/first' },
      { to: refused, ends: refused, trouble: 'refused_address' },
      { to: '/to-a-file', ends: '/to-a-file', trouble: 'other' },
      { to: `http://${nobody}/`, ends: `http://${nobody}/`, trouble: 'no_answer' },
      { to: '/first', ends: '/first' },
    ]
    for (const { to, ends, trouble, meanwhile } of cases) {
      const seen = await addressesFrom(id, to, async () => {
        await meanwhile?.()
        await until(id, (x) => !x.loading && (x.trouble !== null) === (trouble !== undefined))
        await Bun.sleep(300)
      })
      expect(seen).toEqual([...new Set([to, ends])])
      const { url, loading, trouble: why } = (await tabNow(id)) ?? {}
      expect([to, url?.replace(odd.url, ''), loading, why?.kind]).toEqual([to, ends, false, trouble])
    }
    await close(id)
  })

  test('a browser that closes or a page that dies just before it is there leaves the tab where it was sent', async ({
    odd,
    link,
    profile,
    visit,
    tabNow,
    until,
    loaded,
    human,
    close,
    signalPages,
    letGo,
    asked,
    between,
    there,
  }) => {
    const { id } = await visit('/first')
    await until(id, loaded)
    await visit('/held/six', id)
    await between('/held/six', () => link.ask('sleep', { profile }))
    expect(await tabNow(id)).toMatchObject({ url: `${odd.url}/held/six`, loading: false, trouble: null })
    // Answered once the page is there.
    const looks = link.ask('watch', { profile, tab: id })
    await asked('/held/six')
    letGo('/held/six')
    await looks
    await there(id, '/held/six')
    await link.ask('unwatch', { profile, tab: id })

    await visit('/held/seven', id)
    await between('/held/seven', async () => signalPages('SIGKILL'))
    const url = `${odd.url}/held/seven`
    expect(await until(id, (x) => x.trouble !== null)).toMatchObject({
      url,
      loading: false,
      trouble: { kind: 'crashed', url },
    })
    await human(id, { type: 'go', to: 'reload' })
    await asked('/held/seven')
    letGo('/held/seven')
    await there(id, '/held/seven')
    await close(id)
  })

  test('a page that crashes says so and opens again, and one crashed with it that drew icons is replaced', async ({
    odd,
    link,
    profile,
    visit,
    until,
    loaded,
    human,
    close,
    below,
  }) => {
    const drawn = await visit('/icon-moves')
    // It changes its own address all the while, which does not make it another page.
    await until(drawn.id, (x) => x.icon !== null)
    await close(drawn.id)
    const t = await visit('/first')
    await until(t.id, loaded)
    for (const [, pid, , command] of below())
      if (command?.includes('--type=renderer')) process.kill(Number(pid), 'SIGKILL')
    const gone = await until(t.id, (x) => x.trouble !== null)
    expect(gone).toMatchObject({ url: `${odd.url}/first`, loading: false, trouble: { kind: 'crashed' } })
    expect((await link.ask('tabs', { profile })).value.running).toBe(true)
    await human(t.id, { type: 'go', to: 'reload' })
    await until(t.id, (x) => x.title === '第一頁' && !x.loading && x.trouble === null)
    await close(t.id)
    const after = await visit('/icon-after')
    await until(after.id, (x) => x.icon !== null, 5_000)
    await close(after.id)
  })

  test('an icon is fetched and drawn anew, whatever the site sent', async ({ odd, folder, iconOf, picture }) => {
    for (const path of ['/icon-png', '/icon-svg']) {
      const icon = await iconOf(path)
      expect(icon).toMatch(/^[0-9a-f]{24}$/)
      const png = await picture(icon ?? '')
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32])
    }
    // Nothing of the person's goes along. Chromium asks for them as well, for itself, with their cookies.
    for (const path of ['/i/ok.png', '/i/ok.svg']) {
      expect(odd.hits.filter((h) => h.path === path).map((h) => h.cookie)).toContain(null)
    }
    // No one can work out what an icon is asked for by, and so ask which sites the person has been to.
    const [guess = '', other = ''] = ['/i/ok.png', '/i/ok.svg'].map((path) =>
      createHash('sha256')
        .update(odd.url + path)
        .digest('hex')
        .slice(0, 24),
    )
    const kept = readdirSync(join(folder(), 'aina-icons'))
    expect(kept).toEqual(expect.arrayContaining([`${guess}.png`, `${other}.png`]))
    for (const key of [guess, '../aina-cookies', '../../../../x', 'f'.repeat(24), '']) {
      expect((await picture(key)).length).toBe(0)
    }
  })

  test('an icon never leads inside the network and never runs', async ({ sites, odd, expectNoIcon }) => {
    await expectNoIcon(['inside', 'sent-inside', 'script', 'html', 'huge', 'endless'].map((path) => `/icon-${path}`))
    // Each was asked for by the one that draws them, which has none of the person's cookies.
    const asked = odd.hits.filter((h) => h.cookie === null).map((h) => h.path)
    expect(asked).toEqual(
      expect.arrayContaining(['/i/away.png', '/i/script.svg', '/i/page.png', '/i/huge.png', '/i/endless.png']),
    )
    expect(sites.secret.hits).toEqual([])
    expect(odd.hits.some((h) => h.path === '/ran')).toBe(false)
  })

  test('the address of an icon has a length', async ({ expectNoIcon }) => {
    await expectNoIcon(['/icon-long', '/icon-long-data'])
  })

  test('a page that loads again and again leaves one request behind, not one each time', async ({
    odd,
    visit,
    until,
    close,
  }) => {
    const asked = () => odd.hits.filter((h) => h.path === '/i/never.png' && h.cookie === null).length
    const loads = () => odd.hits.filter((h) => h.path === '/again').length
    const t = await visit('/again')
    for (const end = Date.now() + 15_000; loads() < 30 && Date.now() < end; ) await Bun.sleep(50)
    expect(loads()).toBeGreaterThanOrEqual(30)
    // It is still at it when another site waits for its turn.
    const other = await visit('/icon-last')
    const before = asked()
    await until(other.id, (x) => x.icon !== null, 20_000)
    expect(asked() - before).toBeLessThanOrEqual(2)
    await close(t.id)
    await close(other.id)
  }, 60_000)

  test('what a page says is cut to a length and to one line before it is told', async ({
    odd,
    link,
    profile,
    folder,
    visit,
    tabNow,
    until,
    close,
    under,
  }) => {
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

  test('a page that changes its address without end is told of now and then', async ({
    events,
    visit,
    until,
    loaded,
    close,
  }) => {
    const t = await visit('/spin')
    await until(t.id, loaded)
    const before = events.length
    await Bun.sleep(1_000)
    expect(events.length - before).toBeLessThan(15)
    await close(t.id)
  })

  test('says what the pointer is over, unseen by the page, and only for the person', async ({
    odd,
    link,
    events,
    profile,
    visit,
    until,
    close,
    failure,
    under,
    move,
  }) => {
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

    const theirs = (await link.ask('navigate', { profile, lane: 'a_one', tab: null, url: `${odd.url}/hover` })).value
    await link.ask('watch', { profile, tab: theirs.id })
    const from = events.length
    await move(theirs.id, 30, 20)
    await Bun.sleep(300)
    expect(events.slice(from).some((e) => e.name === 'under')).toBe(false)
    expect(await failure(visit('/form', theirs.id, 'a_one'))).toBe('interrupted')
    expect((await link.ask('find', { profile, tab: theirs.id, text: '連結', step: 'first' })).value.count).toBe(0)
    await close(theirs.id)
  })

  test('a page cannot make up where the pointer is', async ({
    odd,
    link,
    events,
    profile,
    visit,
    until,
    loaded,
    close,
    under,
  }) => {
    const t = await visit('/moves-made-up')
    await until(t.id, loaded)
    await link.ask('watch', { profile, tab: t.id })
    await under(t.id, 30, 20, 'pointer', `${odd.url}/menu`)
    const from = events.length
    await Bun.sleep(1_000)
    expect(events.slice(from).filter((e) => e.name === 'under')).toEqual([])
    await close(t.id)
  })

  test('what the person looked for is not on the page an agent gets back', async ({ odd, link, profile, close }) => {
    const at = { profile, lane: 'a_one' }
    const { id: tab } = (await link.ask('navigate', { ...at, tab: null, url: `${odd.url}/find` })).value
    const shot = async () => (await link.ask('screenshot', { ...at, tab })).body.toString('base64')
    const before = await shot()
    for (const last of ['first', 'stop'] as const) {
      await link.ask('interrupt', { ...at, human: true })
      const find = (step: 'first' | 'stop') => link.ask('find', { profile, tab, text: 'coffee', step })
      expect((await find('first')).value.count).toBe(2)
      if (last === 'stop') await find('stop')
      const late = link.ask('seal', at)
      expect((await find('first')).value.count).toBe(0)
      await late
      expect([last, (await shot()) === before]).toEqual([last, true])
    }
    await close(tab)
  })

  test('finds text across elements, blocks and frames', async ({ link, profile, visit, until, loaded, close }) => {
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

  test('a page in little room is as wide as its room, and is not pressed into it', async ({
    link,
    events,
    profile,
    visit,
    until,
    loaded,
    close,
  }) => {
    const t = await visit('/form')
    await until(t.id, loaded)
    await link.ask('watch', { profile, tab: t.id })
    for (const [width, height] of [
      [1100, 700],
      [390, 600],
      [320, 400],
      [700, 500],
    ] as const) {
      await link.ask('resize', { profile, tab: t.id, size: { width, height, touch: false, sharp: false } })
      const now = () => {
        const f = events.findLast((e) => e.name === 'frame')
        return f && sizeOf(f.body)
      }
      const end = Date.now() + 5_000
      while (now()?.width !== width || now()?.height !== height) {
        if (Date.now() > end) throw new Error(`${width}×${height} shows ${JSON.stringify(now())}`)
        await Bun.sleep(25)
      }
    }
    await close(t.id)
  })

  test('a site keeps the size the person chose for it, and an agent’s page keeps its own', async ({
    sites,
    odd,
    link,
    events,
    profile,
    visit,
    tabNow,
    until,
    loaded,
    close,
    failure,
  }) => {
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
    const theirs = (await link.ask('navigate', { profile, lane: 'a_one', tab: null, url: `${odd.url}/form` })).value
    expect(theirs.zoom).toBe(1)
    expect(await failure(link.ask('zoom', { profile, tab: theirs.id, zoom: 2 }))).toBe('no_tab')
    await link.ask('zoom', { profile, tab: t.id, zoom: 1 })
    for (const x of [t, other, theirs]) await close(x.id)
  })

  test('a tab opened from another says so, and never one of somebody else’s', async ({ odd, link, profile, close }) => {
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
    })
    const third = await make('owner', theirs.id)
    expect(third.opener).toBeNull()
    for (const x of [first, second, theirs, third]) await close(x.id)
  })

  test('clearing the browser leaves no icon and no size behind', async ({
    link,
    profile,
    folder,
    visit,
    tabs,
    until,
    loaded,
    close,
    iconOf,
  }) => {
    await iconOf('/icon-last')
    const { id } = await visit('/form')
    await until(id, loaded)
    await link.ask('zoom', { profile, tab: id, zoom: 2 })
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
