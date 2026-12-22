/**
 * An app's own files in headless Chromium, against a real server, with a real `git push`. The agent takes the
 * example for photos out of the AGENTS.md it cloned, as it stands, checks its types and pushes it: 小安 picks a
 * photo, it goes into a row and shows. She finds the folder in the library with the app's name on it, moves it,
 * and the app goes on. A second app tries the rest of the SDK: a large file through a lost connection and called
 * off halfway, thirty at once, a hostile HTML and SVG that must never run, and a sheet someone else changes.
 *
 * Screenshots go to web/out/app-files/, the chosen ones to docs/decisions/assets/app-files-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-app-files.ts    when the default port is taken
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'app-files')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

/** What a page gets on purpose: a browser that is offline, a piece at an old place, and writes that are refused. */
const EXPECTED =
  /Failed to load resource: (the server responded with a status of (403|404|409)|net::ERR_INTERNET_DISCONNECTED)|^An iframe which has both allow-scripts and allow-same-origin/

const PUBLISH: Record<string, string> = {
  wall: 'app-files-page',
  library: 'app-files-library',
  'library-dark': 'app-files-library-mobile-dark',
  'wall-dark': 'app-files-page-mobile-dark',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-files-'))
const dataDir = join(work, 'data')

type Server = { proc: ChildProcess; log: () => string; ready: Promise<void> }
function startServer(): Server {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE },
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
    for (const [i, p] of page.context().pages().entries()) await shot(p, `failure-${i}`).catch(() => undefined)
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

type Listed = { files: { id: string; name: string; folder: string; size: number }[]; total: number }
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

/** An app that is nothing but the SDK, for the steps to call. */
const benchApp = `import * as sdk from '@aina/sdk'
Object.assign(window, { sdk })
document.body.append(Object.assign(document.createElement('h1'), { textContent: '工具' }))
`
type Sdk = typeof import('../../sdk/src/index')
declare const sdk: Sdk

const server = startServer()
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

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
  let budget = ''
  let wall = ''
  let bench = ''
  let mcp: Client | null = null
  let tab: Page = page
  const photo = join(work, '清水寺.png')

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const create = async (kind: string, title: string) =>
    (await act<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const appOf = async (nodeId: string) => {
    assert(mcp, 'no MCP client')
    return must(await tool<Overview & { filesFolder: string | null }>(mcp, 'get_app', { projectId, nodeId }))
  }
  /** Pushes, puts the build live as 小安, and opens it. */
  const release = async (nodeId: string, manifest: object, main: string) => {
    const { folder } = await appOf(nodeId)
    const said = await push(
      { [`${folder}/aina.json`]: JSON.stringify(manifest), [`${folder}/src/main.tsx`]: main },
      '新版',
    )
    assert(said.includes('建置成功'), said)
    await act('apps.publish', { nodeId, buildId: (await appOf(nodeId)).versions[0]?.buildId })
    const at = (await appOf(nodeId)).live?.url
    assert(at, 'it is not live')
    return at
  }
  const visit = async (url: string) => {
    const p = await ann.context.newPage()
    p.setDefaultTimeout(15000)
    p.on('console', (m) => {
      if (m.type() !== 'error') return
      if (EXPECTED.test(m.text())) expectedHttp++
      else consoleErrors.push(`app: ${m.text()}`)
    })
    p.on('pageerror', (e) => consoleErrors.push(`app pageerror: ${e.message}`))
    await p.goto(url)
    return p
  }
  const library = async (folder = '') =>
    (await call<Listed>(page, 'files.list', { projectId, limit: 20_000, ...(folder && { folder }) })).files

  await step(page, '小安準備好資料庫、試算表和兩個 APP，Agent 把 repo 拿下來', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    trips = await create('database', '行程')
    await act('database.change_schema', { nodeId: trips, ops: [{ op: 'add', name: '照片', type: 'file' }] })
    budget = await create('sheet', '預算')
    wall = await create('app', '相片牆')
    bench = await create('app', '工具')
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT, canCreateProjects: false })
    await call(page, 'agents.set_grant', { agentId: agent.id, projectId, role: 'develop' })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      projects: [projectId],
      expiresAt: null,
    })
    mcp = await connect(issued.mcpUrl, issued.token)
    const { repo } = await appOf(wall)
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${issued.token}@`), clone)
    writeFileSync(photo, await page.screenshot())
  })

  await step(page, 'AGENTS.md 裡的相片範例照抄就能用：型別正確，選照片、上傳、寫進一列、顯示出來', async () => {
    const guide = readFileSync(join(clone, 'AGENTS.md'), 'utf8')
    const example = [...guide.matchAll(/```tsx\n([\s\S]*?)```/g)]
      .map((m) => m[1] ?? '')
      .find((code) => code.includes('files.upload('))
    assert(example, 'no example for photos')
    tab = await visit(await release(wall, { write: [trips] }, example.replace('nd_…', trips)))
    symlinkSync(join(WEB, 'node_modules'), join(clone, 'node_modules'))
    await new Promise<void>((resolve, reject) => {
      const tsc = spawn(join(REPO, 'node_modules/.bin/tsc'), ['--noEmit', '-p', clone], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = ''
      tsc.stdout.on('data', (b: Buffer) => {
        out += b.toString()
      })
      tsc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(out))))
    })
    rmSync(join(clone, 'node_modules'))
    await tab.getByLabel('加照片').setInputFiles(photo)
    const picture = tab.getByRole('img', { name: '清水寺.png' })
    await picture.waitFor()
    await picture.evaluate((img: HTMLImageElement) => img.decode())
    assert((await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)) === 1360, 'the picture shows')
    await shot(tab, 'wall')
    const [kept] = await library()
    assert(kept?.folder === '相片牆/照片' && kept.name === '清水寺.png', JSON.stringify(kept))
    assert((await appOf(wall)).filesFolder === '相片牆', 'get_app says where')
  })

  await step(page, '檔案庫標出這是哪個 APP 的資料夾，從選單打開 APP；資料夾改名後 APP 照常', async () => {
    await page.goto(`${BASE}/p/${projectId}/files`)
    const row = page.locator('.files-row').filter({ hasText: '相片牆' })
    await row.getByText('APP「相片牆」的資料夾').waitFor({ state: 'attached' })
    await row.click()
    await page.keyboard.press('F2')
    await page.locator('.files-rename').fill('牆上的照片')
    await page.keyboard.press('Enter')
    const moved = page.locator('.files-row').filter({ hasText: '牆上的照片' })
    await moved.getByText('APP「相片牆」的資料夾').waitFor({ state: 'attached' })
    await page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await page.getByText('這個 APP 可以新增、改名和刪除裡面的檔案。').waitFor()
    await shot(page, 'library')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await tab.getByLabel('加照片').setInputFiles(photo)
    await tab.getByRole('img', { name: '清水寺 (2).png' }).waitFor()
    assert((await library('牆上的照片/照片')).length === 2, 'the next one goes along')
    await moved.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '開啟 APP' }).click()
    await page.waitForURL(`${BASE}/p/${projectId}/n/${wall}`)
    await tab.close()
  })

  await step(page, '大檔案：斷線後接著傳，內容一個位元組都不差；取消後什麼都沒留下；一次三十個', async () => {
    tab = await visit(await release(bench, { write: [budget] }, benchApp))
    await tab.getByRole('heading', { name: '工具' }).waitFor()
    const big = randomBytes(20 * 1024 * 1024)
    const path = join(work, '影片.bin')
    writeFileSync(path, big)
    await tab.evaluate(() => {
      const input = Object.assign(document.createElement('input'), { type: 'file', id: 'pick' })
      document.body.append(input)
    })
    await tab.locator('#pick').setInputFiles(path)
    const cdp = await ann.context.newCDPSession(tab)
    const line = (offline: boolean, uploadThroughput = 6 * 1024 * 1024) =>
      cdp.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput })
    await cdp.send('Network.enable')
    const start = () =>
      tab.evaluate(() => {
        const file = (document.querySelector('#pick') as HTMLInputElement).files?.[0]
        if (!file) throw new Error('nothing picked')
        const stop = new AbortController()
        const state = { sent: 0, stop: () => stop.abort(), result: '' }
        Object.assign(window, { state })
        const onProgress = (sent: number) => {
          state.sent = sent
        }
        sdk.files.upload(file, { folder: '影片', onProgress, signal: stop.signal }).then(
          (f) => {
            state.result = f.id
          },
          (e) => {
            state.result = (e as Error).name
          },
        )
      })
    const state = () =>
      tab.evaluate(() => ({ ...(window as unknown as { state: { sent: number; result: string } }).state }))
    const until = async (what: string, done: (s: { sent: number; result: string }) => boolean) => {
      for (let i = 0; i < 300; i++) {
        const s = await state()
        if (done(s)) return s
        await tab.waitForTimeout(100)
      }
      throw new Error(`${what}: ${JSON.stringify(await state())}`)
    }
    await line(false)
    await start()
    await until('under way', (s) => s.sent > 9 * 1024 * 1024)
    await line(true)
    await tab.waitForTimeout(1500)
    assert((await state()).result === '', 'it waits for the connection')
    await line(false, -1)
    const { result } = await until('arrived', (s) => s.result !== '')
    const back = await tab.evaluate(async (id) => {
      const bytes = await (await fetch(sdk.fileUrl({ id }))).arrayBuffer()
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('')
    }, result)
    assert(back === createHash('sha256').update(big).digest('hex'), 'not the same bytes')

    await line(false)
    await start()
    await until('under way again', (s) => s.sent > 1024 * 1024)
    await tab.evaluate(() => (window as unknown as { state: { stop: () => void } }).state.stop())
    await until('called off', (s) => s.result === 'AbortError')
    await line(false, -1)
    assert((await library('工具')).length === 1, 'nothing is left of it')

    const many = await tab.evaluate(async () => {
      const made = Array.from({ length: 30 }, (_, i) => new Blob([`第 ${i} 個`]))
      const saved = await Promise.all(made.map((b, i) => sdk.files.upload(b, { name: `${i}.txt`, folder: '很多' })))
      return saved.length
    })
    assert(many === 30 && (await library('工具/很多')).length === 30, 'all thirty are kept')
  })

  await step(page, '下載、改名、刪除；上傳的 HTML 和 SVG 只會下載，不會執行', async () => {
    const urls = await tab.evaluate(async () => {
      const evil = '<script>top.stolen = 1; parent.stolen = 1</script>'
      const page = await sdk.files.upload(new Blob([evil]), { name: 'evil.html' })
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="top.stolen = 1"><rect width="9" height="9"/></svg>'
      const picture = await sdk.files.upload(new Blob([svg]), { name: 'evil.svg' })
      return [page, picture].map((f) => sdk.fileUrl(f))
    })
    for (const url of urls) {
      const [download] = await Promise.all([
        tab.waitForEvent('download'),
        tab.evaluate((href) => {
          const a = Object.assign(document.createElement('a'), { href })
          document.body.append(a)
          a.click()
        }, url),
      ])
      assert(download.suggestedFilename().startsWith('evil.'), download.suggestedFilename())
    }
    assert((await tab.evaluate(() => 'stolen' in window)) === false, 'it ran')
    const names = await tab.evaluate(async () => {
      const { files } = await sdk.files.list()
      const [first, second] = files
      if (!first || !second) throw new Error('no files')
      const renamed = await sdk.files.rename(first.id, '改過.html')
      await sdk.files.remove(second.id)
      return [renamed.name, ...(await sdk.files.list({ query: '改過' })).files.map((f) => f.name)]
    })
    assert(names.join() === '改過.html,改過.html', names.join())
  })

  await step(page, '寫入試算表；別人插入一列之後，舊的位置被退回，重新讀取就能寫', async () => {
    const wrote = await tab.evaluate(async (id) => {
      const [tab] = await sdk.sheetTabs(id)
      if (!tab) throw new Error('no tab')
      await sdk.writeSheet(id, tab.name, 'A1:B2', [
        ['機票', 12000],
        ['兩人', '=B1*2'],
      ])
      await sdk.writeSheet(id, tab.name, 'B1', [[13000]])
      return (await sdk.readSheet(id, tab.name, 'A1:B2')).values
    }, budget)
    assert(JSON.stringify(wrote) === '[["機票",13000],["兩人",26000]]', JSON.stringify(wrote))
    await act('sheet.edit_structure', { nodeId: budget, tab: '工作表1', op: 'insert', at: '1', count: 1 })
    const said = await tab.evaluate(async (id) => {
      // Reading something else in between is not having seen the rows that moved.
      await sdk.files.list()
      const refused = await sdk.writeSheet(id, '工作表1', 'B1', [[1]]).then(
        () => 'written',
        (e) => (e as { code: string }).code,
      )
      const { values } = await sdk.readSheet(id, '工作表1', 'A1:B3')
      await sdk.writeSheet(id, '工作表1', 'B2', [[14000]])
      return [refused, values[0]?.[1] ?? 'empty', (await sdk.readSheet(id, '工作表1', 'B2')).values[0]?.[0]]
    }, budget)
    assert(said.join() === 'conflict,empty,14000', said.join())
    await tab.close()
  })

  await step(page, '手機、深色：檔案庫的標示和 APP 都不超出畫面，icon 不透明', async () => {
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    const m = phone.page
    await m.goto(`${BASE}/p/${projectId}/files`)
    await m.locator('.files-app').first().waitFor()
    await shot(m, 'library-dark')
    await checkNoOverflow(m, '.files')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await m.goto((await appOf(wall)).live?.url ?? '')
    await m.getByRole('img', { name: '清水寺.png' }).waitFor()
    await shot(m, 'wall-dark')
    await phone.context.close()
  })

  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(
  `\napp-files: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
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
