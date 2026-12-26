/**
 * The browser window, with a real server, a real Chromium for the agent, a real MCP client and a second
 * Chromium for the people. 小安 lets an agent use the browser and watches it shop on a small local website:
 * the picture is live, a ring shows where it presses, a pause holds within a second. The agent asks for a
 * login; she takes over, types with the mouse, the keyboard and an input method, and gives back without
 * the agent ever seeing the password. It asks before paying, and pays once. A download lands in the file
 * library and goes back up through the page's own file field. The agent writes a web page of its own, finds
 * out in the console why it does not work, and mends it. 阿寶 sees that her agent is at work and
 * nothing more. Then a phone in the dark theme, and a server that leaves no Chromium behind.
 *
 * No real website is opened. Local addresses are refused by default; this script lets its own site
 * through with a setting that only whoever starts the server can give.
 *
 * Screenshots go to web/out/browser/, the chosen ones to docs/decisions/assets/browser-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-browser.ts    when the default port is taken
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, type CDPSession, chromium, type Locator, type Page } from 'playwright'
import { openDb } from '../../server/src/store/sqlite'
import { dismissToasts, pressableHeight, removeSamples } from './harness'
import { closeSettings, openSettings, settingsDialog } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'browser')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3985)
const BASE = `http://localhost:${PORT}`
const PROJECT = '新家佈置'
const AGENT = 'Rakazo'
const TOKEN = 'lamp-token-5519'
/** Only ever said in the console, never as such in a page's source, which Chromium keeps in its own cache. */
const SAID = 'lamp-serial-7731'
const PASSWORD = 'horse-7-電池-staple'
const PASSPORT = 'X31415926'

/** The server going away at the end, and this script reading pixels of the picture. */
const EXPECTED =
  /willReadFrequently|WebSocket connection to .* failed|Failed to load resource: net::ERR_CONNECTION_REFUSED/

const PUBLISH: Record<string, string> = {
  empty: 'browser-empty',
  settings: 'browser-settings',
  watching: 'browser-watching',
  'agent-phone': 'browser-agent-phone',
  press: 'browser-press',
  paused: 'browser-paused',
  help: 'browser-help',
  control: 'browser-control',
  approval: 'browser-approval',
  chooser: 'browser-chooser',
  others: 'browser-others',
  filled: 'browser-own-tab',
  'menu-link': 'browser-menu',
  'devtools-console': 'browser-devtools-console',
  'devtools-network': 'browser-devtools-network',
  'devtools-dark': 'browser-devtools-dark',
  'mobile-devtools': 'browser-mobile-devtools',
  'own-page': 'browser-own-page',
  'own-page-taken': 'browser-own-page-taken',
  'own-page-mobile': 'browser-own-page-mobile',
  'desktop-dark': 'browser-desktop-dark',
  'mobile-dark': 'browser-mobile-dark',
  'mobile-control': 'browser-mobile-control',
  'mobile-details': 'browser-mobile-details',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

/** A page the agent writes. With a column that is not there, adding up the prices goes wrong. */
const budgetPage = (database: string, column: string) => `import { type Me, me, useRows } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const lamps = '${database}'
const price = (name: string) => Number(name.match(/[\\d,]+(?= 元)/)?.[0].replace(',', ''))

function Budget() {
  const [who, setWho] = useState<Me | null>(null)
  useEffect(() => void me().then(setWho), [])
  const { data } = useRows(lamps)
  if (!data) return <p>讀取中…</p>
  const names = data.rows.map((r) => r.cells['${column}'] as string)
  const total = names.reduce((sum, name) => sum + price(name), 0)
  return (
    <main>
      <h1>{who?.name} 的燈具預算</h1>
      <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>
      <p>一共 {total.toLocaleString()} 元</p>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Budget />)
`

const work = mkdtempSync(join(tmpdir(), 'aina-verify-browser-'))
const dataDir = join(work, 'data')

// ——— A small shop on this machine. Everything stands at a fixed place, so a press can be aimed. ———

const orders: string[] = []
const paid = () => orders.length
const logins: string[] = []
const uploads: string[] = []
const checkins: string[] = []
const look = `body{margin:0;font:18px/1.6 "PingFang TC","Noto Sans TC",sans-serif;background:#faf6ef;color:#33291c}
header{height:72px;padding:0 48px;display:flex;align-items:center;gap:32px;background:#3c5a4a;color:#fff;font-weight:600}
header a{color:#dfe9e2;font-weight:400}.at{position:absolute}h1{font-size:30px;margin:0}
button,.go{height:48px;padding:0 28px;border:0;border-radius:8px;background:#c2632f;color:#fff;font:600 17px/48px inherit;font-family:inherit}
input[type=text],input[type=password]{box-sizing:border-box;width:360px;height:46px;padding:0 14px;border:1px solid #bba;border-radius:8px;font:18px inherit;background:#fff}
.lamp{width:300px;height:220px;border-radius:12px;background:linear-gradient(#f3d9a4,#d99a4e)}
@media(max-width:700px){header{padding:0 20px;gap:16px}.at{position:static!important;margin:16px 20px}input[type=text],input[type=password]{width:100%}.lamp{width:100%}}`
const html = (title: string, body: string) =>
  new Response(
    `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${look}</style><body><header>木與光 <a href="/">燈具</a> <a href="/login">會員</a></header>${body}`,
    // As a site with members does. Without it Chromium keeps in its cache what the site itself wrote on a page.
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  )
const shop = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const { pathname } = new URL(req.url)
    const member = req.headers.get('cookie')?.includes('member=1')
    switch (`${req.method} ${pathname}`) {
      case 'GET /':
        return html(
          '木與光燈具',
          `<h1 class="at" style="left:48px;top:104px">落地燈</h1>
          <div class="lamp at" style="left:48px;top:170px"></div>
          <p class="at" style="left:48px;top:400px;margin:0">橡木立燈<br>NT$1,290，三天到貨</p>
          <a class="go at" style="left:48px;top:480px;text-decoration:none" href="/cart">放進購物車</a>
          <button class="at" id="light" style="left:420px;top:170px" onclick="document.body.style.background=(window.on=!window.on)?'#2b2b33':'#faf6ef'">開燈看看</button>`,
        )
      case 'GET /login':
        return html(
          '會員登入',
          `<form method="post" action="/login"><h1 class="at" style="left:48px;top:104px">會員登入</h1>
          <div class="at" style="left:48px;top:170px"><label for="u">帳號</label><br><input id="u" name="u" type="text"></div>
          <div class="at" style="left:48px;top:270px"><label for="p">密碼</label><br><input id="p" name="p" type="password"></div>
          <button class="at" style="left:48px;top:370px">登入</button></form>`,
        )
      case 'POST /login': {
        logins.push(decodeURIComponent((await req.text()).replaceAll('+', ' ')))
        return new Response(null, {
          status: 303,
          headers: { location: '/cart', 'set-cookie': 'member=1; Path=/; HttpOnly' },
        })
      }
      case 'GET /cart':
        return member
          ? html(
              '購物車',
              `<h1 class="at" style="left:48px;top:104px">購物車</h1><div class="lamp at" style="left:48px;top:170px;width:180px;height:130px"></div>
              <p class="at" style="left:256px;top:170px;margin:0">橡木立燈，1 盞<br>總計 NT$1,290<br>送到：台南市中西區</p>
              <form method="post" action="/order"><button class="at" style="left:48px;top:330px">確認付款</button></form>
              <a class="at" style="left:48px;top:410px" href="/receipt" download="估價單.csv">下載估價單</a>`,
            )
          : html('請先登入', '<h1 class="at" style="left:48px;top:104px">請先登入會員</h1>')
      case 'POST /order':
        orders.push(await req.text())
        return html('訂購完成', '<h1 class="at" style="left:48px;top:104px">謝謝，訂單成立了</h1>')
      case 'GET /receipt':
        return new Response('品項,金額\n橡木立燈,1290\n', {
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('估價單.csv')}`,
          },
        })
      case 'GET /service':
        return html(
          '客服',
          `<h1 class="at" style="left:48px;top:104px">聯絡客服</h1><input class="at" style="left:48px;top:170px;width:360px;height:40px" type="file" id="f" onchange="fetch('/upload',{method:'POST',body:this.files[0]}).then(()=>document.getElementById('r').textContent='收到 '+this.files[0].name)"><p class="at" style="left:48px;top:230px" id="r">附上估價單</p>`,
        )
      case 'GET /remote':
        return html(
          '燈光遙控',
          `<h1 class="at" style="left:48px;top:104px">燈光遙控</h1>
          <button class="at" style="left:48px;top:170px" onclick="dim()">調暗</button>
          <button class="at" style="left:200px;top:170px" onclick="fetch('/scene',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scene:'晚餐',level:40})}).then(r=>r.json()).then(r=>console.log('換成情境',r))">晚餐情境</button>
          <script>
            console.log('遙控器已連線', { lamp: '橡木立燈', level: 80, rooms: ['客廳', '書房'] })
            console.info('<img src=x onerror="document.title=1"> 只是一段文字')
            console.log('序號', ['lamp', 'serial', '7731'].join('-'))
            console.warn('電池剩下 %d%%', 12)
            fetch('/firmware?token=${TOKEN}')
          </script>`,
        )
      case 'POST /scene':
        return Response.json({ ok: true, scene: '晚餐', lamps: [{ id: 1, level: 40 }] })
      case 'GET /checkin':
        return html(
          '線上報到',
          `<form method="post" action="/checkin"><h1 class="at" style="left:48px;top:104px">線上報到</h1>
          <div class="at" style="left:48px;top:170px"><label for="n">英文姓</label><br><input id="n" name="n" type="text"></div>
          <div class="at" style="left:48px;top:270px"><label for="d">護照號碼</label><br><input id="d" name="d" type="text"></div>
          <button class="at" style="left:48px;top:370px">確認資料</button></form>`,
        )
      case 'POST /checkin': {
        const form = new URLSearchParams(await req.text())
        checkins.push(`${form.get('n')} ${form.get('d')}`)
        return html(
          '請確認',
          `<h1 class="at" style="left:48px;top:104px">請確認</h1><p class="at" style="left:48px;top:170px;margin:0">英文姓 ${form.get('n')}<br>護照號碼 ${form.get('d')}<br>座位 12A</p>`,
        )
      }
      case 'POST /upload':
        uploads.push(await req.text())
        return new Response('ok')
      default:
        return new Response('沒有這一頁', { status: 404 })
    }
  },
})
const SITE = `http://localhost:${shop.port}`

type Server = { proc: ChildProcess; log: () => string; ready: Promise<void> }
function startServer(): Server {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: {
      ...process.env,
      AINA_DATA: dataDir,
      PORT: String(PORT),
      AINA_ORIGIN: BASE,
      AINA_BROWSER_ALLOW_PRIVATE: `localhost:${shop.port}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not start:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      if (!log.includes('listening on')) return
      clearTimeout(timer)
      resolve()
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, log: () => log, ready }
}

const stopServer = (s: Server) =>
  new Promise<void>((resolve) => {
    if (s.proc.exitCode !== null || s.proc.signalCode !== null) return resolve()
    s.proc.once('exit', () => resolve())
    s.proc.kill()
  })

const consoleErrors: string[] = []
let expectedHttp = 0

type Viewer = { page: Page; context: BrowserContext; cdp: CDPSession }
async function open(
  browser: Browser,
  opts: { mobile?: boolean; dark?: boolean; state?: Awaited<ReturnType<BrowserContext['storageState']>> } = {},
): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    colorScheme: opts.dark ? 'dark' : 'light',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...(opts.state ? { storageState: opts.state } : {}),
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, context, cdp: await context.newCDPSession(page) }
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

async function checkIconsOpaque(page: Page): Promise<string[]> {
  await page.waitForTimeout(700)
  return page.evaluate(() => {
    const bad: string[] = []
    const alphaOf = (color: string) => {
      const m = color.match(/rgba?\(([^)]+)\)/)
      if (m?.[1]) {
        const parts = m[1].split(/[ ,/]+/).filter(Boolean)
        return parts.length === 4 ? Number(parts[3]) : 1
      }
      const c = color.match(/color\([^)]*\/\s*([\d.]+)\)/)
      return c?.[1] ? Number(c[1]) : 1
    }
    for (const svg of document.querySelectorAll('svg')) {
      const rect = svg.getBoundingClientRect()
      if (!rect.width || !svg.checkVisibility()) continue
      let el: Element | null = svg
      while (el && el !== document.documentElement) {
        const cs = getComputedStyle(el)
        if (Number(cs.opacity) < 1 && !el.matches('[data-starting-style],[data-ending-style]')) {
          bad.push(`opacity ${cs.opacity} on ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`)
          break
        }
        el = el.parentElement
      }
      const color = getComputedStyle(svg).color
      if (alphaOf(color) < 1) bad.push(`translucent icon color ${color} in .${svg.parentElement?.className}`)
    }
    return [...new Set(bad)]
  })
}

async function checkNoOverflow(page: Page, selector: string): Promise<void> {
  const over = await page.evaluate((sel) => {
    const out: string[] = []
    for (const root of document.querySelectorAll(sel)) {
      for (const el of root.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        if (r.width && r.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()}.${el.className}`)
      }
    }
    return out.slice(0, 5)
  }, selector)
  assert(over.length === 0, `overflows the viewport: ${over.join(', ')}`)
}

