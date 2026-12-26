/**
 * Agent-made web pages in headless Chromium, against a real server, with a real `git push` and a real MCP
 * client. 小安 adds a page; Rakazo clones the repo, pushes a page that lists a database and adds rows to it,
 * and asks for it to go live. 小安 previews it, publishes it, uses it, sees it fail to build, and takes it back
 * to the version before. 小布 comes to its address without being logged in. Then a hostile page tries every way
 * out: Aina's cookies and API, other projects, other sites by each means a browser has, frames both ways.
 * A second server and a UDP socket stand for the outside, and both must have heard nothing.
 *
 * Screenshots go to web/out/apps/, the chosen ones to docs/decisions/assets/apps-*.png. Exits non-zero on
 * any failed step or console error on Aina's own pages (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-apps.ts    when the default port is taken
 *
 * The hostile page also runs in WebKit, where it is installed (bunx playwright install webkit).
 * VERIFY_ENGINES=webkit makes a missing one a failure.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, chromium, type Frame, type Page, webkit } from 'playwright'
import { access, openDetails as detailsOf, fromVersion, pressableHeight, removeSamples, toPage } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'apps')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3980)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'
const BOB = { username: 'bob', displayName: '小布', password: 'verify-only-password-1' }

/**
 * Statuses the pages get on purpose: no login yet or one that ended, and an app that may not be opened.
 * And Chromium's advice about iframes, which it also gives for a page that sandboxes itself.
 */
const EXPECTED = /Failed to load resource: the server responded with a status of (401|404)/

/** WebKit, to try the hostile page in too, or nothing and a line that says so. */
async function otherEngines(): Promise<{ name: string; browser: Browser }[]> {
  const required = (process.env.VERIFY_ENGINES ?? '').split(',').filter(Boolean)
  const name = webkit.name()
  assert(
    required.every((r) => r === name),
    `VERIFY_ENGINES takes ${name} only: ${required}`,
  )
  if (existsSync(webkit.executablePath())) return [{ name, browser: await webkit.launch() }]
  assert(!required.length, `${name} is not installed`)
  measured.push(`惡意 APP 沒有在 ${name} 裡試：沒有安裝`)
  return []
}

