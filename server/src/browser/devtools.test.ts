/** The developer tools with a real Chromium and a local website. */
import { afterAll, describe, expect } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sideBySide } from '../testing/side-by-side'
import { devtoolsPolicy } from './devtools'
import type {
  AgentLook,
  AgentSeen,
  ConsoleEntry,
  DevtoolsAnswer,
  DevtoolsWant,
  Feed,
  RequestEntry,
} from './devtools-types'
import { findChromium } from './launch'
import { createLink } from './link'

const exe = findChromium(process.env.AINA_CHROMIUM ?? null)

const html = (body: string) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>測試</title><body>${body}`, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'sid=cookie-of-the-page; HttpOnly' },
  })
/** What the website at `/talk` says back. None of it may be told unless the person agreed. */
const answered = 'words-of-the-website'
/** Lets `/held` answer. */
let letGo = () => {}
const pages: Record<string, (port: number) => Response | Promise<Response>> = {
  '/talk': () =>
    html(`<label>密碼 <input type="password" id="p"></label><script>
      window.say = () => fetch('/said', { method: 'POST', headers: { 'x-token': 'token-the-page-sent' }, body: 'body-the-page-sent' })
      window.hop = () => fetch('/away').catch(() => 0)
      window.hold = () => fetch('/held')
    </script>
    <button type="button" onclick="say()">開口</button><button type="button" onclick="hop()">跳轉</button>
    <button type="button" onclick="hold()">等著</button>`),
  '/said': () => new Response(`${answered}, Bearer abcdefgh12345678, horse-battery-10.`),
  '/held': () => new Promise<Response>((r) => (letGo = () => r(new Response(answered)))),
  // Hidden words make it much shorter, up to a password that stands where the masking stops.
  '/huge': () => {
    const tokens = `Bearer ${'a'.repeat(9_000)} `.repeat(11)
    const filler = '.'.repeat(devtoolsPolicy.maskedChars - tokens.length - 8)
    return new Response(`${tokens}${filler}horse-battery-10 and more`)
  },
  '/': (port) =>
    html(`<h1>測試</h1><button type="button" onclick="missing()">壞掉</button><button type="button">好的</button><script>
      console.log('早安 %s', '小安', { a: 1, inner: { b: [1, 2] } })
      console.warn('小心'); for (let i = 0; i < 3; i++) console.info('一樣的')
      console.group('一組'); console.log('在裡面'); console.groupEnd()
      Promise.reject(new TypeError('沒接住'))
      fetch('/sent-on?token=query-secret'); fetch('/nothing')
      new Worker('/worker.js')
    </script><iframe src="http://other.localhost:${port}/inner"></iframe>`),
  '/inner': () => html(`<script>console.log('框裡面')</script>`),
  '/worker.js': () =>
    new Response(`console.log('工人', { n: 1 }); fetch('/data?by=worker')`, {
      headers: { 'content-type': 'text/javascript' },
    }),
  '/sent-on': () =>
    new Response(null, { status: 302, headers: { location: '/data?token=second-secret', 'x-hop': 'first' } }),
  '/data': () => Response.json({ body: 'body-of-the-answer' }, { headers: { 'x-hop': 'last' } }),
  '/picture': () => new Response(new Uint8Array(3000), { headers: { 'content-type': 'image/png' } }),
  '/quiet': () => html('<h1>安靜</h1>'),
  // Everything a page can make longer than anybody would: a million letters each.
  '/long': () =>
    html(`<script>
      const long = 'A'.repeat(1e6)
      const failing = { [long]() { console.error(new Error('壞').message) } }[long]
      window.go = async () => {
        failing()
        new Worker('data:text/javascript,' + encodeURIComponent('for (let i = 0; i < 100; i++) console.log("w" + i)//') + long)
        for (let i = 0; i < 30; i++) await fetch('/data', { method: long + i }).catch(() => 0)
        await fetch('/data', { headers: { [long]: 'x' } }).catch(() => 0)
        document.title = '說完了'
      }
    </script><button type="button" onclick="go()">開始</button>`),
  '/login': () =>
    html(`<label>密碼 <input type="password" id="p"></label><button type="button" id="go">登入</button><script>
      setInterval(() => console.log('還在'), 100)
      go.onclick = () => {
        console.log('登入用的密碼是 ' + p.value)
        fetch('/data?login=1', { method: 'POST', headers: { 'x-token': 'token-of-the-person' }, body: p.value })
      }
      window.later = () => { console.log('後來又說了 ' + p.value); fetch('/data?later=' + p.value) }
    </script><button type="button" onclick="later()">後來</button>`),
  '/flood': () =>
    html(`<p id="n">0</p><script>
      let n = 0
      window.pour = (each) => setInterval(() => {
        for (let i = 0; i < each; i++) console.log('message number ' + ++n, { n })
        document.getElementById('n').textContent = n
      }, 10)
    </script>`),
}

describe.skipIf(!exe)('developer tools', () => {
  const site = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req, server) {
      const path = new URL(req.url).pathname
      return pages[path]?.(server.port ?? 0) ?? new Response('nope', { status: 404 })
    },
  })
  const url = `http://localhost:${site.port}`
  /** Another website: the same name on another port. */
  const elsewhere = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response('words-of-another-website', { headers: { 'access-control-allow-origin': '*' } }),
  })
  pages['/away'] = () =>
    new Response(null, { status: 302, headers: { location: `http://localhost:${elsewhere.port}/there` } })

  /** A browser program, and what an agent and the person do in it. */
  function setUp() {
    const dir = mkdtempSync(join(tmpdir(), 'aina-devtools-'))
    const events: { name: string }[] = []
    const profile = 'u_one/p_one'
    const lane = 'a_one'

    const connect = (users: string, env: Record<string, string> = {}) =>
      createLink(
        {
          socket: null,
          ownSocket: join(mkdtempSync(join(tmpdir(), 'ab-')), 'b.sock'),
          users: join(dir, users),
          told: () => ({ set: {}, origins: 'https://aina.test' }),
          env: {
            ...process.env,
            AINA_BROWSER_ALLOW_PRIVATE: `localhost:${site.port},other.localhost:${site.port},localhost:${elsewhere.port}`,
            ...env,
          },
        },
        (e) => events.push({ name: e.event }),
      )
    const link = connect('users')
    const open = async (path: string, tab: string | null = null) =>
      (await link.ask('navigate', { profile, lane, tab, url: url + path })).value.id
    /** The person's own tab. */
    const own = async (path: string) => {
      const { id } = (await link.ask('visit', { profile, lane: 'owner', tab: null, url: url + path })).value
      const isLoaded = async () =>
        (await link.ask('tabs', { profile })).value.tabs.some((t) => t.id === id && !t.loading)
      while (!(await isLoaded())) await Bun.sleep(25)
      return id
    }
    const look = async (
      tab: string,
      want: Partial<AgentLook> = {},
      by = lane,
      readable: readonly string[] = [],
    ): Promise<AgentSeen> => {
      const usual = { show: 'console', level: 'info', contains: '', since: null, waitMs: 0, request: null } as const
      return (await link.ask('look', { profile, lane: by, tab, want: { ...usual, ...want }, readable })).value.seen
    }
    const ask = async (tab: string, want: DevtoolsWant): Promise<DevtoolsAnswer> =>
      (await link.ask('devtools', { profile, tab, want })).value
    const answer = async <K extends DevtoolsAnswer['kind']>(tab: string, want: DevtoolsWant, kind: K) => {
      const a = await ask(tab, want)
      if (a.kind !== kind) throw new Error(`answered ${a.kind}`)
      return a as Extract<DevtoolsAnswer, { kind: K }>
    }
    /** Everything there is now, as the panel puts it together. */
    const panel = async (tab: string) => {
      const said = new Map<number, ConsoleEntry>()
      const requests = new Map<number, RequestEntry>()
      let [log, since, more, page]: [string | null, number, boolean, number] = [null, 0, true, 0]
      while (more) {
        const f: Feed = await answer(tab, { kind: 'feed', log, since }, 'feed')
        for (const e of f.console) said.set(e.n, e)
        for (const e of f.requests) requests.set(e.n, e)
        for (const n of said.keys()) if (n < f.oldest.console) said.delete(n)
        for (const n of requests.keys()) if (n < f.oldest.requests) requests.delete(n)
        ;({ log, seq: since, more, page } = f)
      }
      return { page, said: [...said.values()], requests: [...requests.values()] }
    }
    const textOf = (e: ConsoleEntry | undefined) => e?.pieces.map((p) => p.text).join('')
    const until = async <T>(what: () => Promise<T | undefined | false>): Promise<T> => {
      for (const end = Date.now() + 90_000; Date.now() < end; ) {
        const found = await what()
        if (found) return found
        await Bun.sleep(50)
      }
      throw new Error('never happened')
    }
    const press = async (tab: string, name: string) => {
      const { text } = (await link.ask('read', { profile, lane, tab, from: 0, limit: 20_000 })).value
      const line = text.split('\n').find((l) => l.includes(name))
      const ref = line?.match(/\[(e\d+)\]/)?.[1] ?? ''
      const r = (await link.ask('act', { profile, lane, tab, action: { type: 'click', ref }, pass: null })).value
      if (r.blocked) throw new Error(`held back: ${line}`)
      return r
    }

    /** Fills the password field of `/talk`, after which Aina knows the word as one to hide. */
    const fillPassword = async (tab: string) => {
      const { text } = (await link.ask('read', { profile, lane, tab, from: 0, limit: 20_000 })).value
      const ref = text.match(/密碼.*\[(e\d+)\]/)?.[1] ?? ''
      const fill = { type: 'fill', ref, text: 'horse-battery-10', hidden: true, origin: url } as const
      await link.ask('act', { profile, lane, tab, action: fill, pass: null })
    }
    /** The request to `path`, once the browser has heard how it ended. */
    const requestTo = (tab: string, path: string, state = 'done') =>
      until(async () =>
        (await look(tab, { show: 'network', since: 0 })).requests.find(
          (r) => r.url.endsWith(path) && r.state === state,
        ),
      )
    const read = (tab: string, n: number, readable: readonly string[]) =>
      look(tab, { show: 'request', request: n }, lane, readable)

    const tidy = async () => {
      for (const by of [lane, 'owner']) await link.ask('close_lane', { profile, lane: by })
      events.length = 0
    }
    const end = async () => {
      await link.stop()
      rmSync(dir, { recursive: true, force: true })
    }
    return {
      ...{ dir, link, events, profile, lane, connect, tidy, end },
      ...{ open, own, look, ask, answer, panel, textOf, until, press, fillPassword, requestTo, read },
    }
  }
  const { test, beforeRelease } = sideBySide(setUp, 120_000)
  afterAll(async () => {
    await site.stop(true)
    await elsewhere.stop(true)
  })

  test('shows what the page said before the tools were opened, and what it asks for from then on', async ({
    link,
    profile,
    lane,
    open,
    look,
    until,
  }) => {
    const tab = await open('/')
    const early = await look(tab)
    expect(early.fresh).toBe(true)
    const texts = early.lines.map((l) => l.text)
    expect(texts).toContain('早安 小安 {a: 1, inner: {…}}')
    expect(early.lines.find((l) => l.text === '小心')?.level).toBe('warning')
    expect(early.lines.find((l) => l.text === '一樣的')?.times).toBe(3)
    expect(texts.find((t) => t.includes('沒接住'))).toStartWith('Uncaught (in promise) TypeError: 沒接住')
    expect(early.lines.find((l) => l.text === '工人 {n: 1}')?.from).toEqual({
      kind: 'worker',
      name: `${url}/worker.js`,
    })
    expect(early.lines.find((l) => l.text === '框裡面')?.from).toEqual({
      kind: 'frame',
      name: `http://other.localhost:${site.port}`,
    })
    expect(texts.filter((t) => t.includes('工人'))).toHaveLength(1)
    expect((await look(tab, { show: 'network' })).requests).toEqual([])

    await link.ask('act', { profile, lane, tab, action: { type: 'reload' }, pass: null })
    const again = await until(async () => {
      const a = await look(tab, { show: 'network' })
      return a.requests.length > 5 && a.requests.every((r) => r.status !== null) && a
    })
    expect(again.fresh).toBe(false)
    const asked = again.requests.map((r) => `${r.method} ${r.url.replace(url, '')} ${r.status}`)
    expect(asked).toContain('GET / 200')
    expect(asked).toContain('GET /sent-on?token=*** 302')
    expect(asked).toContain('GET /data?token=*** 200')
    expect(asked).toContain('GET /data?by=*** 200')
    expect(asked).toContain('GET /nothing 404')
    // Only what the page now open has said, unless asked for more.
    expect((await look(tab)).lines.filter((l) => l.text === '小心')).toHaveLength(1)
    const since = again.latest
    expect((await look(tab, { since })).lines).toEqual([])
    expect((await look(tab, { show: 'network', level: 'error' })).requests.map((r) => r.url)).toContain(
      `${url}/nothing`,
    )
    expect((await look(tab, { contains: '小心' })).lines.map((l) => l.text)).toEqual(['小心'])
  })

  test('tells how many errors a press made, once somebody collects them', async ({ open, look, press }) => {
    const tab = await open('/')
    expect((await press(tab, '壞掉')).newErrors).toBeNull()
    await look(tab)
    expect((await press(tab, '壞掉')).newErrors).toBe(1)
    expect((await press(tab, '好的')).newErrors).toBe(0)
  })

  test('waits for something to happen, and an interrupt ends the wait', async ({ link, profile, lane, open, look }) => {
    const tab = await open('/quiet')
    const { latest } = await look(tab)
    const waiting = look(tab, { since: latest, waitMs: 10_000 }).catch((e) => e.code)
    await Bun.sleep(300)
    const at = Date.now()
    await link.ask('interrupt', { profile, lane, human: false })
    expect(await waiting).toBe('interrupted')
    expect(Date.now() - at).toBeLessThan(1_000)
  })

  test('gives the person headers, contents, objects and a place to run code', async ({
    link,
    profile,
    own,
    answer,
    panel,
    textOf,
    until,
  }) => {
    const tab = await own('/')
    await panel(tab)
    await link.ask('input', { profile, tab, input: { type: 'go', to: 'reload' } })
    const { requests, said } = await until(async () => {
      const p = await panel(tab)
      const done = p.requests.filter((r) => r.url.includes('second-secret') && r.state === 'done')
      return done.length > 0 && p.said.length > 6 && p
    })
    const first = requests.find((r) => r.url.includes('/sent-on'))
    const last = requests.find((r) => r.url.includes('second-secret'))
    if (!first || !last) throw new Error('not listed')
    const one = await until(async () => {
      const d = await answer(tab, { kind: 'detail', n: first.n }, 'detail')
      return d.responseHeaders.some(([k]) => k.toLowerCase() === 'x-hop') && d
    })
    expect(one.responseHeaders.find(([k]) => k.toLowerCase() === 'x-hop')?.[1]).toBe('first')
    const two = await answer(tab, { kind: 'detail', n: last.n }, 'detail')
    expect(two.responseHeaders.find(([k]) => k.toLowerCase() === 'x-hop')?.[1]).toBe('last')
    expect(two.requestHeaders.find(([k]) => k.toLowerCase() === 'cookie')?.[1]).toContain('cookie-of-the-page')
    expect(two.waitMs).toBeLessThanOrEqual(last.ms ?? 0)
    expect((await answer(tab, { kind: 'content', n: last.n }, 'content')).response).toEqual({
      text: '{"body":"body-of-the-answer"}',
      cut: false,
    })
    expect((await answer(tab, { kind: 'content', n: first.n }, 'content')).response).toBeNull()

    const object = said.findLast((e) => textOf(e)?.startsWith('早安'))?.pieces.find((p) => p.ref !== null)
    if (!object?.ref) throw new Error('nothing to open')
    const inside = await answer(tab, { kind: 'expand', ref: object.ref }, 'properties')
    const inner = inside.properties.find((p) => p.name === 'inner')
    expect(inner?.value.text).toBe('{b: Array(2)}')
    const deeper = await answer(tab, { kind: 'expand', ref: inner?.value.ref ?? 0 }, 'properties')
    expect(deeper.properties.find((p) => p.name === 'b')?.value.text).toBe('(2) [1, 2]')

    const run = async (code: string) => {
      await answer(tab, { kind: 'run', code }, 'done')
      return until(async () => {
        const at = (await panel(tab)).said
        const asked = at.findLastIndex((e) => e.type === 'command' && textOf(e) === code)
        return at.slice(asked).find((e) => e.type === 'result')
      })
    }
    expect(textOf(await run('const seven = await 7; seven + 1'))).toBe('8')
    expect(textOf(await run('({ get now() { window.touched = 1; return 1 } })'))).toBe('{now: (…)}')
    expect(textOf(await run('window.touched'))).toBe('undefined')
    const thrown = await run('nothingHere()')
    expect([thrown.level, textOf(thrown)]).toEqual(['error', expect.stringContaining('nothingHere is not defined')])

    // Chromium counts parts of a millisecond. What a command says still comes before its result.
    for (let i = 0; i < 20; i++) await run(`console.log('輪到 ${i}')`)
    const all = (await panel(tab)).said
    const inOrder = all.toSorted((a, b) => a.at - b.at || a.n - b.n).map((e) => e.type)
    const from = inOrder.indexOf('command', inOrder.length - 60)
    expect(inOrder.slice(from)).toEqual(Array(20).fill(['command', 'message', 'result']).flat())

    await run(`fetch('/picture').then((r) => r.arrayBuffer())`)
    const picture = await until(async () =>
      (await panel(tab)).requests.find((r) => r.url.endsWith('/picture') && r.state === 'done'),
    )
    expect((await answer(tab, { kind: 'content', n: picture.n }, 'content')).response).toEqual({ binary: 3000 })
    await run(`fetch('/picture?blob').then((r) => r.blob())`)
    const blob = await until(async () =>
      (await panel(tab)).requests.find((r) => r.url.endsWith('?blob') && r.state === 'done'),
    )
    // Not kept by every version of Chromium. Never shown as if it had been empty.
    const { response } = await answer(tab, { kind: 'content', n: blob.n }, 'content')
    expect(response === null || 'binary' in response).toBe(true)
  })

  test('never lets an agent read what happened while the person was in control', async ({
    link,
    profile,
    lane,
    open,
    look,
    ask,
    answer,
    panel,
    textOf,
    until,
    press,
  }) => {
    const tab = await open('/login')
    await look(tab)
    await link.ask('interrupt', { profile, lane, human: true })
    expect(await look(tab).catch((e) => e.code)).toBe('interrupted')
    await panel(tab)
    const type = (key: string) =>
      link.ask('input', { profile, tab, input: { type: 'text', text: key } }).then(() => Bun.sleep(50))
    const run = (code: string) => answer(tab, { kind: 'run', code }, 'done')
    await run('p.focus()')
    // `done` says that it was sent. Typed before it has run, the text would go nowhere.
    await until(async () => (await panel(tab)).said.some((e) => e.type === 'result'))
    await type('horse-battery-7')
    await run('go.click()')
    const seen = await until(async () => {
      const p = await panel(tab)
      return p.requests.some((r) => r.url.includes('login=1') && r.state === 'done') && p
    })
    expect(seen.said.map(textOf)).toContain('登入用的密碼是 horse-battery-7')
    const login = seen.requests.find((r) => r.url.includes('login=1'))?.n ?? 0
    expect((await answer(tab, { kind: 'content', n: login }, 'content')).request).toEqual({
      text: 'horse-battery-7',
      cut: false,
    })
    await link.ask('seal', { profile, lane })
    // Running code is for whoever is in control.
    expect((await ask(tab, { kind: 'run', code: 'document.title = "x"' })).kind).toBe('gone')

    const said = await until(async () => {
      const s = await look(tab, { since: 0 })
      return s.lines.some((l) => l.text === '還在') && s
    })
    await press(tab, '後來')
    const everything = JSON.stringify([
      said,
      await look(tab, { since: 0, level: 'debug' }),
      await look(tab, { since: 0, show: 'network' }),
    ])
    for (const theirs of ['登入用的密碼', 'login=', 'horse-battery-7', 'token-of-the-person', 'cookie-of-the-page']) {
      expect(everything).not.toContain(theirs)
    }
    expect(everything).toContain('後來又說了')
    expect(everything).toContain('/data?later=***')
    // Nor can it find out by searching.
    expect((await look(tab, { since: 0, contains: 'horse' })).lines).toEqual([])
  })

  test('nor when the tools are first opened after the tab was given back', async ({
    link,
    profile,
    lane,
    open,
    look,
    ask,
    answer,
    panel,
    textOf,
  }) => {
    const tab = await open('/login')
    await link.ask('interrupt', { profile, lane, human: true })
    await panel(tab)
    await answer(tab, { kind: 'run', code: `p.value = 'horse-battery-8'; go.click()` }, 'done')
    await Bun.sleep(300)
    await ask(tab, { kind: 'close' })
    await link.ask('seal', { profile, lane })
    // Chromium tells everything the page has said once more.
    const seen = await look(tab)
    expect(seen.fresh).toBe(true)
    expect(JSON.stringify(seen)).not.toContain('登入用的密碼')
    await link.ask('interrupt', { profile, lane, human: true })
    expect((await panel(tab)).said.map(textOf)).toContain('登入用的密碼是 horse-battery-8')
    await link.ask('seal', { profile, lane })
  })

  test('nor by the number of a request', async ({ link, profile, lane, open, look, answer, panel, until, press }) => {
    const tab = await open('/login')
    await look(tab)
    const lookAt = (request: number) => look(tab, { show: 'request', request })
    await press(tab, '後來')
    const mine = await until(async () => (await look(tab, { show: 'network' })).requests.at(-1))
    expect((await lookAt(mine.n)).requests).toEqual([mine])
    await link.ask('interrupt', { profile, lane, human: true })
    await panel(tab)
    await answer(tab, { kind: 'run', code: `p.value = 'horse-battery-9'; go.click()` }, 'done')
    const theirs = await until(async () => (await panel(tab)).requests.find((r) => r.url.includes('login=1')))
    await link.ask('seal', { profile, lane })
    expect(await lookAt(theirs.n)).toMatchObject({ requests: [], contents: null })
  })

  test('tells an agent nothing of what a website sent or was sent', async ({ link, profile, lane, open, look }) => {
    const tab = await open('/quiet')
    await look(tab)
    await link.ask('act', { profile, lane, tab, action: { type: 'reload' }, pass: null })
    const { requests } = await look(tab, { show: 'network' })
    const one = await look(tab, { show: 'request', request: requests[0]?.n ?? 0 })
    expect(one.requests.map((r) => r.url)).toEqual([`${url}/quiet`])
    expect(one.contents).toBeNull()
  })

  test('tells what a website the person agreed to answered, and never what was sent to it', async ({
    open,
    look,
    press,
    requestTo,
    read,
  }) => {
    const tab = await open('/talk')
    await look(tab)
    await press(tab, '開口')
    const { n } = await requestTo(tab, '/said')
    const before = await read(tab, n, [])
    expect(before).toMatchObject({ origin: url, contents: null })
    for (const another of [
      `https://localhost:${site.port}`,
      `http://localhost:${elsewhere.port}`,
      `http://other.localhost:${site.port}`,
      'http://localhost',
      `${url}0`,
      `${url}/said`,
    ]) {
      expect([another, (await read(tab, n, [another])).contents]).toEqual([another, null])
    }
    const seen = await read(tab, n, [url])
    expect(seen.contents).toEqual({
      of: 'site',
      response: { text: expect.stringContaining(`${answered}, Bearer ***, `), cut: false },
    })
    for (const never of ['body-the-page-sent', 'token-the-page-sent', 'cookie-of-the-page', 'abcdefgh12345678']) {
      expect(JSON.stringify(seen)).not.toContain(never)
    }
  })

  test('hides the passwords it knows in what a website answered, also where the masking stops', async ({
    open,
    look,
    press,
    fillPassword,
    requestTo,
    read,
  }) => {
    const tab = await open('/talk')
    await look(tab)
    await fillPassword(tab)
    await press(tab, '開口')
    const said = await read(tab, (await requestTo(tab, '/said')).n, [url])
    expect(JSON.stringify(said.contents)).toContain(answered)
    expect(JSON.stringify(said)).not.toContain('horse-battery')
  })

  test('leaves no part of a password where the masking of a long answer stops', async ({
    open,
    look,
    fillPassword,
    requestTo,
    read,
  }) => {
    const tab = await open('/talk')
    await look(tab)
    await fillPassword(tab)
    await open('/huge', tab)
    const { contents } = await read(tab, (await requestTo(tab, '/huge')).n, [url])
    const response = contents?.response
    if (!response || !('text' in response)) throw new Error('nothing was told')
    expect(response.cut).toBe(true)
    expect(response.text).not.toContain('horse')
  })

  test('tells nothing of where an agreed website sends a request on to', async ({
    open,
    look,
    press,
    requestTo,
    read,
  }) => {
    const tab = await open('/talk')
    await look(tab)
    await press(tab, '跳轉')
    const there = await requestTo(tab, '/there')
    const away = await requestTo(tab, '/away')
    expect((await read(tab, away.n, [url])).contents).toEqual({ of: 'site', response: null })
    const gone = await read(tab, there.n, [url])
    expect(gone.contents).toBeNull()
    expect(JSON.stringify(gone)).not.toContain('words-of-another-website')
  })

  test('tells nothing of a request from the person’s turn, or of an answer that came during one', async ({
    link,
    profile,
    lane,
    open,
    look,
    answer,
    panel,
    until,
    press,
    requestTo,
    read,
  }) => {
    const tab = await open('/talk')
    await look(tab)
    await press(tab, '等著')
    const held = await requestTo(tab, '/held', 'pending')
    expect((await read(tab, held.n, [url])).contents).toEqual({ of: 'site', response: null })
    await link.ask('interrupt', { profile, lane, human: true })
    await panel(tab)
    await answer(tab, { kind: 'run', code: `say()` }, 'done')
    const theirs = await until(async () =>
      (await panel(tab)).requests.find((r) => r.url.endsWith('/said') && r.state === 'done'),
    )
    await link.ask('seal', { profile, lane })
    // It was asked for by the agent, and what comes back now may tell of what the person just did.
    letGo()
    await requestTo(tab, '/held')
    expect((await read(tab, held.n, [url])).contents).toEqual({ of: 'site', response: null })
    // As one that never was.
    expect(await read(tab, theirs.n, [url])).toEqual(await read(tab, 100_000, [url]))
    expect(await read(tab, theirs.n, [url])).toMatchObject({ requests: [], origin: null, contents: null })
  })

  test('says that a page did not open, also to who looks for errors alone', async ({
    link,
    profile,
    lane,
    open,
    look,
  }) => {
    const tab = await open('/quiet')
    await look(tab)
    const url = 'https://localhost:45999/'
    const refused = await link.ask('navigate', { profile, lane, tab, url }).catch((e) => e.code)
    expect(refused).toBe('refused_address')
    const { requests } = await look(tab, { show: 'network', level: 'error', since: 0 })
    expect(requests).toMatchObject([
      { url, state: 'failed', failure: 'net::ERR_TUNNEL_CONNECTION_FAILED', status: null },
    ])
  })

  test('keeps little of what a page makes endlessly long, and goes on answering', async ({
    link,
    profile,
    lane,
    open,
    own,
    look,
    answer,
    panel,
    until,
    press,
  }) => {
    const tab = await own('/long')
    await panel(tab)
    await answer(tab, { kind: 'run', code: 'go()' }, 'done')
    const { said, requests } = await until(async () => {
      const p = await panel(tab)
      return p.requests.length > 30 && p.said.some((e) => e.from) && p
    })
    expect(requests.some((r) => r.method.startsWith('AAA'))).toBe(true)
    expect(JSON.stringify([said, requests]).length).toBeLessThan(300_000)
    const { n } = requests.at(-1) ?? { n: 0 }
    expect(JSON.stringify(await answer(tab, { kind: 'detail', n }, 'detail')).length).toBeLessThan(10_000)

    const agents = await open('/long')
    await look(agents)
    await link.ask('act', { profile, lane, tab: agents, action: { type: 'reload' }, pass: null })
    await panel(agents)
    await link.ask('interrupt', { profile, lane, human: true })
    await link.ask('seal', { profile, lane })
    await press(agents, '開始')
    await until(async () => (await look(agents, { show: 'network' })).requests.length > 20)
    for (const show of ['network', 'console'] as const) {
      const seen = await look(agents, { show })
      expect(JSON.stringify([seen.lines, seen.requests]).length).toBeLessThan(40_000)
    }
  })

  test('lets go of the oldest objects past five thousand', async ({ own, ask, answer, panel, until }) => {
    const tab = await own('/quiet')
    await panel(tab)
    const refs = async () => (await panel(tab)).said.flatMap((e) => e.pieces.flatMap((p) => p.ref ?? []))
    const log = async (many: number) => {
      const before = Math.max(0, ...(await refs()))
      await answer(
        tab,
        { kind: 'run', code: `for (let i = 0; i < ${many}; i++) console.log({ i }, { i }, { i })` },
        'done',
      )
      return until(async () => {
        const all = await refs()
        return (all.at(-1) ?? 0) > before && all
      })
    }
    const [first = 0] = await log(1)
    expect((await ask(tab, { kind: 'expand', ref: first })).kind).toBe('properties')
    await log(900)
    await log(900)
    await until(async () => (await ask(tab, { kind: 'expand', ref: first })).kind === 'gone')
    const newest = (await log(1)).at(-1) ?? 0
    expect((await ask(tab, { kind: 'expand', ref: newest })).kind).toBe('properties')
  })

  test('answers an agent only about its own tabs', async ({ link, profile, open, own, look }) => {
    const mine = await open('/quiet')
    const theirs = await own('/')
    expect(await look(theirs).catch((e) => e.code)).toBe('no_tab')
    expect(await look(mine, {}, 'a_other').catch((e) => e.code)).toBe('no_tab')
    await link.ask('close_lane', { profile, lane: 'a_other' })
  })

  test('starts over when the tools are closed, and keeps what was said when the browser sleeps', async ({
    link,
    profile,
    own,
    ask,
    answer,
    panel,
    textOf,
  }) => {
    const tab = await own('/')
    await panel(tab)
    const { log } = await answer(tab, { kind: 'feed', log: null, since: 0 }, 'feed')
    await link.ask('sleep', { profile })
    expect((await panel(tab)).said.map(textOf)).toContain('小心')
    await ask(tab, { kind: 'close' })
    const over = await answer(tab, { kind: 'feed', log, since: 999 }, 'feed')
    expect(over.log).not.toBe(log)
    expect(over.console).toEqual([])
  })

  /** The page says that many things every hundredth of a second, for so long, while the person moves the mouse. */
  const pouring = async (made: ReturnType<typeof setUp>) => {
    const { link, events, profile, own, answer, panel } = made
    const tab = await own('/flood')
    await panel(tab)
    await link.ask('watch', { profile, tab })
    const during = async (each: number, ms: number) => {
      await answer(tab, { kind: 'run', code: `clearInterval(window.i); window.i = pour(${each})` }, 'done')
      events.length = 0
      const took: number[] = []
      const began = Date.now()
      while (Date.now() - began < ms) {
        const at = performance.now()
        const move = { x: 100, y: 100, button: 'none', buttons: 0, clicks: 0, modifiers: 0, dx: 0, dy: 0 } as const
        await link.ask('input', { profile, tab, input: { type: 'pointer', kind: 'move', ...move } })
        took.push(performance.now() - at)
        await Bun.sleep(30)
      }
      const seconds = (Date.now() - began) / 1000
      return {
        middle: took.toSorted((a, b) => a - b)[took.length >> 1] ?? 0,
        pictures: events.filter((e) => e.name === 'frame').length / seconds,
        told: events.filter((e) => e.name === 'devtools').length / seconds,
      }
    }
    return { tab, during }
  }
  test('stays small and lets the picture and the person through when a page says ten thousand things a second', async (made) => {
    const { panel } = made
    const { tab, during } = await pouring(made)
    const usual = await during(100, 1_000)
    expect(usual.pictures).toBeGreaterThan(0)
    expect(usual.told).toBeLessThanOrEqual(11)
    const { said } = await panel(tab)
    expect(said.length).toBeLessThanOrEqual(1_000)
    expect(said.at(-1)?.pieces[0]?.text).toStartWith('message number ')
  })
  beforeRelease('and when it goes on, or says ten times as much', async (made) => {
    const { answer, until } = made
    const { tab, during } = await pouring(made)
    const usual = await during(100, 3_000)
    expect(usual.pictures).toBeGreaterThan(0)
    expect(usual.told).toBeLessThanOrEqual(11)
    // Far more than that: some of it is left out, and says so. How fast it stays depends on the machine, and
    // AINA_MEASURE tells; that every input was taken, and that pictures came, does not.
    const flood = await during(1_000, 4_000)
    expect(flood.pictures).toBeGreaterThan(0)
    await until(async () => (await answer(tab, { kind: 'feed', log: null, since: 0 }, 'feed')).flooded)
    await answer(tab, { kind: 'run', code: 'clearInterval(window.i)' }, 'done')
    if (process.env.AINA_MEASURE) console.log({ usual, flood })
  })

  test('turns nothing on in Chromium until somebody asks', async ({ dir, profile, lane, connect }) => {
    // Writes down everything Chromium is told on its way there.
    const told = join(dir, 'told')
    const wrapper = join(dir, 'chromium')
    writeFileSync(wrapper, `#!/bin/bash\nexec "${exe}" "$@" 3< <(tee -a "${told}" <&3)\n`, { mode: 0o755 })
    const other = connect('other', { AINA_CHROMIUM: wrapper })
    const go = { profile, lane, tab: null, url: `${url}/` }
    const { id: tab } = (await other.ask('navigate', go)).value
    await other.ask('read', { profile, lane, tab, from: 0, limit: 1_000 })
    // The blank page that site icons are fetched in listens to its own requests, and is not one of theirs.
    const enabled = () =>
      readFileSync(told, 'utf8').match(/"(Runtime|Log|Network|Fetch)\.enable"(?!.{0,60}"requestStage")/g) ?? []
    expect(readFileSync(told, 'utf8')).toContain('"Page.enable"')
    expect(enabled()).toEqual([])
    await other.ask('devtools', { profile, tab, want: { kind: 'feed', log: null, since: 0 } })
    expect(enabled()).toContain('"Runtime.enable"')
    await other.ask('devtools', { profile, tab, want: { kind: 'close' } })
    await Bun.sleep(200)
    expect(readFileSync(told, 'utf8')).toContain('"Runtime.disable"')
    await other.stop()
  })
})
