/** The whole way, with the real server, a real Chromium and a local website: agent, person, files, shutdown. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DeskState, LiveMessage } from './actions/browser'
import { findChromium } from './browser/launch'
import { type LiveServer, startLiveServer, until } from './testing/live-server'
import { cleanupTempDirs, tempDir } from './testing/tmp'
import { startWebsites, type Websites } from './testing/websites'
import { createWorld } from './testing/world'

setDefaultTimeout(40_000)
const password = 'corr3ct-馬-battery'

type Page = {
  tab: string
  page: string
  title: string
  downloads?: { name: string; fileId: string | null; problem: string | null }[]
}

describe.skipIf(!findChromium(process.env.AINA_CHROMIUM ?? null))('browser, end to end', () => {
  let sites: Websites
  let dir: string
  let base = ''
  let server: LiveServer
  let ids: { project: string; agent: string; token: string; cookie: string; bob: string }

  const chromiums = () =>
    Bun.spawnSync(['ps', '-axo', 'command='])
      .stdout.toString()
      .split('\n')
      .filter((l) => l.includes(`--user-data-dir=${dir}`)).length

  async function startServer() {
    server = await startLiveServer(dir, { AINA_BROWSER: 'auto', AINA_BROWSER_ALLOW_PRIVATE: sites.allow.join(',') })
    base = server.base
  }
  const call = <T>(who: 'agent' | 'person', name: string, input: object) =>
    server.call<T>(who === 'agent' ? { token: ids.token } : { cookie: ids.cookie }, name, {
      projectId: ids.project,
      ...input,
    })
  const ok = async <T = Page>(who: 'agent' | 'person', name: string, input: object): Promise<T> => {
    const r = await call<T>(who, name, input)
    if (!r.ok) throw new Error(`${name}: ${r.error.message}`)
    return r.value
  }
  const control = (to: string) => ok<{ state: string }>('person', 'browser.control', { agentId: ids.agent, to })
  const refIn = (page: string, like: RegExp) =>
    page
      .split('\n')
      .find((l) => like.test(l))
      ?.match(/\[(e\d+)\]/)?.[1] ?? `none of ${like} in ${page}`

  /** The person's screen. */
  function watch(headers: Record<string, string> = { cookie: `aina_login=${ids.cookie}`, origin: base }) {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/browser/live/${ids.project}`, { headers } as never)
    ws.binaryType = 'arraybuffer'
    const seen = { frames: 0, messages: [] as LiveMessage[], closed: null as number | null, lastFrame: 0 }
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') seen.messages.push(JSON.parse(e.data) as LiveMessage)
      else {
        seen.frames++
        seen.lastFrame = performance.now()
        ws.send(JSON.stringify({ type: 'drawn' }))
      }
    }
    ws.onclose = (e) => {
      seen.closed = e.code
    }
    const state = (): DeskState | null => {
      const last = seen.messages.findLast((m) => m.type === 'state')
      return last?.type === 'state' ? last.state : null
    }
    return { ws, seen, state, send: (m: object) => ws.send(JSON.stringify(m)) }
  }
  const type = (screen: ReturnType<typeof watch>, text: string) =>
    screen.send({ type: 'input', input: { type: 'text', text } })
  const press = (screen: ReturnType<typeof watch>, key: string, keyCode: number, text = '') => {
    for (const kind of ['down', 'up']) {
      screen.send({ type: 'input', input: { type: 'key', kind, key, code: key, keyCode, text, modifiers: 0 } })
    }
  }

  beforeAll(async () => {
    sites = startWebsites()
    dir = tempDir('aina-browser-live')
    const w = createWorld(dir)
    const ann = w.user('小安', { admin: true })
    const bob = w.user('阿寶')
    const project = await w.createProject(ann)
    w.grant(bob, project, 'develop', ann)
    await w.ok(ann.session, 'tree.create_node', {
      projectId: project,
      basis: 0,
      parentId: null,
      kind: 'browser',
      title: '訂位',
    })
    const agent = w.agent(ann, 'Rakazo')
    ids = { project, agent: agent.id, token: w.agentToken(agent), cookie: w.login(ann.id), bob: w.login(bob.id) }
    w.close()
    await startServer()
  })
  afterAll(async () => {
    server.proc.kill('SIGKILL')
    await server.proc.exited
    await sites.stop()
    cleanupTempDirs()
  })

  test('the person signs in for the agent, and the password stays with them', async () => {
    const { tab } = await ok('agent', 'browser.open', { url: `${sites.url}/login` })
    const screen = watch()
    await until(() => screen.state()?.tabs.some((t) => t.id === tab) ?? false)
    screen.send({ type: 'watch', tab })
    await until(() => screen.seen.frames > 0)

    const help = ok<{ state: string }>('agent', 'browser.request_help', {
      why: 'login',
      message: '請登入',
      waitSeconds: 30,
    })
    await until(() => screen.state()?.agents[0]?.help != null)
    await control('take')
    expect((await call('agent', 'browser.read', { tab })).ok).toBe(false)
    press(screen, 'Tab', 9)
    type(screen, 'mei')
    press(screen, 'Tab', 9)
    // As an input method does it: composed first, then settled.
    screen.send({ type: 'input', input: { type: 'compose', text: 'corr3ct-馬' } })
    type(screen, password)
    await Bun.sleep(300)

    // Given back with the password still in the field: the agent finds only that something is there.
    await control('give_back')
    expect(await help).toEqual({ state: 'returned' })
    const filled = await ok('agent', 'browser.read', { tab })
    expect(filled.page).toContain('不提供')
    expect(JSON.stringify(filled)).not.toContain(password)
    expect(
      (await ok<{ picture: { base64: string } }>('agent', 'browser.screenshot', { tab })).picture.base64.length,
    ).toBeGreaterThan(1000)

    await control('take')
    press(screen, 'Enter', 13, '\r')
    await until(() => sites.hits.some((h) => h.startsWith('POST /session')))
    expect(decodeURIComponent(sites.hits.find((h) => h.startsWith('POST /session')) ?? '')).toContain(`pw=${password}`)
    await Bun.sleep(300)
    await control('give_back')
    expect((await ok('agent', 'browser.read', { tab })).page).toContain('已登入')
    screen.ws.close()
  })

  test('a click shows on the person’s screen well within a second', async () => {
    const { tab, page } = await ok('agent', 'browser.open', { url: `${sites.url}/slow-click`, read: true })
    const screen = watch()
    await until(() => screen.state()?.tabs.some((t) => t.id === tab) ?? false)
    screen.send({ type: 'watch', tab })
    await until(() => screen.seen.frames > 0)
    await Bun.sleep(300)
    const took: number[] = []
    await control('take')
    for (let i = 0; i < 5; i++) {
      const had = screen.seen.frames
      const at = performance.now()
      const mouse = { type: 'pointer', x: 40, y: 20, clicks: 1, modifiers: 0, dx: 0, dy: 0 }
      screen.send({ type: 'input', input: { ...mouse, kind: 'down', button: 'left', buttons: 1 } })
      screen.send({ type: 'input', input: { ...mouse, kind: 'up', button: 'left', buttons: 0 } })
      await until(() => screen.seen.frames > had)
      took.push(Math.round(screen.seen.lastFrame - at))
      await Bun.sleep(150)
    }
    await control('give_back')
    console.log(`live view, press to picture: ${took.join(', ')} ms`)
    expect(Math.max(...took)).toBeLessThan(1000)
    expect(page).toContain('加一')
    screen.ws.close()
  })

  test('the menu and the selection answer the person in control, and nobody else', async () => {
    const { tab } = await ok('agent', 'browser.open', { url: `${sites.url}/things` })
    const screen = watch()
    await until(() => screen.state()?.tabs.some((t) => t.id === tab) ?? false)
    screen.send({ type: 'watch', tab })
    await until(() => screen.seen.frames > 0)
    let asks = 0
    const ask = async (m: object) => {
      const n = ++asks
      screen.send({ ...m, ask: n })
      const answer = () => screen.seen.messages.find((x) => 'ask' in x && x.ask === n)
      await until(() => answer() !== undefined)
      return answer()
    }
    const menu = { type: 'menu', at: { x: 10, y: 20 }, modifiers: 0, word: true }
    // The agent is at it: the person only watches.
    expect(await ask(menu)).toMatchObject({ spot: null })
    expect(await ask({ type: 'copy' })).toMatchObject({ text: '' })
    await control('take')
    expect(await ask(menu)).toMatchObject({ spot: { selection: '京都', link: null } })
    expect(await ask({ type: 'copy' })).toMatchObject({ text: '京都' })
    await control('give_back')
    expect(await ask({ type: 'copy' })).toMatchObject({ text: '' })
    screen.ws.close()
  })

  test('the person’s own tabs, and the icons in them, are theirs alone', async () => {
    const screen = watch()
    await until(() => screen.state() !== null)
    const { tab } = await ok<{ tab: string }>('person', 'browser.visit', { tab: null, url: null })
    // At once, before the program has told of the tab.
    await ok('person', 'browser.visit', { tab, url: `${sites.url}/with-icon` })
    screen.send({ type: 'watch', tab })
    const mine = () => screen.state()?.tabs.find((t) => t.id === tab)
    await until(() => mine()?.icon != null)
    expect(mine()).toMatchObject({ lane: null, title: '有圖示', loading: false, trouble: null, zoom: 1 })
    await until(() => screen.seen.frames > 0)
    screen.send({ type: 'find', ask: 900, text: '圖示的', step: 'first' })
    await until(() => screen.seen.messages.some((m) => m.type === 'found'))
    expect(screen.seen.messages.find((m) => m.type === 'found')).toEqual({ type: 'found', ask: 900, at: 1, count: 1 })
    screen.send({ type: 'zoom', zoom: 1.5 })
    await until(() => mine()?.zoom === 1.5)

    const path = `/api/browser/icon/${ids.project}/${mine()?.icon}`
    const icon = async (headers: Record<string, string>) => fetch(`${base}${path}`, { headers })
    const own = await icon({ cookie: `aina_login=${ids.cookie}` })
    expect([own.status, own.headers.get('content-type')]).toEqual([200, 'image/png'])
    expect(own.headers.get('cache-control')).toBe('no-store')
    expect((await icon({})).status).toBe(401)
    expect((await icon({ cookie: `aina_login=${ids.bob}` })).status).toBe(404)
    expect((await icon({ authorization: `Bearer ${ids.token}` })).status).toBe(404)
    for (const bad of ['..%2Faina-tabs', 'x', 'f'.repeat(24)]) {
      const r = await fetch(`${base}/api/browser/icon/${ids.project}/${bad}`, {
        headers: { cookie: `aina_login=${ids.cookie}` },
      })
      expect([bad, r.status]).toEqual([bad, 404])
    }
    // An app shares this address, and Safari sends the login with what its page asks for. It is told the same of an
    // icon that is there as of one that is not, so it does not learn which sites the person has been to.
    const asApp = [
      { origin: 'null', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-dest': 'image', 'sec-fetch-mode': 'no-cors', 'sec-fetch-site': 'cross-site' },
    ]
    for (const says of asApp) {
      const answers: string[] = []
      for (const key of [mine()?.icon, 'f'.repeat(24)]) {
        const r = await fetch(`${base}/api/browser/icon/${ids.project}/${key}`, {
          headers: { cookie: `aina_login=${ids.cookie}`, ...says },
        })
        const { date: _, ...headers } = Object.fromEntries(r.headers)
        answers.push(JSON.stringify([r.status, headers, await r.text()]))
      }
      expect(answers[0]).toStartWith('[403,')
      expect(answers[1]).toBe(answers[0] ?? '')
    }
    expect((await call('agent', 'browser.read', { tab })).ok).toBe(false)
    expect((await call('agent', 'browser.visit', { tab: null, url: null })).ok).toBe(false)
    const theirs = await ok('agent', 'browser.open', { url: `${sites.url}/with-icon` })
    expect(Object.keys(theirs).sort()).toEqual(['size', 'tab', 'title', 'url'])

    await ok('person', 'browser.close_tab', { tab })
    screen.ws.close()
  })

  test('what an agent downloads is a file of the project, in its name', async () => {
    const { tab, page } = await ok('agent', 'browser.open', { url: `${sites.url}/files`, read: true })
    const pressed = await ok('agent', 'browser.act', {
      tab,
      action: 'click',
      ref: refIn(page, /下載報表/),
      reason: '下載報表',
    })
    let files: { id: string; name: string; folder: string; size: number }[] = []
    await until(async () => {
      files = (await ok<{ files: typeof files }>('person', 'files.list', {})).files
      return files.length > 0
    })
    expect(files[0]).toMatchObject({ name: 'report.csv', folder: '瀏覽器下載' })
    const told = await ok('agent', 'browser.read', { tab })
    // With the press itself when it was quick, or with whatever the agent asks next.
    expect(pressed.downloads ?? told.downloads).toEqual([
      { name: 'report.csv', fileId: files[0]?.id ?? '', problem: null },
    ])
    const versions = await ok<{ versions: { by: { kind: string; name: string } }[] }>('person', 'files.get', {
      fileId: files[0]?.id,
    })
    expect(JSON.stringify(versions.versions[0])).toContain('Rakazo')

    const again = await ok('agent', 'browser.act', {
      tab,
      action: 'upload',
      ref: refIn(told.page, /附件/),
      fileIds: [files[0]?.id],
      reason: '附上報表',
      read: true,
    })
    expect(again.page).toContain(`收到 report.csv ${files[0]?.size}`)
  })

  test('the live view opens for its own person and no one else', async () => {
    const other = 'https://evil.test'
    for (const [headers, code] of [
      [{ origin: base }, 401],
      [{ cookie: `aina_login=${ids.cookie}`, origin: other }, 403],
      [{ cookie: `aina_login=${ids.cookie}` }, 403],
      [{ authorization: `Bearer ${ids.token}`, origin: base }, 404],
    ] as const) {
      const res = await fetch(`${base}/api/browser/live/${ids.project}`, {
        headers: {
          ...headers,
          connection: 'Upgrade',
          upgrade: 'websocket',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-version': '13',
        },
      })
      expect([headers, res.status]).toEqual([headers, code])
    }
    // Another member gets a view of their own browser, which has nothing of this one in it.
    const bob = watch({ cookie: `aina_login=${ids.bob}`, origin: base })
    await until(() => bob.state() !== null)
    expect(bob.state()?.tabs).toEqual([])
    expect(bob.state()?.log).toEqual([])
    bob.ws.close()
  })

  test('logging out closes the live view', async () => {
    const screen = watch({ cookie: `aina_login=${ids.bob}`, origin: base })
    await until(() => screen.state() !== null)
    await fetch(`${base}/api/actions/account.logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `aina_login=${ids.bob}`, origin: base },
      body: '{}',
    })
    const at = Date.now()
    await until(() => screen.seen.closed !== null, 3000)
    expect(Date.now() - at).toBeLessThan(2500)
  })

  test('neither the data folder nor the server’s output holds the password', async () => {
    await ok('agent', 'browser.open', { url: `${sites.url}/` })
    server.proc.kill('SIGTERM')
    await server.proc.exited
    expect(chromiums()).toBe(0)
    const needles = [password, encodeURIComponent(password), password.slice(0, 8)].flatMap((s) => [
      Buffer.from(s),
      Buffer.from(s, 'utf16le'),
    ])
    const holding: string[] = []
    let looked = 0
    for (const name of readdirSync(dir, { recursive: true }) as string[]) {
      const path = join(dir, name)
      if (!statSync(path).isFile()) continue
      looked++
      const bytes = readFileSync(path)
      if (needles.some((n) => bytes.includes(n))) holding.push(name)
    }
    expect(looked).toBeGreaterThan(20)
    expect(holding).toEqual([])
    expect(server.log()).not.toContain(password)
    await startServer()
  })

  test('tabs, their order and logins are there after a restart; nothing outlives a killed server', async () => {
    // The person puts an empty tab in front of the others, and both of their screens are told.
    const screens = [watch(), watch()]
    await ok('person', 'browser.visit', { tab: null, url: null })
    const last = await ok<{ tab: string }>('person', 'browser.visit', { tab: null, url: null })
    const before = await ok<DeskState>('person', 'browser.state', {})
    const front = before.tabs[0]?.id ?? ''
    await ok('person', 'browser.move_tab', { tab: last.tab, before: front })
    for (const screen of screens) await until(() => screen.state()?.tabs[0]?.id === last.tab)
    for (const screen of screens) screen.ws.close()

    const state = await ok<DeskState>('person', 'browser.state', {})
    const tab = state.tabs.find((t) => t.url.endsWith('/account'))?.id ?? ''
    expect((await ok('agent', 'browser.read', { tab })).page).toContain('已登入')
    expect(chromiums()).toBeGreaterThan(0)
    server.proc.kill('SIGKILL')
    await server.proc.exited
    await until(() => chromiums() === 0, 10_000)
    await startServer()
    // The agent still finds its tab by name, wherever it stands.
    expect((await ok('agent', 'browser.read', { tab })).page).toContain('已登入')
    const after = await ok<DeskState>('person', 'browser.state', {})
    expect(after.tabs.map((t) => t.id)).toEqual(state.tabs.map((t) => t.id))
  })
})