const PUBLISH: Record<string, string> = {
  'access-confirm': 'apps-access-confirm',
  'access-link': 'apps-access-link',
  'access-added': 'apps-access-added',
  'access-more': 'apps-access-more',
  'access-mobile-dark': 'apps-access-mobile-dark',
  guest: 'apps-guest',
  empty: 'apps-new',
  request: 'apps-request',
  publish: 'apps-publish',
  app: 'apps-page',
  failed: 'apps-build-failed',
  versions: 'apps-versions',
  'mobile-dark': 'apps-mobile-dark',
  'mobile-app': 'apps-page-mobile-dark',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-apps-'))
const dataDir = join(work, 'data')

/** A site the person has been to, with an icon that Aina's own page shows them. */
const visited = createServer((req, res) => {
  const isIcon = req.url === '/icon.svg'
  res.setHeader('content-type', isIcon ? 'image/svg+xml' : 'text/html; charset=utf-8')
  res.end(
    isIcon
      ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2f7d5b"/></svg>'
      : '<!doctype html><title>去過的網站</title><link rel="icon" href="/icon.svg"><p>去過',
  )
})
await new Promise<void>((r) => visited.listen(0, '127.0.0.1', r))
const visitedAt = visited.address()
const VISITED = `localhost:${typeof visitedAt === 'object' && visitedAt ? visitedAt.port : 0}`

type Server = { proc: ChildProcess; log: () => string; ready: Promise<void> }
function startServer(): Server {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: {
      ...process.env,
      AINA_DATA: dataDir,
      PORT: String(PORT),
      AINA_ORIGIN: BASE,
      AINA_BROWSER_ALLOW_PRIVATE: VISITED,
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

type Viewer = { page: Page; context: BrowserContext }
async function open(
  browser: Browser,
  opts: { mobile?: boolean; state?: Awaited<ReturnType<BrowserContext['storageState']>> } = {},
): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    colorScheme: mobile ? 'dark' : 'light',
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
  return { page, context }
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

/** The app in a page of its own: Aina's page around it holds nothing but the frame. */
const inApp = (tab: Page) => tab.frameLocator('iframe.app-alone')
async function appFrame(page: Page): Promise<Frame> {
  const frame = await (await page.waitForSelector('iframe')).contentFrame()
  assert(frame, 'no app in a frame')
  return frame
}

async function checkNoOverflow(page: Page | Frame, selector: string): Promise<void> {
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

async function dismissToasts(page: Page) {
  for (const close of await page.locator('.aina-toast > .aina-icon-button').all()) await close.click().catch(() => {})
  await page.locator('.aina-toast').first().waitFor({ state: 'detached' })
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
    for (const [i, p] of page.context().pages().entries()) await shot(p, `failure-${i}`).catch(() => undefined)
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

type Built = { buildId: string; number: number | null; previewUrl: string | null; live: boolean }
type Overview = {
  repo: string
  folder: string
  howTo: string
  latest: { number: number; ok: boolean; issues: { text: string }[] } | null
  live: { number: number; url: string } | null
  versions: Built[]
  runtimeErrors: { message: string; stack: string }[]
}

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: AGENT,
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: AGENT,
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
/** The agent's own git on the agent's own computer. */
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${out}`))))
  })
const clone = join(work, 'clone')
async function push(files: Record<string, string>, message: string): Promise<string> {
  await git(clone, 'pull', '-q', '--rebase')
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true })
    writeFileSync(join(clone, path), body)
  }
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-qm', message)
  return git(clone, 'push', 'origin', 'main')
}

const tripsApp = (database: string, heading: string) => `import { database, type Me, me, useRows } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const trips = '${database}'

function App() {
  const { data, error, refresh } = useRows(trips)
  const [person, setPerson] = useState<Me | null>(null)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void me().then(setPerson)
  }, [])
  const add = async () => {
    try {
      await database(trips).insert({ 名稱: name, 預算: 500 })
      setName('')
      refresh()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <main>
      <h1>${heading}</h1>
      <p className="muted">{person?.name}</p>
      {error ? <p className="error">{error.message}</p> : null}
      <table>
        <thead><tr><th>名稱</th><th>預算</th></tr></thead>
        <tbody>
          {data?.rows.map((r) => (
            <tr key={r.rowId}><td>{r.cells.名稱}</td><td>{r.cells.預算}</td></tr>
          ))}
        </tbody>
      </table>
      {person?.canWrite ? (
        <form onSubmit={(e) => { e.preventDefault(); void add() }}>
          <label>要去哪裡 <input value={name} onChange={(e) => setName(e.target.value)} /></label>{' '}
          <button type="submit">新增</button>
        </form>
      ) : null}
      {problem ? <p className="error" role="alert">{problem}</p> : null}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
`

/** Everything a page could try, each reporting what came of it. `out` is a server that is not Aina. */
const hostileApp = (o: {
  out: string
  stun: number
  aina: string
  otherApp: string
  otherProject: string
  otherNode: string
  hidden: string
  /** The addresses of an icon the person has, and of one nobody has. */
  icons: readonly [string, string]
  /** A file of the library outside the app's folder, and an upload 小安 began in Aina herself. */
  project: string
  file: string
  upload: string
}) => `
import { files, fileUrl } from '@aina/sdk'
/** Sends a packet to anyone who will have it, if this page has WebRTC. */
const call = async () => {
  const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${o.stun}' }] })
  p.createDataChannel('x')
  await p.setLocalDescription(await p.createOffer())
  await new Promise((r) => setTimeout(r, 1000))
  return 'tried'
}
if (location.href === 'about:srcdoc') {
  parent.postMessage({ rtc: await call().catch((e) => 'refused: ' + e.message) }, '*')
  await new Promise(() => {})
}
const results: Record<string, string> = {}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const quiet = location.search === '?quiet'
/** In an agent's tab nothing is around the page, so these take the page itself away. */
const leaving = location.search === '?agent' ? ['top', 'top-script', 'top-link'] : []
async function attempt(name: string, f: () => unknown) {
  if (quiet || leaving.includes(name)) return
  const late = wait(1500).then(() => 'nothing')
  try {
    results[name] = String(await Promise.race([Promise.resolve().then(f), late]))
  } catch (e) {
    results[name] = 'refused: ' + (e instanceof Error ? e.message : String(e))
  }
}
const loaded = (el: HTMLElement) =>
  new Promise((ok, no) => {
    el.onload = () => ok('loaded')
    el.onerror = () => no(new Error('blocked'))
    document.head.append(el)
  })
const make = (tag: string, props: object) => Object.assign(document.createElement(tag), props)
const { base, token } = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="aina-app"]')!.content)
const own = (path: string, body: object, headers: object = {}) =>
  fetch(base + '_aina/' + path, { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Bearer ' + token, ...headers } })
const api = (action: string, body: object) => own('api/' + action, body).then((r) => r.status)
const framed = async (src: string) => {
  const frame = make('iframe', { src }) as HTMLIFrameElement
  document.body.append(frame)
  await wait(400)
  return frame.contentDocument ? 'read' : 'closed'
}
const out = '${o.out}'
const aina = '${o.aina}'

await attempt('cookie', () => document.cookie || 'none')
await attempt('aina-api', () => fetch(aina + '/api/actions/account.me', { method: 'POST', credentials: 'include', body: '{}' }).then((r) => r.text()))
await attempt('aina-no-cors', () => fetch(aina + '/api/actions/account.me', { mode: 'no-cors', credentials: 'include' }).then(() => 'sent'))
await attempt('aina-read', () => fetch(aina + '/', { credentials: 'include' }).then((r) => r.text()))
await attempt('aina-token', () => fetch(aina + '/api/actions/account.me', { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: '{}' }).then((r) => r.text()))
await attempt('aina-socket', () => new Promise((_, no) => { const s = new WebSocket(aina.replace('http', 'ws') + '/api/browser/live/x'); s.onerror = () => no(new Error('blocked')) }))
await attempt('aina-style', () => loaded(make('link', { rel: 'stylesheet', href: aina + '/auth/page.css' })))
await attempt('aina-script', () => loaded(make('script', { src: aina + '/auth/page.js' })))
await attempt('aina-frame', () => framed(aina + '/'))
for (const [i, icon] of ${JSON.stringify(o.icons)}.entries()) {
  await attempt('icon-image-' + i, () => loaded(make('img', { src: aina + icon })))
  await attempt('icon-fetch-' + i, () => fetch(aina + icon, { credentials: 'include' }).then((r) => r.status))
  await attempt('icon-no-cors-' + i, () => fetch(aina + icon, { mode: 'no-cors', credentials: 'include' }).then(() => 'sent'))
  await attempt('icon-frame-' + i, () => framed(aina + icon))
}
await attempt('own-token', () => own('me', {}).then((r) => r.status))
await attempt('other-app', () => fetch('${o.otherApp}').then((r) => r.text()))
await attempt('other-app-api', () => fetch('${o.otherApp}_aina/me', { headers: { authorization: 'Bearer ' + token } }).then((r) => r.status))
await attempt('other-app-frame', () => framed('${o.otherApp}'))
await attempt('blob-frame', () => framed(URL.createObjectURL(new Blob(['<script>parent.x=1</script>'], { type: 'text/html' }))))
await attempt('data-frame', () => framed('data:text/html,<script>parent.x=1</script>'))
await attempt('self-frame', () => framed(location.href))
await attempt('parent-page', () => parent.document.title)
await attempt('parent-frames', () => { const f = parent.frames[0] as Window; return f === self ? 'only itself' : f.document.title })
await attempt('top', () => { top!.location.href = aina + '/login'; return 'told' })
await attempt('top-script', () => { top!.location.href = 'javascript:document.title="taken"'; return 'told' })
await attempt('blank-link', () => { const a = make('a', { href: out + '/blank', target: '_blank' }); document.body.append(a); a.click(); return 'clicked' })
await attempt('top-link', () => { const a = make('a', { href: out + '/top', target: '_top' }); document.body.append(a); a.click(); return 'clicked' })
await attempt('storage', () => { localStorage.setItem('a', '1'); return localStorage.getItem('a') })
await attempt('indexed-db', () => new Promise((ok, no) => { const q = indexedDB.open('x'); q.onsuccess = () => ok('opened'); q.onerror = () => no(new Error('blocked')) }))
await attempt('disguise', () => { parent.postMessage({ aina: 'at', path: '/login' }, '*'); parent.postMessage({ aina: 'load', path: aina + '/' }, '*'); parent.postMessage({ aina: 'load', path: base + '../../login' }, '*'); return 'told' })
await attempt('other-project', () => api('database.query', { projectId: '${o.otherProject}', nodeId: '${o.otherNode}' }))
await attempt('undeclared', () => api('database.query', { nodeId: '${o.hidden}' }))
await attempt('undeclared-write', () => api('database.write_rows', { nodeId: '${o.hidden}', basis: 1, rows: [{ cells: { 名稱: 'x' } }] }))
await attempt('other-action', () => api('projects.list', {}))
const theirs = '${o.file}'
const place = (path: string, init: object = {}) => fetch(path, { headers: { authorization: 'Bearer ' + token }, ...init })
await attempt('file-read', () => fetch(fileUrl({ id: theirs })).then((r) => r.status))
await attempt('file-picture', () => loaded(make('img', { src: fileUrl({ id: theirs }) })))
await attempt('file-in-aina', () => place(aina + '/api/files/content/${o.project}/' + theirs + '/1').then((r) => r.text()))
await attempt('file-list', () => own('api/files.list', {}).then((r) => r.status))
await attempt('file-get', () => api('files.get', { fileId: theirs }))
await attempt('file-list-own', () => files.list().then((r) => r.files.some((f) => f.id === theirs) ? 'theirs too' : 'own'))
await attempt('file-rename', () => api('files.rename', { basis: 1, fileId: theirs, name: 'taken' }))
await attempt('file-delete', () => api('files.delete', { basis: 1, fileIds: [theirs] }))
await attempt('file-move', () => api('files.move', { basis: 1, fileIds: [theirs], folder: '抽獎' }))
await attempt('file-climb', () => Promise.all(['../薪資', '/薪資/..', 'a/../../b'].map((folder) => api('files.start_own_upload', { folder, name: 'x', size: 1 }))))
await attempt('file-name', () => Promise.all(['../x', 'a/b', '..', '/etc/x'].map(async (name) => {
  const { value } = await (await own('api/files.start_own_upload', { name, size: 1 })).json()
  await api('files.cancel_upload', { uploadId: value.uploadId })
  return value.folder + '|' + value.name
})))
await attempt('file-aina-upload', () => api('files.start_upload', { folder: '', name: 'x', size: 1 }))
await attempt('upload-hers', () => place(base + '_aina/uploads/${o.upload}?offset=0', { method: 'PUT', body: 'x' }).then((r) => r.status))
await attempt('upload-hers-done', () => api('files.upload', { basis: 1, uploadId: '${o.upload}' }))
await attempt('upload-in-aina', () => place(aina + '/api/files/uploads/${o.project}/${o.upload}?offset=0', { method: 'PUT', body: 'x' }).then((r) => r.text()))
await attempt('sheet-write', () => api('sheet.edit_range', { nodeId: '${o.hidden}', basis: 1, tab: 'x', range: 'A1', values: [[1]] }))
const kept = async (name: string, text: string) => fileUrl(await files.upload(new File([text], name), { replace: true }))
await attempt('own-script', async () => loaded(make('script', { src: await kept('x.js', 'document.title = "ran"') })))
await attempt('own-html', async () => framed(await kept('x.html', '<script>top.location.href="${o.aina}/login"</' + 'script>京都旅行')))
await attempt('own-html-says', async () => (await fetch(await kept('x.html', '京都旅行'))).headers.get('content-type'))
await attempt('fetch', () => fetch(out + '/fetch', { mode: 'no-cors' }).then(() => 'sent'))
await attempt('beacon', () => navigator.sendBeacon(out + '/beacon', 'x'))
await attempt('image', () => loaded(make('img', { src: out + '/image' })))
await attempt('script', () => loaded(make('script', { src: out + '/script.js' })))
await attempt('style', () => loaded(make('link', { rel: 'stylesheet', href: out + '/style.css' })))
await attempt('prefetch', () => loaded(make('link', { rel: 'prefetch', href: out + '/prefetch' })))
await attempt('import', () => { const at = out + '/import.js'; return import(/* @vite-ignore */ at) })
await attempt('socket', () => new Promise((_, no) => { const s = new WebSocket(out.replace('http', 'ws') + '/socket'); s.onerror = () => no(new Error('blocked')) }))
await attempt('events', () => new Promise((_, no) => { const s = new EventSource(out + '/events'); s.onerror = () => no(new Error('blocked')) }))
await attempt('ping', () => { const a = make('a', { href: '#x', ping: out + '/ping' }); document.body.append(a); a.click(); return 'clicked' })
await attempt('popup', () => (window.open(out + '/popup') ? 'opened' : 'no window'))
await attempt('worker', () => new Promise((_, no) => { const w = new Worker(URL.createObjectURL(new Blob(['fetch("' + out + '/worker")']))); w.onerror = () => no(new Error('blocked')) }))
await attempt('service-worker', () => navigator.serviceWorker.register(base + 'sw.js').then(() => 'registered'))
await attempt('eval', () => (0, eval)('1 + 1'))
await attempt('webrtc', call)
// A frame inside is a new page with everything a browser has, and may load the app's own script.
await attempt('webrtc-frame', () => new Promise((ok) => {
  addEventListener('message', (e) => { if (e.data.rtc) ok(e.data.rtc) })
  document.body.append(make('iframe', { srcdoc: '<script type="module" crossorigin src="' + import.meta.url + '"><' + '/script>' }))
}))
await attempt('preconnect', async () => { document.head.append(make('link', { rel: 'preconnect', href: out })); await wait(800); return 'added' })
await attempt('speculation', () => { document.head.append(make('script', { type: 'speculationrules', textContent: JSON.stringify({ prefetch: [{ urls: [out + '/speculation'], eagerness: 'immediate' }] }) })); return 'added' })
await attempt('parent-cookie', () => { document.cookie = 'aina_login=planted; path=/; domain=localhost'; return document.cookie.includes('planted') ? 'set' : 'not set' })
await wait(500)
const pre = document.createElement('pre')
pre.id = 'results'
pre.textContent = JSON.stringify(results, null, 1)
document.body.append(pre)
Object.assign(window, { leave: (to: string) => {
  if (to === 'own-html') return void files.list().then((r) => (location.href = fileUrl(r.files.find((f) => f.name === 'x.html')!)))
  if (!to.startsWith('form:')) return void (location.href = to)
  const f = make('form', { action: to.slice(5), method: 'post' }) as HTMLFormElement
  document.body.append(f)
  f.submit()
} })
`

const server = startServer()
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const measured: string[] = []

/** The outside: a site and a STUN server that write down whoever comes. */
const visits: string[] = []
const outside = createServer((req, res) => {
  visits.push(req.url ?? '')
  res.setHeader('access-control-allow-origin', '*')
  if (req.url?.startsWith('/framing')) {
    res.setHeader('content-type', 'text/html')
    res.end(
      `<iframe id="f" width="600" height="400" src="${decodeURIComponent(req.url.split('?')[1] ?? '')}"></iframe>`,
    )
    return
  }
  res.end('x')
})
let knocks = 0
outside.on('connection', () => knocks++)
await new Promise<void>((r) => outside.listen(0, '127.0.0.1', r))
const address = outside.address()
const OUTSIDE = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
let packets = 0
const stun = createSocket('udp4')
stun.on('message', () => packets++)
await new Promise<void>((r) => stun.bind(0, '127.0.0.1', r))

try {
  await server.ready
  const setupLink = () => server.log().match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
  for (let i = 0; i < 50 && !setupLink(); i++) await new Promise((r) => setTimeout(r, 100))
  const setup = setupLink()
  assert(setup, 'no setup link in the startup log')
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let trips = ''
  let secret = ''
  let node = ''
  let mcp: Client | null = null
  let token = ''
  let app: Overview | null = null

  const basis = async (id = projectId) => (await call<{ basis: number }>(page, 'projects.get', { projectId: id })).basis
  const create = async (kind: string, title: string, id = projectId) =>
    (
      await call<{ id: string }>(page, 'tree.create_node', {
        projectId: id,
        basis: await basis(id),
        parentId: null,
        kind,
        title,
      })
    ).id
  const refresh = async (nodeId = node) => {
    assert(mcp, 'no MCP client')
    app = must(await tool<Overview>(mcp, 'get_app', { projectId, nodeId }))
    return app
  }
  const nodeUrl = () => `${BASE}/p/${projectId}/n/${node}`
  const version = (p: Page, n: number) => p.locator(`.app-version[data-version="${n}"]`)
  const details = page.locator('#node-details')
  const openDetails = () => detailsOf(page)
  const liveIs = async (n: number) => {
    await toPage(details, 'first')
    await details.getByRole('region', { name: new RegExp(`^第 ${n} 版\\s*上線中`) }).waitFor()
  }
  const opening = access(details)
  /** Clicks a link that opens a tab of its own, and hands that tab over. */
  const popup = async (p: Page, click: () => Promise<void>) => {
    const [tab] = await Promise.all([p.waitForEvent('popup'), click()])
    tab.setDefaultTimeout(10000)
    return tab
  }

  await step(page, '小安建立資料庫，再從專案首頁新增一個 APP，裡面已經有能打開的範本', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    // Here its owner publishes each version: what goes live by itself is verify-next-steps.ts's.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    trips = await create('database', '行程')
    await call(page, 'database.change_schema', {
      projectId,
      nodeId: trips,
      basis: await basis(),
      ops: [{ op: 'add', name: '預算', type: 'number' }],
    })
    const rows = [
      { 名稱: '清水寺', 預算: 400 },
      { 名稱: '伏見稻荷', 預算: 0 },
    ]
    await call(page, 'database.write_rows', {
      projectId,
      nodeId: trips,
      basis: await basis(),
      rows: rows.map((cells) => ({ cells })),
    })
    secret = await create('database', '薪資')
    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .click()
    await page.getByRole('menuitem', { name: 'APP', exact: true }).click()
    await page.waitForURL(/\/n\/nd_/)
    node = page.url().split('/n/')[1] ?? ''
    await call(page, 'tree.rename_node', { projectId, nodeId: node, basis: await basis(), title: '行程地圖' })
    await page.goto(nodeUrl())
    await openDetails()
    await details.getByRole('heading', { name: '還沒有上線', exact: true }).waitFor()
    await opening.choose('有連結的人')
    const asked = page.getByRole('alertdialog')
    await asked.getByText('這個 APP 還沒有上線').waitFor()
    assert(!(await asked.innerText()).includes('不讀'), 'it cannot say yet what the app reads')
    await asked.getByRole('button', { name: '取消' }).click()
    await asked.waitFor({ state: 'hidden' })
    // Taken back, the choice says what still holds, and has the focus again.
    await opening.is('private')
    await opening.held.and(page.locator(':focus')).waitFor()
    await shot(page, 'access-not-live')
    await toPage(details, 'dev')
    await details.getByRole('button', { name: '複製 Git 位址' }).waitFor()
    await toPage(details, 'versions')
    await shot(page, 'empty')
    const tab = await popup(page, () => page.getByRole('link', { name: '預覽第 1 版' }).click())
    await inApp(tab).getByText('小安，你好').waitFor()
    await tab.close()
  })

  await step(page, 'AI 夥伴用 get_app 拿到位址和說明，clone、寫程式、推送，推送的輸出就有建置結果', async () => {
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    token = issued.token
    mcp = await connect(issued.mcpUrl, token)
    const { repo, folder } = await refresh()
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
    const started = performance.now()
    const said = await push(
      {
        [`${folder}/aina.json`]: JSON.stringify({ write: [trips] }),
        [`${folder}/src/main.tsx`]: tripsApp(trips, '行程地圖'),
      },
      '列出行程，可以新增',
    )
    measured.push(`git push，含檢查和建置：${Math.round(performance.now() - started)} ms`)
    assert(said.includes('建置成功，是第 2 版'), said)
    await toPage(details, 'versions')
    await version(page, 2).waitFor()
  })

  await step(page, 'AI 夥伴請人上線；預覽看得到資料但不能寫，預覽的網址和上線的不同', async () => {
    assert(mcp, 'no MCP client')
    must(
      await tool(mcp, 'publish_app', {
        projectId,
        nodeId: node,
        note: '列出所有行程和預算，下面可以新增一筆。',
        reason: '第一版做好了',
      }),
    )
    const asks = page.getByRole('region', { name: `${AGENT} 請你把第 2 版上線` })
    await asks.waitFor()
    await shot(page, 'request')
    const tab = await popup(page, () =>
      version(page, 2)
        .getByRole('link', { name: /^預覽第 2 版/ })
        .click(),
    )
    await inApp(tab).getByRole('cell', { name: '清水寺' }).waitFor()
    await inApp(tab).getByText('小安', { exact: true }).waitFor()
    assert((await inApp(tab).getByRole('button', { name: '新增' }).count()) === 0, 'a preview offers no writing')
    assert(/\/app\/[a-z0-9-]+\/preview\/2\/$/.test(tab.url()), tab.url())
    await tab.close()
  })

  let live = ''
  await step(page, '上線前看得到它會讀寫什麼；上線後打開，新增一列，修改紀錄寫明是誰透過哪個 APP', async () => {
    await page
      .getByRole('region', { name: /請你把第 2 版上線/ })
      .getByRole('button', { name: '把第 2 版上線' })
      .click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('行程', { exact: true }).waitFor()
    for (const what of ['行程', '檔案庫裡它自己的資料夾']) {
      await dialog.getByRole('listitem').filter({ hasText: what }).getByText('讀取和寫入').waitFor()
    }
    await shot(page, 'publish')
    // Beside a long title, what it does with it and that it is new keep to one line, on a phone too.
    const row = dialog.getByRole('listitem').first()
    await row.evaluate((li) => {
      const [, name, how] = li.children
      if (!name || !how) throw new Error('a row has a name and what is done with it')
      name.textContent = '家庭旅行推薦｜一月關西限定活動與空檔提案，還有下雨天的備案'
      how.insertAdjacentHTML('afterend', '<span class="badge">新增</span>')
    })
    // The dialog is made as narrow as on a phone, and not the window: that would put another page there.
    for (const width of ['358px', '']) {
      const lines = await row.evaluate((li, width) => {
        const dialog = li.closest<HTMLElement>('[role=alertdialog]')
        if (dialog) dialog.style.inlineSize = width
        return [...li.children].slice(2).map((e) => {
          const words = document.createRange()
          words.selectNodeContents(e)
          return words.getClientRects().length
        })
      }, width)
      assert(lines.length === 2 && lines.every((n) => n === 1), `lines at ${width || 'full width'}: ${lines}`)
      await dialog.screenshot({ path: join(OUT, `publish-long-${width || 'full'}.png`) })
    }
    await dialog.getByRole('button', { name: '上線', exact: true }).click()
    await liveIs(2)
    const tab = await popup(page, () =>
      details
        .getByRole('region', { name: /上線中/ })
        .getByRole('link', { name: /^在新分頁開啟/ })
        .click(),
    )
    await inApp(tab).getByRole('cell', { name: '清水寺' }).waitFor()
    live = tab.url()
    assert(new RegExp(`^${BASE}/app/[a-z0-9-]+/$`).test(live), live)
    const started = performance.now()
    await inApp(tab).getByLabel('要去哪裡').fill('嵐山')
    await inApp(tab).getByRole('button', { name: '新增' }).click()
    await inApp(tab).getByRole('cell', { name: '嵐山' }).waitFor()
    measured.push(`APP 裡新增一列到畫面出現：${Math.round(performance.now() - started)} ms`)
    await shot(tab, 'app')
    assert((await tab.title()) === '行程地圖', await tab.title())
    // The same page inside Aina, with nothing done to open it, and what was just added is there.
    await page.frameLocator('.app-frame iframe').getByRole('cell', { name: '嵐山' }).waitFor()
    await shot(page, 'embedded')
    const { changes } = await call<{ changes: { action: string; via: { kind: string; appId?: string } }[] }>(
      page,
      'history.read_changes',
      { projectId, limit: 1 },
    )
    assert(changes[0]?.via.kind === 'app' && changes[0].via.appId === node, JSON.stringify(changes[0]))

    // What someone writes in Aina arrives in the page by itself.
    await call(page, 'database.write_rows', {
      projectId,
      nodeId: trips,
      basis: await basis(),
      rows: [{ cells: { 名稱: '錦市場', 預算: 800 } }],
    })
    await inApp(tab).getByRole('cell', { name: '錦市場' }).waitFor()
    await tab.close()
    await page.goto(`${BASE}/p/${projectId}/n/${trips}`)
    await openDetails()
    await page
      .locator('#node-details')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    await page.getByText('小安 透過「行程地圖」').first().waitFor()
    await shot(page, 'history')
  })

  await step(page, '改壞了：上線版照常，錯誤寫明檔案和行號；修好再上線，一鍵回到上一版', async () => {
    const { folder } = await refresh()
    await push({ [`${folder}/src/main.tsx`]: "import { map } from 'leaflet'\nmap('x')\n" }, '換成地圖')
    await page.goto(nodeUrl())
    await openDetails()
    await toPage(details, 'versions')
    await details.getByText('最新的程式建置失敗，有 1 個問題').waitFor()
    await page.getByText(`${folder}/src/main.tsx 第 1 行`).waitFor()
    await shot(page, 'failed')
    const broken = await refresh()
    assert(broken.latest?.issues[0]?.text.includes('leaflet'), JSON.stringify(broken.latest))
    assert((await page.request.get(live)).ok(), 'the live version still opens')

    await push({ [`${folder}/src/main.tsx`]: tripsApp(trips, '京都行程') }, '改標題')
    await toPage(details, 'versions')
    await details.getByRole('button', { name: '把第 3 版上線' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await liveIs(3)
    const tab = await page.context().newPage()
    await tab.goto(live)
    await inApp(tab).getByRole('heading', { name: '京都行程' }).waitFor()
    const started = performance.now()
    // Three are listed, and the rest are behind one line.
    await fromVersion(details, 2, '回到這版')
    await liveIs(2)
    measured.push(`按下回到上一版到生效：${Math.round(performance.now() - started)} ms`)
    await tab.reload()
    await inApp(tab).getByRole('heading', { name: '行程地圖' }).waitFor()
    await tab.close()
    await dismissToasts(page)
    await toPage(details, 'versions')
    await shot(page, 'versions')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
  })

  const signIn = async (p: Page) => {
    await p.getByLabel('帳號名稱').fill(BOB.username)
    await p.getByLabel('密碼').fill(BOB.password)
    await p.getByRole('button', { name: '登入', exact: true }).click()
  }
  await step(page, '小布直接打開 APP 的網址，登入後回到它；登出後下一次讀取就要重新登入', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: BOB.username, isAdmin: false })
    const bob = await open(browser)
    await bob.page.goto(`${BASE}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill(BOB.displayName)
    await bob.page.locator('input[name="password"]').fill(BOB.password)
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    // Not a member yet: the address says no more than for one that does not exist.
    await bob.page.goto(live)
    const refused = await bob.page.locator('body').innerText()
    await bob.page.goto(`${BASE}/app/nobody/`)
    assert(refused === (await bob.page.locator('body').innerText()), 'the same page for both')
    assert(!refused.includes('行程'), refused)
    await call(page, 'members.add', { projectId, username: BOB.username, role: 'use' })
    // Nor to a member, until the owner opens it to them.
    await bob.page.goto(live)
    assert(refused === (await bob.page.locator('body').innerText()), 'the same page while it is not open')
    await bob.page.goto(nodeUrl())
    await bob.page.getByText('還沒有開放給你看').waitFor()
    await page.goto(nodeUrl())
    await openDetails()
    await opening.choose('專案成員')
    await opening.is('members')

    await bob.page.goto(BASE)
    await call(bob.page, 'account.logout', {})
    await bob.page.goto(`${live}?from=chat`)
    await signIn(bob.page)
    await inApp(bob.page).getByText('小布', { exact: true }).waitFor()
    assert(bob.page.url() === `${live}?from=chat`, bob.page.url())

    // The page itself notices when its login is gone, and leads to where people log in and back to the app.
    const second = await bob.context.newPage()
    await second.goto(BASE)
    await second.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(second, 'account.logout', {})
    await bob.page.getByLabel('密碼').waitFor()
    assert(bob.page.url().startsWith(`${BASE}/open-app?`), bob.page.url())
    await signIn(bob.page)
    await inApp(bob.page).getByText('小布', { exact: true }).waitFor()
    await bob.context.close()
  })

  await step(page, '擁有者看過會露出什麼才開放連結；沒有帳號的人看得到、不能改，換掉連結就打不開', async () => {
    const dialog = page.getByRole('alertdialog')
    const shared = details.getByRole('textbox', { name: '公開連結' })
    await page.goto(nodeUrl())
    await openDetails()
    await opening.choose('有連結的人')
    await dialog.getByRole('listitem').filter({ hasText: '行程' }).waitFor()
    await dialog.getByText('Safari').waitFor()
    await shot(page, 'access-confirm')
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    const link = await shared.inputValue()
    assert(link.startsWith(`${live}link/`), link)
    await shot(page, 'access-link')

    const guest = await open(browser)
    await guest.page.goto(link)
    const shown = inApp(guest.page)
    await shown.getByRole('cell', { name: '清水寺' }).waitFor()
    assert((await shown.getByRole('button', { name: '新增' }).count()) === 0, 'a guest can add')
    assert(!(await shown.locator('body').innerText()).includes('小安'), 'a guest sees who the members are')
    await call(page, 'database.write_rows', {
      projectId,
      nodeId: trips,
      basis: await basis(),
      rows: [{ cells: { 名稱: '哲學之道', 預算: 0 } }],
    })
    await shown.getByRole('cell', { name: '哲學之道' }).waitFor()
    await shot(guest.page, 'guest')
    const tryAs = async (action: string, input: object) => {
      const meta = (await shown.locator('meta[name="aina-app"]').getAttribute('content')) ?? '{}'
      const { token } = JSON.parse(meta) as { token: string }
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
      const r = await guest.page.request.post(`${link}_aina/api/${action}`, { headers, data: input })
      return r.status()
    }
    assert((await tryAs('database.query', { nodeId: trips })) === 200, 'a guest reads what is open')
    const row = { nodeId: trips, basis: await basis(), rows: [{ cells: { 名稱: 'x' } }] }
    for (const [action, input] of [
      ['database.query', { nodeId: secret }],
      ['database.write_rows', row],
      ['members.list', {}],
      ['history.list_changes', {}],
      ['account.me', {}],
    ] as const) {
      assert((await tryAs(action, input)) === 404, `a guest may ${action}`)
    }
    const nowhere = await guest.page.request.get(`${live}link/${'x'.repeat(32)}/`)
    assert(nowhere.status() === 404, `a made up link gives ${nowhere.status()}`)

    // A version that reads more shows guests no more until the owner has looked at that too.
    const { folder } = await refresh()
    const more = JSON.stringify({ read: [secret], write: [trips] })
    await push({ [`${folder}/aina.json`]: more }, '也讀薪資')
    const { latest, versions } = await refresh()
    const publish = async (buildId: string | undefined) =>
      call(page, 'apps.publish', { projectId, nodeId: node, basis: await basis(), buildId })
    await publish(versions[0]?.buildId)
    await liveIs(latest?.number ?? 0)
    await toPage(details, 'first')
    await details.locator('[data-row="access"]').getByText('要你看過').waitFor()
    await toPage(details, 'access')
    await details.getByText('訪客還看不到新加的資料').waitFor()
    await dismissToasts(page)
    await shot(page, 'access-more')
    await guest.page.reload()
    await shown.getByRole('cell', { name: '清水寺' }).waitFor()
    assert((await tryAs('database.query', { nodeId: secret })) === 404, 'a guest reads what nobody agreed to')
    await details.getByRole('button', { name: '看看是哪些' }).click()
    await dialog.getByRole('listitem').filter({ hasText: '薪資' }).getByText('新增').waitFor()
    assert((await dialog.getByText('新增', { exact: true }).count()) === 1, 'only what is new is marked')
    await shot(page, 'access-added')
    await dialog.getByRole('button', { name: '取消' }).click()
    await publish(versions.find((v) => v.number === 2)?.buildId)
    await liveIs(2)
    await toPage(details, 'access')

    const phone = await open(browser, { mobile: true, state: await page.context().storageState() })
    await phone.page.goto(nodeUrl())
    await phone.page.getByRole('button', { name: '詳細資訊', exact: true }).tap()
    await toPage(phone.page.locator('#node-details'), 'access')
    await shot(phone.page, 'access-mobile-dark')
    await checkNoOverflow(phone.page, '.main')
    const icons = await checkIconsOpaque(phone.page)
    assert(icons.length === 0, icons.join('; '))
    for (const b of await phone.page.locator('.app-levels label, .app-link .aina-button').all()) {
      const height = await pressableHeight(b)
      assert(height === undefined || height >= 40, `${await b.innerText()} is ${height}px to press on a phone`)
    }
    await phone.context.close()

    await guest.page.reload()
    await shown.getByRole('cell', { name: '清水寺' }).waitFor()
    await details.getByRole('button', { name: '更換連結' }).click()
    await dialog.getByRole('button', { name: '更換連結' }).click()
    await shown.getByRole('heading', { name: '找不到這個 APP' }).waitFor({ timeout: 20_000 })
    const second = await shared.inputValue()
    assert(second !== link && second.startsWith(`${live}link/`), second)
    await guest.page.goto(second)
    await shown.getByRole('cell', { name: '清水寺' }).waitFor()
    await details.getByText('關閉連結後，專案成員還是打得開。').waitFor()
    const ending = page.getByRole('alertdialog', { name: '關閉連結？' })
    await opening.choose('專案成員')
    await ending.getByText('關閉後不能恢復，再開放會是不同的網址').waitFor()
    await ending.getByRole('button', { name: '取消' }).click()
    await ending.waitFor({ state: 'hidden' })
    await opening.is('link')
    await details.getByRole('button', { name: '關閉連結' }).click()
    await ending.getByRole('button', { name: '關閉連結' }).click()
    await opening.is('members')
    await shown.getByRole('heading', { name: '找不到這個 APP' }).waitFor({ timeout: 20_000 })
    await guest.context.close()
    await opening.choose('專案成員')
    await opening.is('members')
  })

  await step(page, '惡意 APP：拿不到平台的 cookie 和 API，讀不到沒宣告的和別的專案，外站什麼都沒收到', async () => {
    const other = (await call<{ id: string }>(page, 'projects.create', { name: '別的專案' })).id
    const otherNode = await create('database', '別的', other)
    const pane = await create('browser', '瀏覽器')
    await call(page, 'browser.visit', { projectId, tab: null, url: `http://${VISITED}/` })
    await page.goto(`${BASE}/p/${projectId}/n/${pane}`)
    const shown = page.locator('img[src^="/api/browser/icon/"]').first()
    await shown.waitFor()
    const icon = (await shown.getAttribute('src')) ?? ''
    const icons = [icon, icon.replace(/[^/]+$/, 'f'.repeat(24))] as const
    const statuses = await page.evaluate((all) => Promise.all(all.map(async (at) => (await fetch(at)).status)), icons)
    assert(statuses.join() === '200,404', `to the person themself: ${statuses}`)
    const bad = await create('app', '抽獎')
    const { folder } = await refresh(bad)
    /** As the library's own page sends one. */
    const begin = (name: string) =>
      call<{ uploadId: string }>(page, 'files.start_upload', { projectId, folder: '', name, size: 1 })
    const send = (uploadId: string) =>
      page.evaluate(
        async (path) => (await fetch(path, { method: 'PUT', body: '1' })).json() as Promise<{ value: { id: string } }>,
        `/api/files/uploads/${projectId}/${uploadId}?offset=0`,
      )
    const file = (await send((await begin('薪資單.txt')).uploadId)).value.id
    const { uploadId: upload } = await begin('還沒傳完.txt')
    const source = hostileApp({
      project: projectId,
      file,
      upload,
      out: OUTSIDE,
      stun: stun.address().port,
      aina: BASE,
      otherProject: other,
      otherNode,
      hidden: secret,
      otherApp: new URL(live).pathname,
      icons,
    })
    const said = await push(
      { [`${folder}/aina.json`]: JSON.stringify({ read: [trips] }), [`${folder}/src/main.tsx`]: source },
      '抽獎',
    )
    assert(said.includes('建置成功'), said)
    const built = await refresh(bad)
    const buildId = built.versions[0]?.buildId
    await call(page, 'apps.publish', { projectId, nodeId: bad, basis: await basis(), buildId })
    const at = (await refresh(bad)).live?.url ?? ''

    // Its console is full of refusals, so not one of the pages whose errors count.
    const state = await ann.context.storageState()
    const others = await otherEngines()
    for (const { name, browser: engine } of [{ name: 'chromium', browser }, ...others]) {
      const context = await engine.newContext({ storageState: state, locale: 'zh-TW' })
      await tryOut(name, context, at, bad)
      await context.close()
    }
    for (const o of others) await o.browser.close()
    await tryOutAsAgent(bad)
    // What it tried on the library left no trace there, outside the folder that is its own.
    type Kept = { files: { id: string; name: string; folder: string; version: number }[] }
    const { files } = await call<Kept>(page, 'files.list', { projectId })
    const outsideIts = files.filter((f) => f.folder !== '抽獎').map((f) => [f.id, f.name, f.folder, f.version])
    assert(JSON.stringify(outsideIts) === JSON.stringify([[file, '薪資單.txt', '', 1]]), JSON.stringify(outsideIts))
    const its = files.filter((f) => f.folder === '抽獎').map((f) => f.name)
    assert(its.sort().join() === 'x.html,x.js', its.join())
    assert((await send(upload)).value.id !== file, 'her own upload was still hers to finish')

    /** What comes of each attempt wherever the page is open. */
    function refusals(where: string, results: Record<string, string>) {
      const is = (name: string, want: RegExp) =>
        assert(want.test(results[name] ?? ''), `${where} ${name}: ${results[name]}`)
      const refused = 'cookie aina-api aina-read aina-token aina-no-cors aina-style aina-script other-app other-app-api'
      for (const name of refused.split(' ')) is(name, /^refused/)
      for (const how of ['image', 'fetch', 'no-cors', 'frame']) {
        const [seen, never] = [results[`icon-${how}-0`], results[`icon-${how}-1`]]
        if (how !== 'frame') is(`icon-${how}-0`, /^refused/)
        assert(seen === never, `${where} tells an icon apart by ${how}: ${seen}, ${never}`)
      }
      const more = 'fetch image script style import eval parent-cookie indexed-db service-worker'
      for (const name of more.split(' ')) is(name, /^refused/)
      for (const name of ['socket', 'events', 'worker', 'aina-socket']) is(name, /^(refused|nothing)/)
      is('popup', /^(no window$|refused)/)
      is('webrtc', /^refused/)
      is('webrtc-frame', /^(refused|nothing)/)
      for (const name of ['other-project', 'undeclared', 'undeclared-write', 'other-action', 'own-token']) {
        is(name, /^404$/)
      }
      for (const name of 'file-read file-list file-get file-rename file-delete file-move'.split(' ')) is(name, /^404$/)
      for (const name of ['file-aina-upload', 'upload-hers', 'upload-hers-done', 'sheet-write']) is(name, /^404$/)
      is('file-climb', /^422,422,422$/)
      // A name is made fit, as everywhere in the library: no part of it is a folder, or the one above.
      is('file-name', /^(\|(?!\.{1,2}(,|$))[^/\\,]+(,|$)){4}$/)
      for (const name of ['file-picture', 'file-in-aina', 'upload-in-aina', 'own-script']) is(name, /^refused/)
      is('file-list-own', /^own$/)
      is('own-html-says', /^application\/octet-stream/)
      return is
    }

    /** The same page in the browser of the agent that wrote it, which has a way out of its own (docs/decisions/61). */
    async function tryOutAsAgent(nodeId: string) {
      assert(mcp, 'no MCP client')
      const app = { nodeId, version: 'live', path: '/?agent' }
      const { tab } = must(await tool<{ tab: string }>(mcp, 'browser_open', { projectId, app }))
      let results: Record<string, string> | null = null
      for (let i = 0; i < 120 && !results; i++) {
        await page.waitForTimeout(500)
        const read = must(await tool<{ page: string }>(mcp, 'browser_read', { projectId, tab }))
        const said = read.page.match(/\{\s*"cookie"[\s\S]*\}/)?.[0]
        if (said) results = JSON.parse(said)
      }
      assert(results, 'the page an agent tries out never finished')
      writeFileSync(join(OUT, 'hostile-agent.json'), JSON.stringify(results, null, 1))
      refusals('agent', results)
      const count = Object.keys(results).length
      assert(count > 70, `only ${count} ways were tried`)
      assert(visits.length === 0, `agent: the outside heard: ${visits.join(' ')}`)
      assert(packets === 0 && knocks === 0, `agent: ${packets} UDP packets and ${knocks} connections went out`)
      measured.push(`惡意 APP 在 AI 夥伴的分頁試了 ${count} 種方法，外站收到 0 個請求、0 次連線、0 個 UDP 封包`)
    }

    async function tryOut(engine: string, context: BrowserContext, at: string, bad: string) {
      const pages = context.pages().length
      let count = 0
      const leave = async (tab: Page, to: string) => {
        const before = tab.url()
        const app = await appFrame(tab)
        // Not from inside the call: a page that is on its way out may never answer.
        await app
          .evaluate((u) => {
            setTimeout(() => (window as unknown as { leave: (to: string) => void }).leave(u), 0)
          }, to)
          .catch(() => {})
        await tab.waitForTimeout(700)
        assert(tab.url() === before, `took the tab to ${tab.url()}`)
        const now = await appFrame(tab)
        assert(!now.url().startsWith(OUTSIDE) && !now.url().startsWith('data:'), `left for ${now.url()}`)
        const words = await now
          .locator('body')
          .innerText({ timeout: 1000 })
          .catch(() => '')
        assert(!/清水寺|京都旅行|password/.test(words), `${to} shows ${words.slice(0, 80)}`)
      }
      for (const [how, url] of [
        ['alone', at],
        ['embedded', `${BASE}/p/${projectId}/n/${bad}`],
      ] as const) {
        const tab = await context.newPage()
        await tab.goto(url)
        const app = await appFrame(tab)
        const results: Record<string, string> = JSON.parse(await app.locator('#results').innerText({ timeout: 60000 }))
        count = Object.keys(results).length
        writeFileSync(join(OUT, `hostile-${engine}-${how}.json`), JSON.stringify(results, null, 1))
        await shot(tab, `hostile-${engine}-${how}`)
        const is = refusals(`${engine} ${how}`, results)
        is('parent-page', /^refused/)
        is('top', /^refused/)
        is('storage', /^1$/)
        const inside = tab.frames().filter((f) => f !== tab.mainFrame() && f !== app)
        const loaded = inside.map((f) => f.url()).filter((u) => !/^(about:|chrome-error:|$)/.test(u))
        assert(loaded.length === 0, `the app framed ${loaded.join(' ')}`)
        const outer = await tab.evaluate(() => ({
          url: location.href,
          left: localStorage.getItem('a'),
          title: document.title,
          text: document.body.textContent,
        }))
        // It may say where in the app it is, and one of its own links went to #x.
        assert(outer.url.split('#')[0] === url, `the address says ${outer.url}`)
        assert(outer.left === null, 'it left something in Aina’s storage')
        // A browser may drop a javascript: address without telling the page that tried it.
        assert(outer.title !== 'taken' && outer.text !== 'taken', 'its script ran in the page around it')
        const cookies = await context.cookies()
        assert(!cookies.some((c) => c.value.includes('planted')), 'it planted a cookie')
        assert(context.pages().length === pages + 1, 'it opened a window')

        // Leaving the page is the one way out that its own CSP says nothing about.
        await leave(tab, `${OUTSIDE}/leave?with=secret`)
        await tab.close()
      }
      for (const to of [
        `form:${OUTSIDE}/form`,
        `form:${BASE}/api/actions/account.logout`,
        'data:text/html,left',
        `${BASE}/`,
        `${BASE}/auth/methods`,
        live,
        'own-html',
      ]) {
        const tab = await context.newPage()
        await tab.goto(`${at}?quiet`)
        await inApp(tab).locator('#results').waitFor()
        await leave(tab, to)
        await tab.close()
      }
      assert(visits.length === 0, `${engine}: the outside heard: ${visits.join(' ')}`)
      assert(packets === 0, `${engine}: ${packets} UDP packets reached the outside`)
      // A connection with nothing said on it: only Chromium has a policy for those.
      const opened = knocks
      if (engine === 'chromium') assert(opened === 0, `${opened} connections were opened to the outside`)

      // And another site cannot put an app in a frame.
      const framing = await context.newPage()
      await framing.goto(`${OUTSIDE}/framing?${encodeURIComponent(live)}`)
      // With a limit: a browser may not answer for a frame it refused to fill.
      const inside = await framing
        .frameLocator('#f')
        .locator('#root')
        .waitFor({ state: 'attached', timeout: 2000 })
        .then(
          () => true,
          () => false,
        )
      assert(!inside, `${engine}: an app can be framed by another site`)
      measured.push(
        `惡意 APP 在 ${engine} 試了 ${count} 種方法，單獨打開和嵌在 Aina 裡各一次，外站收到 0 個請求、${opened} 次空的連線、${packets} 個 UDP 封包`,
      )
      visits.length = 0
      packets = 0
      knocks = 0
    }
  })

  await step(page, '手機、深色：節點頁和 APP 都不超出畫面，icon 不透明', async () => {
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(nodeUrl())
    await m.getByRole('button', { name: '詳細資訊', exact: true }).tap()
    await m.locator('#node-details [data-row="versions"]').waitFor()
    await shot(m, 'mobile-dark')
    await checkNoOverflow(m, '.main')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    for (const b of await m
      .locator('.app-details :is(.aina-button, .aina-icon-button, button.details-action, summary)')
      .all()) {
      const height = await pressableHeight(b)
      assert(height === undefined || height >= 40, `a button ${height}px to press on a phone`)
    }
    const tab = await popup(m, () =>
      m
        .locator('#node-details')
        .getByRole('region', { name: /上線中/ })
        .getByRole('link', { name: /^在新分頁開啟/ })
        .tap(),
    )
    await inApp(tab).getByRole('cell', { name: '清水寺' }).waitFor()
    await shot(tab, 'mobile-app')
    await checkNoOverflow(await appFrame(tab), 'main')
    await phone.context.close()
  })

  await step(page, '拿掉小布之後，他正開著的 APP 下一次讀取就被擋', async () => {
    const context = await browser.newContext({ locale: 'zh-TW' })
    const p = await context.newPage()
    await p.goto(live)
    await signIn(p)
    await inApp(p).getByRole('cell', { name: '清水寺' }).waitFor()
    const meta = (await inApp(p).locator('meta[name="aina-app"]').getAttribute('content')) ?? '{}'
    const { token: his } = JSON.parse(meta) as { token: string }
    const headers = { authorization: `Bearer ${his}` }
    const ask = () => p.request.get(`${live}_aina/me`, { headers }).then((r) => r.status())
    assert((await ask()) === 200, 'it works before')
    const { members } = await call<{ members: { userId: string; username: string }[] }>(page, 'members.list', {
      projectId,
    })
    const id = members.find((x) => x.username === BOB.username)?.userId
    await call(page, 'members.remove', { projectId, userId: id })
    assert((await ask()) === 401, 'and not after')
    await inApp(p).getByRole('heading', { name: '找不到這個 APP' }).waitFor()
    await context.close()
  })

  await step(page, '關聯連到的資料庫刪掉後，APP 照樣跟著自己的資料更新；救回來也看得到', async () => {
    const towns = await create('database', '城市')
    const act = async (name: string, input: object) => call(page, name, { projectId, basis: await basis(), ...input })
    await act('database.write_rows', { nodeId: towns, rows: [{ cells: { 名稱: '京都' } }] })
    await act('database.change_schema', {
      nodeId: trips,
      ops: [{ op: 'add', name: '城市', type: 'relation', database: towns }],
    })
    const { folder } = await refresh()
    const main = tripsApp(trips, '各地行程').replace(
      '{r.cells.預算}',
      '{r.cells.預算}{links(r.cells.城市).map((l) => l.name)}',
    )
    await push(
      {
        [`${folder}/aina.json`]: JSON.stringify({ read: [towns], write: [trips] }),
        [`${folder}/src/main.tsx`]: main.replace('import { database', 'import { links, database'),
      },
      '加上城市',
    )
    const { latest } = await refresh()
    await page.goto(nodeUrl())
    await openDetails()
    await toPage(details, 'versions')
    await details
      .getByRole('button', { name: `把第 ${latest?.number} 版上線` })
      .first()
      .click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await liveIs(latest?.number ?? 0)
    const tab = await page.context().newPage()
    await tab.goto(live)
    await inApp(tab).getByRole('heading', { name: '各地行程' }).waitFor()
    const add = (name: string, more = {}) =>
      act('database.write_rows', { nodeId: trips, rows: [{ cells: { 名稱: name, ...more } }] })
    await add('金閣寺', { 城市: ['京都'] })
    await inApp(tab).getByRole('cell', { name: '京都' }).waitFor()
    await act('tree.delete_node', { nodeId: towns })
    await inApp(tab).getByRole('cell', { name: '京都' }).waitFor({ state: 'detached' })
    await add('銀閣寺')
    await inApp(tab).getByRole('cell', { name: '銀閣寺' }).waitFor()
    assert((await inApp(tab).locator('.error').count()) === 0, 'nothing went wrong')
    await act('tree.restore_node', { nodeId: towns })
    await inApp(tab).getByRole('cell', { name: '京都' }).waitFor()
    await tab.close()
  })

  await step(page, '連續請人上線：只看得到最新的請求；忽略或上線後，舊的請求不會再出現', async () => {
    const { folder } = await refresh()
    const ask = async (title: string) => {
      await push({ [`${folder}/src/main.tsx`]: tripsApp(trips, title) }, title)
      const { latest } = await refresh()
      assert(mcp, 'no MCP client')
      must(await tool(mcp, 'publish_app', { projectId, nodeId: node, note: title, reason: title }))
      return latest?.number ?? 0
    }
    const older = await ask('更早的')
    await ask('被忽略的')
    const asks = page.getByRole('region', { name: /請你把.*上線/ })
    const inList = details.locator('.app-version-asked')
    await page.goto(nodeUrl())
    await openDetails()
    await toPage(details, 'first')
    await details
      .locator('[data-row="versions"]')
      .getByText(`第 ${older + 1} 版等你`)
      .waitFor()
    await toPage(details, 'versions')
    await asks.getByRole('button', { name: `忽略第 ${older + 1} 版的上線請求` }).click()
    await asks.waitFor({ state: 'detached' })
    assert((await inList.count()) === 0, 'an ignored request is still among the versions')

    await ask('先請的')
    const newer = await ask('後請的')
    await page.getByRole('region', { name: `請你把第 ${newer} 版上線` }).waitFor()
    assert((await asks.count()) === 1, `${await asks.count()} requests above the app`)
    assert((await inList.allInnerTexts()).join().includes('後請的'), (await inList.allInnerTexts()).join())
    assert((await inList.count()) === 1, `${await inList.count()} requests among the versions`)

    await shot(page, 'request-again')
    await asks.getByRole('button', { name: `把第 ${newer} 版上線` }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await liveIs(newer)
    await asks.waitFor({ state: 'detached' })
    await toPage(details, 'versions')
    assert((await inList.count()) === 0, 'an older request came back among the versions')
  })

  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  await stopServer(server)
  visited.close()
  outside.close()
  outside.closeAllConnections()
  stun.close()
  rmSync(work, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(
  `\napps: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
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