/** Where an agent's request for help is, and the page's room, once it has stopped moving. */
async function helpCard(page: Page) {
  const card = page.locator('.browser-card')
  const buttons = [
    card.getByRole('button', { name: '接手' }),
    card.getByRole('button', { name: '不用了，讓它繼續' }),
  ] as const
  await card.waitFor()
  await page.waitForTimeout(400)
  const box = async (at: Locator) => {
    const found = await at.boundingBox()
    assert(found, 'not on screen')
    return found
  }
  return {
    buttons,
    stage: await box(page.locator('.browser-stage')),
    card: await box(card),
    take: await box(buttons[0]),
    dismiss: await box(buttons[1]),
  }
}

/** Over an agent's page: inside its room, which is as large as without the card, taking over at the far end. */
async function checkOverPage(page: Page) {
  const found = await helpCard(page)
  const { stage, card, take, dismiss } = found
  const bar = await page.locator('.browser-bar').boundingBox()
  assert(bar && Math.abs(bar.y + bar.height - stage.y) <= 1, 'the card pushes the page down')
  assert(
    card.x >= stage.x && card.y >= stage.y && card.x + card.width <= stage.x + stage.width,
    `the card is not over the page: ${JSON.stringify({ card, stage })}`,
  )
  assert(card.y + card.height <= stage.y + stage.height, 'the card goes past the foot of the page')
  assert(take.x >= dismiss.x + dismiss.width, 'taking over is not at the far end')
  return found
}

/** One action through the same endpoint the app uses, as the signed-in person. */
async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([n, i]) => {
      const res = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return res.text()
    },
    [name, input] as const,
  )
  const out = JSON.parse(r) as Outcome<T>
  if (!out.ok) throw new Error(`${name}: ${out.error.code} ${out.error.message}`)
  return out.value
}

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'aina-verify', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'aina-verify/1.0' } },
  })
  await client.connect(transport)
  return client
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
type ToolText = { content: { type: string; text: string }[] }

async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  const r = (await client.callTool({ name, arguments: args })) as ToolText
  return JSON.parse(r.content.map((c) => c.text).join('')) as Outcome<T>
}
const must = <T>(o: Outcome<T>): T => {
  if (!o.ok) throw new Error(`${o.error.code} ${o.error.message}`)
  return o.value
}

const steps: StepResult[] = []
let broken = false
async function step(page: Page, name: string, fn: () => Promise<void>) {
  if (broken) {
    steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
    return
  }
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    broken = true
    await shot(page, 'failure').catch(() => undefined)
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

type Read = { tab: string; url: string; page: string; title: string }
const refOf = (r: Read, like: RegExp) => {
  const line = r.page.split('\n').find((l) => like.test(l))
  const ref = line?.match(/\[(e\d+)\]/)?.[1]
  assert(ref, `nothing like ${like} in:\n${r.page}`)
  return ref
}

/** Notes the moment a spot of the picture turns light or dark. */
const watchSpot = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { spot: { dark: boolean; at: number; down: number } }
    const canvas = document.querySelector<HTMLCanvasElement>('.browser-screen canvas')
    const g = canvas?.getContext('2d')
    if (!canvas || !g) throw new Error('no picture')
    const dark = () =>
      (g.getImageData(Math.round(canvas.width * 0.9), Math.round(canvas.height * 0.9), 1, 1).data[0] ?? 0) < 128
    w.spot = { dark: dark(), at: 0, down: 0 }
    canvas.addEventListener('pointerdown', () => {
      w.spot.down = Date.now()
    })
    const look = () => {
      const now = dark()
      if (now !== w.spot.dark) Object.assign(w.spot, { dark: now, at: Date.now() })
      requestAnimationFrame(look)
    }
    look()
  })
const spot = (page: Page) =>
  page.evaluate(() => ({ ...(window as unknown as { spot: { dark: boolean; at: number; down: number } }).spot }))
async function turned(page: Page, before: number) {
  for (let i = 0; i < 100; i++) {
    const s = await spot(page)
    if (s.at > before) return s
    await page.waitForTimeout(20)
  }
  throw new Error('the picture did not change within 2 seconds')
}

/** How large the website is laid out, in its own pixels. */
const pageSize = (page: Page) =>
  page.locator('.browser-screen').evaluate((el) => ({
    width: Number(getComputedStyle(el).getPropertyValue('--page-w')),
    height: Number(getComputedStyle(el).getPropertyValue('--page-h')),
  }))
/** The website fills the room for it, to the pixel. */
async function checkFills(page: Page) {
  let last = ''
  for (let i = 0; i < 40; i++) {
    const [stage, canvas] = await Promise.all([
      page.locator('.browser-stage').boundingBox(),
      page.locator('.browser-screen canvas').boundingBox(),
    ])
    const size = await pageSize(page)
    last = JSON.stringify({ stage, canvas, size })
    const near = (a = 0, b = 0) => Math.abs(a - b) <= 1
    if (near(stage?.width, size.width) && near(stage?.height, size.height))
      if (near(canvas?.width, size.width) && near(canvas?.height, size.height)) return size
    await page.waitForTimeout(50)
  }
  throw new Error(`the page does not fill its room: ${last}`)
}

/** The person's own tab: no bar of words above or below, the picture from the address to the bottom. */
async function checkBare(page: Page) {
  assert((await page.locator('.browser-bar').count()) === 0, 'there is a bar over the own tab')
  await checkFills(page)
  const [address, stage, main] = await Promise.all(
    ['.browser-tools', '.browser-stage', '.browser-main'].map((s) => page.locator(s).boundingBox()),
  )
  assert(address && stage && main, 'nothing to measure')
  assert(Math.abs(address.y + address.height - stage.y) <= 1, 'something is between the address and the page')
  assert(Math.abs(stage.y + stage.height - (main.y + main.height)) <= 1, 'something is under the page')
}
const ringed = (page: Page) =>
  page.locator('.browser-screen').evaluate((el) => getComputedStyle(el, '::after').outlineStyle === 'solid')
async function tabTo(page: Page, className: string) {
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate((c) => document.activeElement?.className === c, className)) return
  }
  throw new Error(`Tab does not reach .${className}`)
}

const chromiums = () =>
  execFileSync('ps', ['-axo', 'command='], { maxBuffer: 1 << 26 })
    .toString()
    .split('\n')
    .filter((l) => l.includes(`--user-data-dir=${dataDir}`)).length

const server = startServer()
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const measured: string[] = []
try {
  await server.ready
  const setupLink = () => server.log().match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
  for (let i = 0; i < 50 && !setupLink(); i++) await new Promise((r) => setTimeout(r, 100))
  const setup = setupLink()
  assert(setup, 'no setup link in the startup log')
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  const pictures: number[] = []
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') pictures.push(payload.length)
    }),
  )
  let projectId = ''
  let mcp: Client | null = null
  let agentId = ''
  let token = ''
  let tab = ''
  let paneUrl = ''
  const client = () => {
    assert(mcp, 'no MCP client')
    return mcp
  }
  const use = async <T>(name: string, args: Record<string, unknown> = {}) =>
    must(await tool<T>(client(), name, { projectId, ...args }))
  const refused = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tool(client(), name, { projectId, ...args })
    assert(!r.ok, `${name} went through`)
    return r.error.message
  }
  const act = (args: Record<string, unknown>) => use<Read>('browser_act', { tab, reason: '看看這盞燈', ...args })
  const read = () => use<Read>('browser_read', { tab })

  /** Presses a place of the website through the picture of it. */
  const spotAt = async (p: Page, x: number, y: number) => {
    const box = await p.locator('.browser-screen canvas').boundingBox()
    const size = await pageSize(p)
    assert(box, 'no picture')
    return [box.x + (x / size.width) * box.width, box.y + (y / size.height) * box.height] as const
  }
  const pressAt = async (p: Page, x: number, y: number, more: Parameters<Page['mouse']['click']>[2] = {}) =>
    p.mouse.click(...(await spotAt(p, x, y)), more)
  const menu = page.getByRole('menu', { name: '網頁選單' })
  const pick = async (name: string | RegExp) => {
    await menu.getByRole('menuitem', { name }).click()
    await menu.waitFor({ state: 'detached' })
  }
  /** What a copy leaves on the clipboard, which it reaches a moment after the press. */
  const copied = async (press: () => Promise<unknown>) => {
    await page.evaluate(() => navigator.clipboard.writeText(''))
    await press()
    for (let i = 0; i < 40; i++) {
      const found = await page.evaluate(() => navigator.clipboard.readText())
      if (found) return found
      await page.waitForTimeout(25)
    }
    return ''
  }
  const bar = page.locator('.browser-bar')
  const log = page.locator('#node-details .browser-log')
  const detailsOf = (p: Page) => p.getByRole('button', { name: '詳細資訊', exact: true })

  await step(page, '小安建立瀏覽器節點，還沒有 AI 夥伴時詳細資訊寫明誰能用', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .click()
    await page.getByRole('menuitem', { name: '瀏覽器', exact: true }).click()
    await page.locator('.browser-new').waitFor()
    await page.keyboard.press('Enter')
    paneUrl = page.url()
    await detailsOf(page).click()
    await page.getByText('沒有 AI 夥伴能在這裡用瀏覽器。').waitFor()
    await shot(page, 'empty')
    await detailsOf(page).click()
  })

  await step(page, 'AI 夥伴預設有瀏覽器工具，本人在設定裡關掉就沒有，再打開就回來', async () => {
    agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    token = (
      await call<{ token: string }>(page, 'agents.issue_token', {
        agentId,
        name: null,
        expiresAt: null,
      })
    ).token
    mcp = await connect(`${BASE}/mcp`, token)
    const listed = async () => (await client().listTools()).tools.some((t) => t.name === 'browser_open')
    assert(await listed(), 'not there without anyone allowing it')
    await openSettings(page, 'AI 夥伴')
    const allow = settingsDialog(page).getByRole('switch', { name: '可以用瀏覽器' })
    assert(await allow.isChecked(), 'off by default')
    for (const on of [false, true]) {
      await allow.click()
      for (let i = 0; i < 40 && (await listed()) !== on; i++) await page.waitForTimeout(50)
      assert((await listed()) === on, `turned ${on ? 'on' : 'off'}, and the tools did not follow`)
    }
    await allow.scrollIntoViewIfNeeded()
    await dismissToasts(page)
    await shot(page, 'settings')
    await closeSettings(page)
  })

  await step(page, 'AI 夥伴打開網頁，畫面即時出現，按的位置有標記', async () => {
    const opened = await use<Read>('browser_open', { url: SITE, read: true })
    tab = opened.tab
    assert(opened.page.includes('橡木立燈'), opened.page)
    await page.locator('.browser-screen[data-ready] canvas').waitFor()
    await page.getByRole('img', { name: '瀏覽器畫面：木與光燈具' }).waitFor()
    // What was done is in the details, out of the way until asked for.
    assert((await log.count()) === 0, 'the record is on the page')
    await detailsOf(page).click()
    await log.getByText('打開 localhost').waitFor()
    await page.waitForTimeout(300)
    await watchSpot(page)
    const light = refOf(opened, /開燈看看/)
    const took: number[] = []
    for (let i = 0; i < 6; i++) {
      const at = Date.now()
      await act({ action: 'click', ref: light, reason: '看開燈的樣子' })
      took.push((await turned(page, at)).at - at)
      if (i === 0) {
        assert(await page.locator('.browser-point').count(), 'no ring where it pressed')
        await page.screenshot({ path: join(OUT, 'press.png') })
      }
    }
    measured.push(`agent calls browser_act → the press shows on the person's screen: ${took.join(', ')} ms`)
    assert(Math.max(...took) < 1000, `too slow: ${took}`)
    await log.getByText('點了「開燈看看」').first().waitFor()
    await log.getByText('看開燈的樣子').first().waitFor()
    await bar.getByText(`${AGENT} 正在操作`).waitFor()
    await page.getByRole('treeitem', { name: /AI 夥伴操作中/ }).waitFor()
    await shot(page, 'watching')
  })

  await step(page, 'AI 夥伴換成手機尺寸，看的人也看到手機的樣子，換回來就復原', async () => {
    const upright = (is: boolean) =>
      page.waitForFunction((want) => {
        const c = document.querySelector<HTMLCanvasElement>('.browser-screen canvas')
        return c && c.height > c.width === want
      }, is)
    await act({ action: 'resize', size: 'phone', reason: '看手機的樣子' })
    await upright(true)
    await act({ action: 'click', ref: refOf(await read(), /開燈看看/), reason: '按按看' })
    await page.locator('.browser-point').waitFor({ state: 'attached' })
    const [screen, picture] = await Promise.all([
      page.locator('.browser-screen').boundingBox(),
      page.locator('.browser-screen canvas').boundingBox(),
    ])
    assert(screen && picture, 'no picture')
    const shape = picture.width / picture.height
    assert(Math.abs(shape - 390 / 844) < 0.01, `the picture is stretched: ${shape}`)
    await log.getByText('換成手機尺寸').waitFor()
    await shot(page, 'agent-phone')
    await act({ action: 'resize', size: 'desktop', reason: '看完了' })
    await upright(false)
  })

  await step(page, '暫停在一秒內擋下新的動作，繼續後照常', async () => {
    const pause = bar.getByRole('button', { name: `暫停 ${AGENT}` })
    const at = Date.now()
    await pause.click()
    let message = ''
    while (!message) {
      const r = await tool(client(), 'browser_read', { projectId, tab })
      if (!r.ok) message = r.error.message
      assert(Date.now() - at < 1000, 'still working after a second')
    }
    measured.push(`press pause → the agent's next call is refused: ${Date.now() - at} ms`)
    assert(message.includes('已由使用者暫停'), message)
    await bar.getByText(`${AGENT} 已暫停`).waitFor()
    await shot(page, 'paused')
    await bar.getByRole('button', { name: `讓 ${AGENT} 繼續` }).click()
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    await read()
  })

  await step(page, 'AI 夥伴請人登入，人在別的頁面也會收到通知', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await use('browser_open', { url: `${SITE}/login`, tab })
    await use('request_help', { why: 'login', message: '請登入木與光的會員，我才能看購物車', waitSeconds: 0 })
    await page.locator('.aina-toast').getByText(`${AGENT} 請你幫忙`).waitFor()
    await page.getByRole('treeitem', { name: /等你處理/ }).waitFor()
    await page.locator('.aina-toast').getByRole('button', { name: '去看看' }).click()
    await page.getByRole('heading', { name: `${AGENT} 請你幫忙：要登入` }).waitFor()
    await page.getByRole('img', { name: '瀏覽器畫面：會員登入' }).waitFor()
    await page.locator('.aina-toast').first().waitFor({ state: 'detached' })
    await shot(page, 'help')
    await checkOverPage(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'help-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    await phone.page.goto(paneUrl)
    await phone.page.locator('.browser-screen[data-ready] canvas').waitFor()
    // A new device is told its account has no way back in, and that stands where the card does.
    const nag = phone.page.locator('.aina-toast')
    await nag.getByRole('button', { name: '關閉' }).tap()
    await nag.waitFor({ state: 'detached' })
    await shot(phone.page, 'help-phone')
    const { card, buttons } = await checkOverPage(phone.page)
    assert(card.x >= 0 && card.x + card.width <= 390, `the card is from ${card.x} to ${card.x + card.width}`)
    for (const button of buttons) {
      await button.tap({ trial: true })
      assert(((await pressableHeight(button)) ?? 0) >= 40, 'too small to press')
    }
    await phone.context.close()
  })

  await step(page, '接手後用滑鼠、鍵盤、中文輸入和貼上登入，AI 夥伴看不到', async () => {
    await page.locator('.browser-card').getByRole('button', { name: '接手' }).click()
    await bar.getByText(`你正在操作 ${AGENT} 的分頁`).waitFor()
    // Taken over, the website is laid out again to fill the room: a place measured before that is another place after.
    await checkFills(page)
    await pressAt(page, 200, 220)
    await page.keyboard.type('ann2')
    await page.keyboard.press('Backspace')
    // An input method, as the system drives one: composing, then settled.
    await ann.cdp.send('Input.imeSetComposition', { text: 'ㄒㄧㄠˇ', selectionStart: 4, selectionEnd: 4 })
    await ann.cdp.send('Input.imeSetComposition', { text: '小安', selectionStart: 2, selectionEnd: 2 })
    await ann.cdp.send('Input.insertText', { text: '小安' })
    await page.keyboard.press('Tab')
    await page.evaluate((secret) => {
      const data = new DataTransfer()
      data.setData('text/plain', secret)
      document.activeElement?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
    }, PASSWORD)
    await page.waitForTimeout(400)
    await shot(page, 'control')
    assert((await refused('browser_read', { tab })).includes('主人正在接手'), 'the agent could read')
    assert((await refused('browser_screenshot', { tab })).includes('主人正在接手'), 'the agent could look')
    await page.keyboard.press('Enter')
    await page.getByRole('img', { name: '瀏覽器畫面：購物車' }).waitFor()
    assert(logins[0] === `u=ann小安&p=${PASSWORD}`, `the site received ${logins[0]?.replace(PASSWORD, '***')}`)
    await bar.getByRole('button', { name: `交還給 ${AGENT}` }).click()
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    assert((await read()).page.includes('NT$1,290'), 'the agent does not see the cart')
  })

  await step(page, '付款先攔下，核准後只付一次', async () => {
    const pay = refOf(await read(), /確認付款/)
    const held = await refused('browser_act', { tab, action: 'click', ref: pay, reason: '結帳' })
    assert(held.includes('request_approval'), held)
    assert(paid() === 0, 'paid without asking')
    const asked = await use<{ approvalId: string; state: string }>('request_approval', {
      tab,
      ref: pay,
      kind: 'pay',
      what: '訂購一盞橡木立燈，送到台南',
      target: '木與光',
      amount: 'NT$1,290',
      waitSeconds: 0,
    })
    const card = page.locator('.browser-card')
    // What Aina saw of the page stands before anything the agent says about it.
    const seen = card.getByRole('term').filter({ hasText: '網站' }).locator('..')
    await seen.getByRole('definition').getByText('「確認付款」', { exact: true }).waitFor()
    assert((await seen.getByRole('definition').first().innerText()).startsWith('localhost'), 'not told which site')
    await shot(page, 'approval')
    const answer = use<{ state: string }>('request_approval', { approvalId: asked.approvalId, waitSeconds: 20 })
    await card.getByRole('button', { name: '核准這一次' }).click()
    assert((await answer).state === 'approved', 'not told of the approval')
    const pressed = { action: 'click', ref: pay, approvalId: asked.approvalId, reason: '你核准的訂單' }
    assert((await act(pressed)).title === '訂購完成', 'the order did not go through')
    await refused('browser_act', { tab, ...pressed })
    assert(paid() === 1, `${paid()} orders`)
    await log.getByText('你核准了「確認付款」').waitFor()
  })

  await step(page, '從密碼管理器填護照號碼：第一次先問人，AI 夥伴從頭到尾看不到', async () => {
    // Over plain HTTP only where an admin has opened the address, which nobody can for this machine itself.
    const db = openDb(join(dataDir, 'aina.db'))
    db.run(
      "INSERT INTO open_addresses (id, host, ports, browser, terminal, automation, added_by, at) VALUES ('adr_shop', 'localhost', ?, 1, 0, 0, (SELECT id FROM users LIMIT 1), 'T')",
      [JSON.stringify([shop.port])],
    )
    db.close()
    await call(page, 'secrets.save_mine', {
      ...{ kind: 'identity', name: '我的護照', sites: null, agents: true },
      fields: [
        { name: '護照英文姓', kind: 'text', value: 'LIN' },
        { name: '護照號碼', kind: 'hidden', value: PASSPORT },
      ],
    })
    type Items = { secrets: { id: string; name: string; fields: { name: string; value?: string }[] }[] }
    const listed = must(await tool<Items>(client(), 'list_secrets', {})).secrets.find((s) => s.name === '我的護照')
    assert(listed, 'the item is not listed')
    const secretId = listed.id
    const item = must(await tool<Items>(client(), 'list_secrets', { secretId })).secrets[0]
    assert(item?.fields.find((f) => f.name === '護照英文姓')?.value === 'LIN', 'its text cannot be read')
    const heard = [JSON.stringify(item)]
    const form = await use<Read>('browser_open', { url: `${SITE}/checkin`, tab, read: true })
    const [name, number] = [refOf(form, /textbox "英文姓"/), refOf(form, /textbox "護照號碼"/)]
    await act({ action: 'type', ref: name, text: 'LIN' })
    const fill = { action: 'fill', ref: number, secretId, field: '護照號碼', reason: '線上報到' }
    const held = await refused('browser_act', { tab, ...fill })
    assert(held.includes('request_approval'), held)
    const ask = { tab, ref: number, secretId, what: '幫你線上報到', waitSeconds: 0 }
    await use('request_approval', ask)
    const card = page.locator('.browser-card')
    await card.getByText(SITE, { exact: true }).waitFor()
    await card.getByText('護照號碼', { exact: true }).waitFor()
    await shot(page, 'fill-ask')
    await card.getByRole('button', { name: '同意', exact: true }).click()
    await card.waitFor({ state: 'detached' })
    heard.push(JSON.stringify(await act({ ...fill, read: true })))
    const filled = refOf(await read(), /確認資料/)
    const { approvalId } = await use<{ approvalId: string }>('request_approval', {
      ...{ tab, ref: filled, kind: 'send', what: '送出報到資料', waitSeconds: 0 },
    })
    await card.getByRole('button', { name: '核准這一次' }).click()
    const done = await act({ action: 'click', ref: filled, approvalId, read: true })
    heard.push(JSON.stringify(done))
    assert(checkins[0] === `LIN ${PASSPORT}`, 'the site did not get what was filled in')
    assert(done.title === '請確認' && done.page.includes('座位 12A'), done.page)
    const looked = (await client().callTool({ name: 'browser_screenshot', arguments: { projectId, tab } })) as {
      content: { type: string; data?: string }[]
    }
    const picture = looked.content.find((c) => c.type === 'image')?.data
    assert(picture, 'no picture')
    await Bun.write(join(OUT, 'fill-agent-sees.jpg'), Buffer.from(picture, 'base64'))
    assert(!heard.some((h) => h.includes(PASSPORT)), 'the agent was told the number')
    await log.getByText('我的護照').first().waitFor()
    await shot(page, 'fill-done')
  })

  await step(page, '下載進檔案庫，再從檔案庫交給網頁', async () => {
    const cart = await use<Read>('browser_open', { url: `${SITE}/cart`, tab, read: true })
    await act({ action: 'click', ref: refOf(cart, /下載估價單/), reason: '留一份估價單' })
    await log.getByText('下載了 估價單.csv，放在檔案庫').waitFor()
    const { files } = await call<{ files: { name: string; folder: string }[] }>(page, 'files.list', { projectId })
    assert(files[0]?.name === '估價單.csv' && files[0].folder === '瀏覽器下載', JSON.stringify(files))
    await use('browser_open', { url: `${SITE}/service`, tab })
    await bar.getByRole('button', { name: `接手 ${AGENT} 的分頁` }).click()
    await bar.getByText(`你正在操作 ${AGENT} 的分頁`).waitFor()
    await page.getByRole('img', { name: '瀏覽器畫面：客服' }).waitFor()
    await checkFills(page)
    await pressAt(page, 90, 188)
    const card = page.locator('.browser-card')
    await card.getByRole('heading', { name: '網頁要你選檔案' }).waitFor()
    await card.getByRole('radio', { name: /估價單/ }).check()
    await shot(page, 'chooser')
    await card.getByRole('button', { name: '交給網頁' }).click()
    await card.waitFor({ state: 'detached' })
    for (let i = 0; i < 50 && !uploads.length; i++) await page.waitForTimeout(50)
    assert(uploads[0]?.includes('橡木立燈,1290'), `the site received ${uploads[0]}`)
    await bar.getByRole('button', { name: `交還給 ${AGENT}` }).click()
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await log.waitFor({ state: 'detached' })
  })

  await step(page, '自己開的分頁不用接手就能操作，延遲在一秒內', async () => {
    await page.getByRole('button', { name: '新分頁', exact: true }).click()
    await page.getByRole('combobox', { name: '網址', exact: true }).fill(SITE)
    await page.keyboard.press('Enter')
    await page.getByRole('img', { name: '瀏覽器畫面：木與光燈具' }).waitFor()
    await checkBare(page)
    await page.waitForTimeout(300)
    await watchSpot(page)
    const took: number[] = []
    for (let i = 0; i < 6; i++) {
      const at = Date.now()
      await pressAt(page, 480, 194)
      const s = await turned(page, at)
      took.push(s.at - s.down)
    }
    measured.push(`press on the picture → the picture changes: ${took.join(', ')} ms`)
    assert(Math.max(...took) < 1000, `too slow: ${took}`)
    assert((await refused('browser_read', { tab: 't2' })).includes('沒有分頁'), 'the agent reads the person’s tab')
    const typing = page.getByRole('textbox', { name: '輸入到網頁', description: /按 F6 離開/ })
    assert(await typing.evaluate((el) => el === document.activeElement), 'the keyboard is not on the page')
    assert(!(await ringed(page)), 'a press with the mouse draws the focus ring')
    await page.keyboard.press('F6')
    assert(
      await page.evaluate(() => document.activeElement?.closest('.browser-omnibox') !== null),
      'F6 does not leave the page',
    )
    await tabTo(page, 'browser-field')
    assert(await ringed(page), 'no focus ring after moving there by keyboard')
    await shot(page, 'keyboard-focus')
    await pressAt(page, 700, 600)
    assert(!(await ringed(page)), 'the ring stays after a press with the mouse')
    await detailsOf(page).click()
    await page.getByText('AI 夥伴看不到你的分頁，但會共用登入狀態。').waitFor()
    await page.locator('#node-details').getByText('鍵盤輸入會送到網頁，按 F6 離開。').waitFor()
    await shot(page, 'own-details')
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await page.locator('#node-details').waitFor({ state: 'detached' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'desktop-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    // On their own page, what an agent asks stands above the page and covers none of it.
    await use('request_help', { why: 'login', message: '請再登入一次', waitSeconds: 0 })
    const { stage, card, take, dismiss } = await helpCard(page)
    assert(card.y + card.height <= stage.y + 1, `the card reaches ${card.y + card.height}, the page ${stage.y}`)
    assert(take.x < dismiss.x, 'the buttons changed places')
    await page.locator('.browser-card').getByRole('button', { name: '不用了，讓它繼續' }).click()
    await page.locator('.browser-card').waitFor({ state: 'detached' })
    await page.locator('.aina-toast').first().waitFor({ state: 'detached' })
  })

  await step(page, '網頁跟著瀏覽器區域變大變小', async () => {
    const before = await checkFills(page)
    await page.setViewportSize({ width: 1700, height: 1000 })
    const wide = await checkFills(page)
    assert(
      wide.width > before.width && wide.height > before.height,
      `${JSON.stringify(before)} → ${JSON.stringify(wide)}`,
    )
    await page.waitForTimeout(300)
    await shot(page, 'filled')
    await page.setViewportSize({ width: 1360, height: 860 })
    await checkFills(page)
  })

  await step(page, '右鍵選單：在新分頁開啟、複製、搜尋，也能用鍵盤複製', async () => {
    await ann.context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const tabs = page.locator('.browser-tab')
    const shown = page.locator('.browser-tab[data-shown] .browser-tab-title')
    const count = await tabs.count()

    // A link: opens behind the page in front, like in any browser.
    await pressAt(page, 218, 36, { button: 'right' })
    await menu.waitFor()
    await shot(page, 'menu-link')
    await pick('在新分頁開啟連結')
    await page.locator('.browser-tab-title', { hasText: '會員登入' }).waitFor()
    assert((await tabs.count()) === count + 1, 'no tab was added')
    assert((await shown.innerText()) === '木與光燈具', `shows ${await shown.innerText()}`)
    await pressAt(page, 218, 36, { button: 'right' })
    const address = await copied(() => pick('複製連結網址'))
    assert(address === `${SITE}/login`, `copied ${address}`)

    // The middle button and Ctrl do the same without the menu.
    await pressAt(page, 218, 36, { button: 'middle' })
    await page.waitForFunction((n) => document.querySelectorAll('.browser-tab').length === n, count + 2)
    await page.waitForTimeout(400)
    assert((await shown.innerText()) === '木與光燈具', 'the new tab came to the front')

    // Words: selected with two clicks, then copied by the menu, by keys, and searched for.
    await pressAt(page, 60, 414, { clickCount: 2 })
    await pressAt(page, 60, 414, { button: 'right' })
    await menu.waitFor()
    await shot(page, 'menu-text')
    const word = await copied(() => pick('複製'))
    assert(word.length > 0 && '橡木立燈'.includes(word), `copied「${word}」`)
    const byKeys = await copied(() => page.keyboard.press('ControlOrMeta+c'))
    assert(byKeys === word, `by keys: 「${byKeys}」`)

    // Without the clipboard a page on plain HTTP does not have.
    await page.evaluate(async () => {
      await navigator.clipboard.writeText('舊的')
      Object.assign(window, { kept: navigator.clipboard })
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    })
    await pressAt(page, 60, 414, { button: 'right' })
    await pick('複製')
    await page.waitForTimeout(200)
    const kept = await page.evaluate(async () => {
      Reflect.deleteProperty(navigator, 'clipboard')
      return navigator.clipboard.readText()
    })
    assert(kept === word, `without the clipboard: 「${kept}」`)

    // The search itself is stopped here: no test opens a real website.
    let asked = ''
    await page.route('**/api/actions/browser.visit', async (route) => {
      asked = String((route.request().postDataJSON() as { url: string }).url)
      await route.fulfill({ json: { ok: true, value: { tab: 'none' } } })
    })
    await pressAt(page, 60, 414, { button: 'right' })
    await pick(`用 Google 搜尋「${word}」`)
    await page.waitForTimeout(200)
    await page.unroute('**/api/actions/browser.visit')
    assert(asked === `https://www.google.com/search?q=${encodeURIComponent(word)}`, `asked for ${asked}`)
    await dismissToasts(page)
    await page.locator('.browser-tab-title', { hasText: '木與光燈具' }).click()
    await shown.filter({ hasText: '木與光燈具' }).waitFor()
    await page.getByRole('img', { name: /木與光燈具/ }).waitFor()

    // Nothing in particular: the page itself.
    await pressAt(page, 600, 600)
    await pressAt(page, 600, 600, { button: 'right' })
    assert(await menu.getByRole('menuitem', { name: '上一頁' }).isDisabled(), 'there is a page to go back to')
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    assert(await page.evaluate(() => document.activeElement?.className === 'browser-field'), 'the keyboard is lost')
  })

  await step(page, '開發者工具：主控台、網路、執行程式，內容都是純文字，高度可以調', async () => {
    const tools = page.getByRole('region', { name: '開發者工具' })
    const go = async (url: string) => {
      await page.getByRole('combobox', { name: '網址', exact: true }).fill(url)
      await page.keyboard.press('Enter')
    }
    await go(`${SITE}/remote`)
    await page.getByRole('img', { name: '瀏覽器畫面：燈光遙控' }).waitFor()
    const before = await checkFills(page)

    // Opened after the page said it all.
    await page.keyboard.press('F12')
    await tools.waitFor()
    await tools.getByText('遙控器已連線').waitFor()
    await tools.getByText('電池剩下 12%').waitFor()
    await tools.getByText('<img src=x onerror="document.title=1"> 只是一段文字').waitFor()
    assert((await tools.locator('img, a, iframe').count()) === 0, 'something of the page became a part of this one')
    const small = await checkFills(page)
    assert(small.height < before.height && small.width === before.width, `${JSON.stringify(small)}`)

    // An error of the page, counted, and an object opened twice.
    await pressAt(page, 80, 194)
    await tools.getByText('Uncaught ReferenceError: dim is not defined').waitFor()
    await tools.getByRole('img', { name: '2 個錯誤' }).waitFor()
    await pressAt(page, 260, 194)
    await tools.getByText('換成情境').waitFor()
    await tools.getByRole('button', { name: /lamp: '橡木立燈'/ }).click()
    await tools
      .getByRole('button', { name: /'客廳', '書房'/ })
      .last()
      .click()
    await tools.getByText("1: '書房'").waitFor()

    const prompt = tools.getByRole('textbox', { name: '執行 JavaScript' })
    await prompt.fill('document.title')
    await prompt.press('Enter')
    await tools.locator('[data-type="result"]', { hasText: '燈光遙控' }).waitFor()
    await prompt.press('ArrowUp')
    assert((await prompt.inputValue()) === 'document.title', 'the last command does not come back')
    await prompt.fill('')
    await shot(page, 'devtools-console')

    await tools.getByRole('searchbox', { name: '篩選' }).fill('電池')
    await tools.getByText('遙控器已連線').waitFor({ state: 'detached' })
    await tools.getByRole('searchbox', { name: '篩選' }).fill('')
    await tools.getByRole('combobox', { name: '層級' }).selectOption('error')
    await tools.getByText('電池剩下 12%').waitFor({ state: 'detached' })
    await tools.getByRole('combobox', { name: '層級' }).selectOption('info')
    await tools.getByText('電池剩下 12%').waitFor()

    // The network: the keyboard goes between the two, and a request opens beside the list.
    await tools.getByRole('tab', { name: /主控台/ }).focus()
    await page.keyboard.press('ArrowRight')
    assert((await tools.getByRole('tab', { name: '網路' }).getAttribute('aria-selected')) === 'true', 'not moved')
    await bar.page().getByRole('button', { name: '重新整理', exact: true }).first().click()
    await tools.getByRole('button', { name: 'remote', exact: true }).waitFor()
    await tools.locator('tr[data-bad]', { hasText: 'firmware' }).waitFor()
    await pressAt(page, 260, 194)
    await tools.getByRole('button', { name: 'POST scene' }).click()
    await tools.getByText('回應標頭').waitFor()
    await tools.getByRole('button', { name: '讀取內容' }).click()
    await tools.locator('pre', { hasText: '"scene": "晚餐"' }).waitFor()
    await shot(page, 'devtools-network')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'devtools-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))

    // Moved by keys and by dragging; the page follows, and the height is still there after closing.
    const grip = tools.getByRole('separator', { name: '調整開發者工具的高度' })
    const height = async () => Math.round((await tools.boundingBox())?.height ?? 0)
    const first = await height()
    await grip.press('ArrowUp')
    assert((await height()) === first + 24, `${first} → ${await height()}`)
    const at = await grip.boundingBox()
    assert(at, 'no grip')
    await page.mouse.move(at.x + 300, at.y + 4)
    await page.mouse.down()
    await page.mouse.move(at.x + 300, at.y - 56, { steps: 6 })
    await page.mouse.up()
    assert((await height()) === first + 84, `dragged to ${await height()}, not ${first + 84}`)
    await checkFills(page)

    await tools.getByRole('button', { name: '關閉開發者工具' }).click()
    await tools.waitFor({ state: 'detached' })
    const more = page.getByRole('button', { name: '更多' })
    assert(await more.evaluate((el) => el === document.activeElement), 'the keyboard is lost')
    assert((await checkFills(page)).height === before.height, 'the page does not get its room back')
    await pressAt(page, 600, 500, { button: 'right' })
    await pick('檢查')
    await tools.getByText('遙控器已連線').waitFor()
    assert((await height()) === first + 84, 'the height was not remembered')

    // A page that never stops talking: the picture and the person's clicks do not wait for it.
    await go(SITE)
    await page.getByRole('img', { name: '瀏覽器畫面：木與光燈具' }).waitFor()
    await prompt.fill("setInterval(() => { for (let i = 0; i < 200; i++) console.log('說個不停', { i }) }, 20)")
    await prompt.press('Enter')
    await tools.getByRole('button', { name: /^顯示更早的/ }).waitFor()
    await watchSpot(page)
    const took: number[] = []
    for (let i = 0; i < 6; i++) {
      const at = Date.now()
      await pressAt(page, 480, 194)
      const s = await turned(page, at)
      took.push(s.at - s.down)
    }
    measured.push(`the same with 10,000 messages a second in the open console: ${took.join(', ')} ms`)
    assert(Math.max(...took) < 1000, `too slow: ${took}`)
    await go(`${SITE}/remote`)
    await page.getByRole('img', { name: '瀏覽器畫面：燈光遙控' }).waitFor()
    await page.keyboard.press('F12')
    await tools.waitFor({ state: 'detached' })
  })

  await step(page, 'AI 夥伴讀得到自己分頁的主控台和請求，讀不到標頭，也讀不到人接手時發生的事', async () => {
    type Tools = { console?: string; network?: string; notice: string }
    const look = (show: string) => use<Tools>('browser_devtools', { tab, show })
    await use('browser_open', { url: `${SITE}/remote`, tab })
    const lines = (await look('console')).console ?? ''
    assert(
      lines.includes(SAID) && lines.includes('遙控器已連線') && lines.includes('電池剩下 12%'),
      `console:\n${lines}`,
    )
    const pressed = await act({ action: 'click', ref: refOf(await read(), /調暗/) })
    assert('console' in pressed, `no word of the new error: ${JSON.stringify(pressed).slice(0, 300)}`)
    await use('browser_open', { url: `${SITE}/remote`, tab })
    await page.waitForTimeout(300)
    const requests = (await look('network')).network ?? ''
    assert(requests.includes('404') && requests.includes('/firmware?token=***'), `network:\n${requests}`)
    assert(!/member=1|cookie|user-agent/i.test(requests) && !requests.includes(TOKEN), `network:\n${requests}`)

    // What the site answered is the person's to open up, for this tab and this site.
    const firmware = Number(requests.match(/^(\d+) GET \S+\/firmware/m)?.[1])
    const answered = async () =>
      (await use<{ request?: string }>('browser_devtools', { tab, show: 'request', request: firmware })).request ?? ''
    assert(!(await answered()).includes('沒有這一頁'), 'told before anybody agreed')
    const asked = await use<{ approvalId: string }>('request_approval', {
      ...{ tab, request: firmware, what: '看韌體查詢回了什麼', waitSeconds: 0 },
    })
    const card = page.locator('.browser-card')
    await card.getByRole('heading', { name: `${AGENT} 想讀取網站的回應內容` }).waitFor()
    await card.getByText(SITE, { exact: true }).waitFor()
    await card.getByText('「看韌體查詢回了什麼」').waitFor()
    await shot(page, 'contents-ask')
    await card.getByRole('button', { name: '同意', exact: true }).click()
    await card.waitFor({ state: 'detached' })
    const agreed = await use<{ state: string }>('request_approval', { approvalId: asked.approvalId, waitSeconds: 0 })
    assert(agreed.state === 'approved', agreed.state)
    const told = await answered()
    assert(told.includes('沒有這一頁') && told.includes('一般網站送出的內容不提供'), `request:\n${told}`)
    assert(!told.includes(TOKEN), `request:\n${told}`)

    await page.getByRole('button', { name: new RegExp(`燈光遙控.*${AGENT}`) }).click()
    await page.getByRole('img', { name: '瀏覽器畫面：燈光遙控' }).waitFor()
    await page.keyboard.press('F12')
    const tools = page.getByRole('region', { name: '開發者工具' })
    await tools.getByText('接手後才能在這裡執行 JavaScript。').waitFor()
    await bar.getByRole('button', { name: `接手 ${AGENT} 的分頁` }).click()
    const prompt = tools.getByRole('textbox', { name: '執行 JavaScript' })
    await prompt.fill(`console.log('${TOKEN}'); fetch('/mine-only'); document.cookie`)
    await prompt.press('Enter')
    await tools.locator('[data-type="message"]', { hasText: TOKEN }).waitFor()
    await bar.getByRole('button', { name: `交還給 ${AGENT}` }).click()
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    const after = JSON.stringify([await look('console'), await look('network')])
    assert(after.includes('遙控器已連線'), after)
    assert(!after.includes(TOKEN) && !after.includes('mine-only'), `the agent sees:\n${after}`)
    await page.keyboard.press('F12')
    await detailsOf(page).click()
    await log.getByText(`你同意讀取 ${new URL(SITE).host} 的回應內容`, { exact: true }).waitFor()
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await log.waitFor({ state: 'detached' })
    // Two windows of one person on the same tab would both set its size: the phone comes next.
    await page.locator('.browser-tab:not([data-group])', { hasText: '燈光遙控' }).click()
    await bar.waitFor({ state: 'detached' })
  })

  await step(page, 'AI 夥伴測自己寫的 APP：從主控台找到錯在哪一行，修好再試；畫面寫明是誰的身分', async () => {
    type App = { repo: string; folder: string }
    type Made = { id: string }
    const basis = async () => (await use<{ basis: number }>('get_project')).basis
    const create = async (kind: string, title: string) =>
      (await use<Made>('create_node', { basis: await basis(), parentId: null, kind, title, reason: '算燈具的錢' })).id
    const lamps = await create('database', '燈具')
    const rows = [{ cells: { 名稱: '橡木立燈 3,200 元' } }, { cells: { 名稱: '黃銅壁燈 1,850 元' } }]
    await use('write_rows', { nodeId: lamps, basis: await basis(), rows, reason: '看中的兩盞' })
    const budget = await create('app', '燈具預算')
    const { repo, folder } = await use<App>('get_app', { nodeId: budget })

    const home = join(work, 'agent')
    mkdirSync(home)
    const person = { NAME: AGENT, EMAIL: 'agent@example.test' }
    const env = {
      ...{ PATH: process.env.PATH ?? '', HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
      ...Object.fromEntries(
        ['AUTHOR', 'COMMITTER'].flatMap((w) => Object.entries(person).map(([k, v]) => [`GIT_${w}_${k}`, v])),
      ),
    }
    // Not the synchronous kind: the page this script drives would stand still meanwhile.
    const git = (...args: string[]) =>
      new Promise<void>((resolve, reject) => {
        const proc = spawn('git', args, { cwd: home, env, stdio: 'ignore' })
        proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}`))))
      })
    const push = async (column: string, message: string) => {
      const files = {
        'aina.json': JSON.stringify({ read: [lamps], write: [], files: false }),
        'src/main.tsx': budgetPage(lamps, column),
      }
      for (const [name, body] of Object.entries(files)) {
        const path = join(home, 'repo', folder, name)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, body)
      }
      await git('-C', 'repo', 'add', '-A')
      await git('-C', 'repo', 'commit', '-qm', message)
      await git('-C', 'repo', 'push', '-q', 'origin', 'main')
    }
    await git('clone', '-q', repo.replace('://', `://agent:${token}@`), 'repo')
    await push('品名', '列出燈具和總價')

    type Tools = { console: string; network: string; request: string }
    const app = { nodeId: budget, version: 'preview' }
    const opened = await use<Read & { version: number }>('browser_open', { app })
    const own = opened.tab
    const look = (more: object) => use<Tools>('browser_devtools', { tab: own, ...more })
    const wrong = (await look({ show: 'console', level: 'error', waitSeconds: 5 })).console
    assert(/TypeError[\s\S]*main\.tsx:\d+:\d+/.test(wrong), `the agent is not told what is wrong:\n${wrong}`)
    const list = (await look({ show: 'network' })).network
    const n = Number(list.match(/(\d+) POST \S+database\.query/)?.[1])
    assert((await look({ show: 'request', request: n })).request.includes('橡木立燈'), list)

    await push('名稱', '欄位名稱改對')
    const mended = await use<Read & { version: number }>('browser_open', { app, tab: own })
    assert(mended.version === opened.version + 1, `version ${mended.version} after ${opened.version}`)
    let shown = ''
    for (let i = 0; i < 40 && !shown.includes('5,050'); i++) {
      shown = (await use<Read>('browser_read', { tab: own })).page
      await page.waitForTimeout(100)
    }
    assert(shown.includes('5,050') && shown.includes(`${AGENT} 的燈具預算`), shown)

    await page.getByRole('button', { name: new RegExp(`燈具預算.*${AGENT}`) }).click()
    await page.getByRole('img', { name: '瀏覽器畫面：燈具預算' }).waitFor()
    await bar
      .getByText(`測試 APP「燈具預算」第 ${mended.version} 版（還沒上線，只能讀取）。APP 把 ${AGENT} 當成登入的人。`)
      .waitFor()
    await page.waitForTimeout(600)
    await shot(page, 'own-page')
    await detailsOf(page).click()
    await log.getByText('打開「燈具預算」來測試').first().waitFor()
    await detailsOf(page).click()

    // Its own address stays closed to the person's tab, which would be them and not the agent.
    const address = page.getByRole('combobox', { name: '網址', exact: true })
    const url = await address.inputValue()
    await page.getByRole('button', { name: '新分頁', exact: true }).click()
    await address.fill(url)
    await address.press('Enter')
    await page.getByRole('heading', { name: '這個網址不能打開' }).waitFor()
    await page
      .locator('.browser-trouble')
      .getByText(/^localhost/)
      .waitFor()
    await page.getByRole('button', { name: new RegExp(`燈具預算.*${AGENT}`) }).click()

    await bar.getByRole('button', { name: `接手 ${AGENT} 的分頁` }).click()
    await bar.getByText(`APP 把你當成 ${AGENT}，不是你自己。`).waitFor()
    await page.waitForTimeout(600)
    await shot(page, 'own-page-taken')
    const wide = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(900)
    await checkNoOverflow(page, '.browser-bar')
    await shot(page, 'own-page-mobile')
    if (wide) await page.setViewportSize(wide)
    await bar.getByRole('button', { name: `交還給 ${AGENT}` }).click()
    await bar.getByRole('button', { name: `暫停 ${AGENT}` }).waitFor()
    assert((await use<Read>('browser_read', { tab: own })).url === mended.url, 'not back where it was')
    await use('browser_act', { tab: own, action: 'close', reason: '測完了' })
    await page.locator('.browser-tab:not([data-group])', { hasText: '燈光遙控' }).click()
    await bar.waitFor({ state: 'detached' })
  })

  await step(page, '阿寶只看得到小安的 AI 夥伴正在用，看不到畫面和紀錄', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    const bob = await open(browser)
    await bob.page.goto(BASE + invite.path)
    await bob.page.locator('input[name="displayName"]').fill('阿寶')
    await bob.page.locator('input[name="password"]').fill('correct horse battery 8')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId, username: 'bob', role: 'develop' })
    await read()
    await bob.page.goto(paneUrl)
    await detailsOf(bob.page).click()
    await bob.page.getByText('小安 的 AI 夥伴正在使用瀏覽器').waitFor()
    assert((await bob.page.locator('.browser-screen').count()) === 0, 'sees a picture')
    await bob.page.getByText('還沒有動作。').waitFor()
    const body = await bob.page.locator('main').innerText()
    for (const theirs of ['木與光', AGENT, '估價單', 'localhost']) {
      assert(!body.includes(theirs), `sees「${theirs}」`)
    }
    await shot(bob.page, 'others')
    await bob.context.close()
  })

  await step(page, '手機深色：全寬畫面、紀錄在詳細資訊，接手後換成手機版面，可以點和打字', async () => {
    await use('browser_open', { url: `${SITE}/login`, tab })
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(paneUrl)
    const pickTab = async (title: string) => {
      await m.locator('.browser-count').tap()
      const list = m.getByRole('dialog', { name: /個分頁$/ })
      await list.locator('li[data-group]', { hasText: title }).locator('.browser-list-pick').first().tap()
      await list.waitFor({ state: 'detached' })
    }
    await pickTab('會員登入')
    await m.locator('.browser-screen[data-ready] canvas').waitFor()
    const width = (await m.locator('.browser-screen').boundingBox())?.width ?? 0
    assert(width >= 388 && width <= 390, `the picture is ${width} wide`)
    await shot(m, 'mobile-dark')
    await detailsOf(m).tap()
    await m.locator('#node-details .browser-log').waitFor()
    await m.waitForTimeout(500)
    await checkNoOverflow(m, '#node-details .panel-body')
    await shot(m, 'mobile-details')
    await m.getByRole('button', { name: '關閉詳細資訊' }).tap()
    await m.locator('#node-details').waitFor({ state: 'detached' })
    await m
      .locator('.browser-bar')
      .getByRole('button', { name: `接手 ${AGENT} 的分頁` })
      .tap()
    const canvas = m.locator('.browser-screen canvas')
    await m.waitForFunction(() => {
      const c = document.querySelector<HTMLCanvasElement>('.browser-screen canvas')
      return c && c.height > c.width
    })
    await m.waitForTimeout(500)
    const box = await canvas.boundingBox()
    assert(box, 'no picture')
    // The developer tools take the place of the page.
    const more = m.getByRole('button', { name: '更多' })
    await more.tap()
    await m.getByRole('menuitem', { name: '開發者工具' }).tap()
    const tools = m.getByRole('region', { name: '開發者工具' })
    const prompt = tools.getByRole('textbox', { name: '執行 JavaScript' })
    await m
      .locator('.browser-bar')
      .getByRole('button', { name: `交還給 ${AGENT}` })
      .tap({ trial: true })
    await prompt.fill("console.warn('手機上也看得到', { width: innerWidth })")
    await prompt.press('Enter')
    await tools.locator('[data-type="message"]', { hasText: '手機上也看得到' }).waitFor()
    await prompt.blur()
    await checkNoOverflow(m, '.devtools')
    await shot(m, 'mobile-devtools')
    await tools.getByRole('button', { name: '關閉開發者工具' }).tap()
    await tools.waitFor({ state: 'detached' })
    // The account field: under the header, the heading and its label.
    await m.touchscreen.tap(box.x + box.width / 2, box.y + 72 + 16 + 48 + 16 + 29 + 23)
    await m.waitForTimeout(200)
    await m.getByRole('button', { name: '鍵盤' }).tap()
    await m.locator('.browser-field').pressSequentially('ann')
    await phone.cdp.send('Input.insertText', { text: '手機' })
    await m.waitForTimeout(400)
    await shot(m, 'mobile-control')
    // A finger that stays opens the menu.
    const link = { x: box.x + 122, y: box.y + 36 }
    const finger = (type: 'touchStart' | 'touchEnd') =>
      phone.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [link] : [] })
    await finger('touchStart')
    await m.getByRole('menu', { name: '網頁選單' }).waitFor()
    await finger('touchEnd')
    await m.waitForTimeout(300)
    await m.getByRole('menuitem', { name: '複製連結網址' }).waitFor()
    await shot(m, 'mobile-menu')
    await m.keyboard.press('Escape')
    await m.getByRole('menu', { name: '網頁選單' }).waitFor({ state: 'detached' })
    // Their own tab: the page has all the room below the address.
    await m.locator('.browser-count').tap()
    const own = m.locator('.browser-list li:not([data-group]) .browser-list-pick').first()
    await own.tap()
    await m.locator('.browser-list').waitFor({ state: 'detached' })
    await m.getByRole('button', { name: '鍵盤' }).waitFor()
    await checkBare(m)
    await more.tap()
    await m.getByRole('menuitemcheckbox', { name: '電腦版面' }).waitFor()
    await m.keyboard.press('Escape')
    await m.waitForTimeout(500)
    await shot(m, 'mobile-own-dark')
    await m.emulateMedia({ colorScheme: 'light' })
    await shot(m, 'mobile-own-light')
    await m.emulateMedia({ colorScheme: 'dark' })
    await checkNoOverflow(m, '.browser-tools')
    await pickTab('會員登入')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await m
      .locator('.browser-bar')
      .getByRole('button', { name: `交還給 ${AGENT}` })
      .tap()
    await m
      .locator('.browser-bar')
      .getByRole('button', { name: `暫停 ${AGENT}` })
      .waitFor()
    const seen = await read()
    assert(!seen.page.includes('ann手機') && seen.page.includes('不提供'), `the agent sees:\n${seen.page}`)
    await phone.context.close()
  })

  await step(page, '關掉它的瀏覽器後，工具和分頁都立刻消失', async () => {
    await call(page, 'agents.update', { agentId, name: AGENT, canCreateProjects: true, canBrowse: false })
    const r = await tool(client(), 'browser_read', { projectId, tab })
    assert(!r.ok && r.error.code === 'not_found', JSON.stringify(r))
    assert(!(await client().listTools()).tools.some((t) => t.name === 'browser_open'), 'still listed')
  })

  await (mcp as Client | null)?.close()

  await step(page, '關掉伺服器後沒有留下 Chromium，資料夾和紀錄裡都沒有密碼', async () => {
    assert(chromiums() > 0, 'no agent browser was running, so this proves nothing')
    await stopServer(server)
    assert(chromiums() === 0, `${chromiums()} left`)
    const needles = [PASSWORD, encodeURIComponent(PASSWORD), 'horse-7', SAID, PASSPORT].flatMap((s) => [
      Buffer.from(s),
      Buffer.from(s, 'utf16le'),
    ])
    let looked = 0
    for (const name of readdirSync(dataDir, { recursive: true }) as string[]) {
      const path = join(dataDir, name)
      if (!statSync(path).isFile()) continue
      looked++
      const bytes = readFileSync(path)
      assert(!needles.some((n) => bytes.includes(n)), `the password or what the console said is in ${name}`)
    }
    assert(looked > 20, `only ${looked} files`)
    for (const s of ['horse-7', SAID, TOKEN, PASSPORT]) assert(!server.log().includes(s), `${s} is in the server log`)
  })
  await browser.close()
  const kb = pictures.toSorted((a, b) => a - b).map((n) => Math.round(n / 1024))
  measured.push(`${kb.length} pictures, middle ${kb[kb.length >> 1]} KB, largest ${kb.at(-1)} KB`)
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  await shop.stop(true)
  rmSync(work, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(
  `\nbrowser: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
for (const m of measured) console.log(`  MEASURE ${m}`)
if (okCount !== steps.length || consoleErrors.length) failed = true
mkdirSync(ASSETS, { recursive: true })
for (const [from, to] of Object.entries(PUBLISH)) {
  const src = join(OUT, `${from}.png`)
  try {
    statSync(src)
  } catch {
    console.log(`  ASSET missing ${from}.png`)
    failed = true
    continue
  }
  const dest = join(ASSETS, `${to}.png`)
  copyFileSync(src, dest)
  const kb = statSync(dest).size / 1024
  if (kb > 200) {
    console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
    failed = true
  }
}
process.exit(failed ? 1 : 0)
