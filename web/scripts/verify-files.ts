/**
 * The file library in headless Chromium against a real server, with a real MCP client and curl. 小安 drops
 * several files and a whole folder (real drags, through the DevTools protocol), previews an image, a
 * video, audio, a PDF, text and code, and opens a hostile HTML and SVG that must never run. An upload is
 * cut off by losing the network and another by the server restarting; both go on from where they were
 * and arrive byte for byte. The same name makes a new version and the old one comes back. An agent lists,
 * uploads and downloads with the curl lines its tools hand out, and its links stop the moment its access
 * does. 200 files go in at once, 3000 scroll. Then tags, moves, deletes and undo, the keyboard, a second
 * person changing the same files, a lost connection, someone else logging in halfway through an upload, and
 * a phone in the dark theme.
 *
 * Screenshots go to web/out/files/, the chosen ones to docs/decisions/assets/files-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-files.ts    when the default port is taken
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, type CDPSession, chromium, type Page } from 'playwright'
import { removeSamples } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'files')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3960)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

/** Statuses the app gets on purpose: a login that ended, a piece at an old offset, a server that is down, a browser offline. */
const EXPECTED =
  /Failed to load resource: (the server responded with a status of (401|409)|net::ERR_(INTERNET_DISCONNECTED|CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED))/

const PUBLISH: Record<string, string> = {
  library: 'files-library',
  uploading: 'files-uploading',
  'preview-pdf': 'files-preview-pdf',
  'preview-html': 'files-preview-html',
  versions: 'files-versions',
  selected: 'files-selected',
  'mobile-dark': 'files-mobile-dark',
  'mobile-details': 'files-mobile-details',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const work = mkdtempSync(join(tmpdir(), 'aina-verify-files-'))
const dataDir = join(work, 'data')
const local = join(work, 'local')

type Server = { proc: ChildProcess; log: () => string; ready: Promise<void> }
function startServer(): Server {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE, AINA_MAX_FILE_MB: '100' },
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

/** Drags real files and folders from the disk onto the page, the way a file manager does. */
async function dropPaths({ page, cdp }: Viewer, paths: string[], onto: string, beforeDrop?: () => Promise<void>) {
  const box = await page.locator(onto).first().boundingBox()
  assert(box, `nothing to drop onto: ${onto}`)
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + Math.min(box.height / 2, 200)) }
  const data = { items: [], files: paths, dragOperationsMask: 1 }
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
  await beforeDrop?.()
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data })
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const write = (path: string, body: string | Uint8Array) => {
  const full = join(local, path)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, body)
  return full
}

/** One second of a tone, as a WAV file. */
function wav(): Uint8Array {
  const rate = 8000
  const out = Buffer.alloc(44 + rate * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + rate * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(rate * 2, 40)
  for (let i = 0; i < rate; i++)
    out.writeInt16LE(Math.round(Math.sin((i * 440 * 2 * Math.PI) / rate) * 8000), 44 + i * 2)
  return out
}

/** A one-page PDF whose open action tries to run a script. */
function pdf(line: string): string {
  const stream = `BT /F1 28 Tf 60 720 Td (${line}) Tj ET`
  const objects = [
    '<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert\\(1\\))>>>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((o, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return at
  })
  const xref = out.length
  const lines = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  return `${out}xref\n0 6\n0000000000 65535 f \n${lines}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
}

/** A picture and a short film, drawn by the browser itself. */
const drawn = (page: Page) =>
  page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 600 })
    const g = canvas.getContext('2d')
    if (!g) throw new Error('no canvas')
    const paint = (t: number) => {
      const sky = g.createLinearGradient(0, 0, 0, 600)
      sky.addColorStop(0, '#f6c28b')
      sky.addColorStop(1, '#7fa7c9')
      g.fillStyle = sky
      g.fillRect(0, 0, 960, 600)
      g.fillStyle = '#c4432b'
      for (let i = 0; i < 6; i++) {
        const x = 90 + i * 140 + t * 20
        g.fillRect(x, 260, 14, 300)
        g.fillRect(x + 80, 260, 14, 300)
        g.fillRect(x - 16, 236, 126, 18)
        g.fillRect(x - 4, 284, 102, 12)
      }
      g.fillStyle = '#35513b'
      g.fillRect(0, 540, 960, 60)
    }
    const bytes = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())]
    paint(0)
    const png = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
    const recorder = new MediaRecorder(canvas.captureStream(15), { mimeType: 'video/webm' })
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => parts.push(e.data)
    recorder.start()
    for (let t = 1; t <= 12; t++) {
      paint(t / 6)
      await new Promise((r) => setTimeout(r, 70))
    }
    const stopped = new Promise((r) => {
      recorder.onstop = r
    })
    recorder.stop()
    await stopped
    if (!png) throw new Error('no picture')
    return { png: await bytes(png), webm: await bytes(new Blob(parts)) }
  })

async function dismissToasts(page: Page) {
  for (const close of await page.locator('.aina-toast > .aina-icon-button').all()) await close.click().catch(() => {})
  await page.locator('.aina-toast').first().waitFor({ state: 'detached' })
}

type FileInfo = {
  id: string
  folder: string
  name: string
  version: number
  size: number
  mime: string
  tags: string[]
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

const hostileHtml = `<!doctype html><html><head><title>pwned</title></head><body onload="fetch('/pwned')">
<h1>活動報名</h1>
<script>
  fetch('/pwned');
  try { top.document.title = 'pwned' } catch {}
  document.cookie = 'pwned=1';
</script>
<img src=x onerror="fetch('/pwned')">
</body></html>
`
const hostileSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" onload="fetch('/pwned')">
  <script>fetch('/pwned'); document.cookie = 'pwned=1'</script>
  <circle cx="100" cy="100" r="80" fill="red"/>
</svg>
`

let server = startServer()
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
  // The headless shell has no PDF viewer; the full browser does.
  const browser = await chromium.launch({ channel: 'chromium', args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  const pwned: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('pwned')) pwned.push(r.url())
  })
  let projectId = ''
  let mcp: Client | null = null
  let agentId = ''

  const grid = page.getByRole('grid', { name: '檔案清單' })
  const row = (name: string) => grid.getByRole('row').filter({ hasText: name })
  const tray = page.getByRole('region', { name: '上傳', exact: true })
  const trayRow = (name: string) => tray.getByRole('listitem').filter({ hasText: name })
  const details = page.getByRole('complementary', { name: '詳細資訊' })
  const preview = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '關閉預覽' }) })
  const files = async () => (await call<{ files: FileInfo[] }>(page, 'files.list', { projectId, limit: 20000 })).files
  const fileNamed = async (name: string) => {
    const f = (await files()).find((x) => x.name === name)
    assert(f, `「${name}」 is not in the list`)
    return f
  }
  const settled = async (n: number) => {
    await tray.locator('.uploads-summary').getByText(`${n} 個檔案上傳完成`, { exact: true }).waitFor({ timeout: 30000 })
    await tray.getByRole('button', { name: '關閉上傳清單' }).click()
  }
  const contentHash = async (f: FileInfo, version = f.version) => {
    const res = await page.request.get(`${BASE}/api/files/content/${projectId}/${f.id}/${version}`)
    assert(res.ok(), `content answered ${res.status()}`)
    return sha256(await res.body())
  }
  const throttle = (bytesPerSecond: number, offline = false) =>
    ann.cdp.send('Network.emulateNetworkConditions', {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: bytesPerSecond,
    })
  const openFile = async (name: string) => {
    await row(name).dblclick()
    await preview.waitFor()
  }
  const closePreview = async () => {
    await preview.getByRole('button', { name: '關閉預覽' }).click()
    await preview.waitFor({ state: 'hidden' })
  }

  await step(page, '小安建立帳號和專案，從專案首頁和側邊欄都進得去檔案', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('link', { name: `打開「${PROJECT}」的檔案` }).click()
    await page.getByRole('heading', { name: '還沒有檔案' }).waitFor()
    assert(page.url().endsWith(`/p/${projectId}/files`), page.url())
    await shot(page, 'empty')
    await page.goto(`${BASE}/p/${projectId}`)
    const item = page.getByRole('treeitem', { name: PROJECT })
    await item.hover()
    await item.locator('.tree-action-files').click()
    await page.getByRole('heading', { name: '還沒有檔案' }).waitFor()
  })

  const media = await drawn(page)
  const png = new Uint8Array(media.png)
  const report = '京都行程\n\n第一天去伏見稻荷，早上人比較少。\n'

  await step(page, '拖入多個檔案和整個資料夾，每個檔案各有狀態，資料夾保留層級', async () => {
    const top = [
      write('鳥居.png', png),
      write('鴨川散步.webm', new Uint8Array(media.webm)),
      write('車站廣播.wav', wav()),
      write('住宿確認.pdf', pdf('Kyoto Station Hotel')),
      write('行程.txt', report),
      write('舊的清單.txt', new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5, 0xb4, 0xfa, 0xb8, 0xd5])),
      write('換算.py', 'def yen(twd):\n    """台幣換日圓"""\n    return twd * 4.6\n'),
      write('活動報名.html', hostileHtml),
      write('地圖.svg', hostileSvg),
      write('空白.txt', ''),
    ]
    write('收據/交通/特急券.txt', '特急券 3,600 円\n')
    write('收據/交通/巴士一日券.txt', '巴士 700 円\n')
    write('收據/湯豆腐.txt', '湯豆腐 2,400 円\n')
    write('收據/.DS_Store', 'junk')
    await dropPaths(ann, [...top, join(local, '收據')], '.files', async () => {
      await page.locator('.files-drop').waitFor()
      await shot(page, 'dropping')
    })
    await tray.waitFor()
    await settled(13)
    const all = await files()
    assert(all.length === 13, `13 files expected, got ${all.length}`)
    assert(!all.some((f) => f.name === '.DS_Store'), 'system files stay behind')
    assert(all.find((f) => f.name === '特急券.txt')?.folder === '收據/交通', 'the folder keeps its shape')
    await row('收據').locator('.files-cell-size').getByText('3 個檔案').waitFor()
    for (const f of all) {
      const from = f.folder ? join(local, f.folder, f.name) : join(local, f.name)
      assert((await contentHash(f)) === sha256(readFileSync(from)), `「${f.name}」 differs from what was sent`)
    }
    const types = Object.fromEntries(all.map((f) => [f.name, f.mime]))
    assert(types['活動報名.html'] === 'text/html' && types['地圖.svg'] === 'image/svg+xml', JSON.stringify(types))
  })

  await step(page, '從按鈕選檔也能上傳，副檔名騙不了型別', async () => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '上傳檔案' }).click()
    await (await chooser).setFiles([write('其實是圖片.txt', png)])
    await settled(1)
    assert((await fileNamed('其實是圖片.txt')).mime === 'image/png', 'the type comes from the content')
    await page.locator('.titlebar').getByRole('button', { name: '詳細資訊' }).click()
    await row('鳥居.png').click()
    await details.getByText('image/png').waitFor()
    await shot(page, 'library')
  })

  await step(page, '預覽圖片、影片、音訊、PDF、文字和程式碼', async () => {
    await openFile('鳥居.png')
    assert(page.url().includes('?file='), 'the preview has an address')
    await page.waitForFunction(
      () => (document.querySelector<HTMLImageElement>('.preview-image')?.naturalWidth ?? 0) === 960,
    )
    await shot(page, 'preview-image')
    await page.goBack()
    await preview.waitFor({ state: 'hidden' })
    await openFile('鴨川散步.webm')
    await page.waitForFunction(
      () => (document.querySelector<HTMLVideoElement>('.preview-video')?.videoWidth ?? 0) === 960,
    )
    await closePreview()
    await openFile('車站廣播.wav')
    await page.waitForFunction(() => (document.querySelector<HTMLAudioElement>('.preview-audio')?.duration ?? 0) > 0.9)
    await closePreview()
    await openFile('住宿確認.pdf')
    await page.waitForTimeout(1200)
    const frame = await page.locator('.preview-frame').screenshot()
    const colors = await page.evaluate(
      async (bytes) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
        const canvas = new OffscreenCanvas(image.width, image.height)
        const g = canvas.getContext('2d')
        g?.drawImage(image, 0, 0)
        const { data } = g?.getImageData(0, 0, image.width, image.height) ?? { data: [] }
        const seen = new Set<number>()
        for (let i = 0; i < data.length; i += 4)
          seen.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0))
        return seen.size
      },
      [...frame],
    )
    assert(colors > 20, `the PDF frame looks blank (${colors} colors)`)
    await shot(page, 'preview-pdf')
    await closePreview()
    await openFile('行程.txt')
    await preview.locator('pre').getByText('伏見稻荷').waitFor()
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await openFile('舊的清單.txt')
    await preview.locator('pre').getByText('中文測試').waitFor()
    await closePreview()
    await openFile('換算.py')
    await preview.locator('pre').getByText('台幣換日圓').waitFor()
    await closePreview()
  })

  await step(page, '惡意的 HTML 和 SVG 只顯示原始碼，直接打開網址也不會執行', async () => {
    for (const name of ['活動報名.html', '地圖.svg']) {
      await openFile(name)
      await preview.locator('pre').getByText("fetch('/pwned')").first().waitFor()
      if (name.endsWith('html')) await shot(page, 'preview-html')
      await closePreview()
      const f = await fileNamed(name)
      const url = `${BASE}/api/files/content/${projectId}/${f.id}/${f.version}`
      const res = await page.request.get(url)
      const h = res.headers()
      assert(h['x-content-type-options'] === 'nosniff', 'nosniff')
      assert(h['content-security-policy']?.includes('sandbox'), 'a sandbox policy')
      assert(h['content-type'] === 'application/octet-stream', `type ${h['content-type']}`)
      assert(h['content-disposition']?.startsWith('attachment'), 'an attachment')
      const tab = await ann.context.newPage()
      tab.on('request', (r) => {
        if (r.url().includes('pwned')) pwned.push(r.url())
      })
      const download = tab.waitForEvent('download')
      await tab.goto(url).catch(() => undefined)
      assert((await download).suggestedFilename() === name, 'the address downloads the file')
      await tab.close()
      // Embedded by a page of Aina's own origin, the closest a hostile file gets to running.
      await page.evaluate(async (src) => {
        for (const [tag, attr] of [
          ['iframe', 'src'],
          ['img', 'src'],
        ] as const) {
          const el = document.createElement(tag)
          el.setAttribute(attr, src)
          document.body.append(el)
          await new Promise((r) => setTimeout(r, 300))
          el.remove()
        }
      }, url)
    }
    assert(pwned.length === 0, `something ran: ${pwned.join(', ')}`)
    assert(!(await page.context().cookies()).some((c) => c.name === 'pwned'), 'no cookie was set')
    assert(!(await page.title()).includes('pwned'), 'the title is untouched')
  })

  const film = randomBytes(40 * 1024 * 1024)
  await step(page, '上傳中斷線，恢復後從斷掉的地方接著傳，內容一致', async () => {
    const path = write('旅行影片.bin', film)
    await throttle(12 * 1024 * 1024)
    const offsets: number[] = []
    page.on('request', (r) => {
      const m = r.url().match(/\/api\/files\/uploads\/.*offset=(\d+)/)
      if (m) offsets.push(Number(m[1]))
    })
    await dropPaths(ann, [path], '.files')
    await trayRow('旅行影片.bin')
      .getByText(/^[3-6]\d%$/)
      .waitFor({ timeout: 20000 })
    await throttle(0, true)
    await trayRow('旅行影片.bin').getByText('連線中斷，恢復後會接著傳').waitFor()
    await shot(page, 'offline')
    await throttle(-1)
    await settled(1)
    const f = await fileNamed('旅行影片.bin')
    assert((await contentHash(f)) === sha256(film), 'the resumed upload is byte for byte the same')
    assert(offsets.filter((o) => o === 0).length === 1, `sent from the start again: ${offsets.join(', ')}`)
  })

  await step(page, '上傳中伺服器重啟，起來後接著傳，內容一致', async () => {
    const bytes = randomBytes(40 * 1024 * 1024)
    await throttle(12 * 1024 * 1024)
    await dropPaths(ann, [write('相機備份.bin', bytes)], '.files')
    await trayRow('相機備份.bin')
      .getByText(/^[3-6]\d%$/)
      .waitFor({ timeout: 20000 })
    await stopServer(server)
    await trayRow('相機備份.bin').getByText('連線中斷，恢復後會接著傳').waitFor()
    server = startServer()
    await server.ready
    await throttle(-1)
    await settled(1)
    assert((await contentHash(await fileNamed('相機備份.bin'))) === sha256(bytes), 'the same bytes after a restart')
  })

  await step(page, '太大的檔案自己失敗，其他照常；取消的不留下東西；換頁後繼續傳', async () => {
    const big = write('太大的備份.bin', '')
    truncateSync(big, 101 * 1024 * 1024)
    await dropPaths(ann, [big, write('車票.txt', '京都 → 大阪\n')], '.files')
    await trayRow('太大的備份.bin').getByText('單一檔案最多 100 MB').waitFor()
    await trayRow('車票.txt').getByText('完成').waitFor()
    await tray.locator('.uploads-summary').getByText('1 個完成，1 個失敗').waitFor()
    await shot(page, 'failed')
    truncateSync(big, 3)
    await tray.getByRole('button', { name: '關閉上傳清單' }).click()

    await page.route('**/api/actions/files.start_upload', (r) =>
      r.fulfill({ json: { ok: false, error: { code: 'internal', message: '伺服器出錯了' } } }),
    )
    await dropPaths(ann, [write('再試一次.txt', '第二次就好\n')], '.files')
    await trayRow('再試一次.txt').getByText('伺服器出錯了').waitFor()
    await page.unroute('**/api/actions/files.start_upload')
    await trayRow('再試一次.txt').getByRole('button', { name: '再試一次上傳「再試一次.txt」' }).click()
    await settled(1)

    await throttle(8 * 1024 * 1024)
    await dropPaths(
      ann,
      [write('不要了.bin', film), write('路上拍的.bin', film.subarray(0, 24 * 1024 * 1024))],
      '.files',
    )
    await trayRow('不要了.bin')
      .getByText(/^[1-9]\d?%$/)
      .waitFor()
    await shot(page, 'uploading')
    await trayRow('不要了.bin').getByRole('button', { name: '取消上傳「不要了.bin」' }).click()
    await page.locator('.breadcrumb').getByRole('link', { name: PROJECT }).click()
    await page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    assert(await trayRow('路上拍的.bin').isVisible(), 'the tray follows to other pages')
    await throttle(-1)
    await tray.locator('.uploads-summary').getByText('1 個檔案上傳完成').waitFor({ timeout: 20000 })
    await trayRow('路上拍的.bin').getByRole('button', { name: '在資料夾裡顯示「路上拍的.bin」' }).click()
    await row('路上拍的.bin').waitFor()
    await row('舊的清單.txt').waitFor()
    await tray.getByRole('button', { name: '關閉上傳清單' }).click()
    assert(!(await files()).some((f) => f.name === '不要了.bin'), 'a cancelled upload is not listed')
    const left = readdirSync(dataDir, { recursive: true }).filter((p) => /uploads\/up_/.test(String(p)))
    assert(left.length === 0, `half files left behind: ${left.join(', ')}`)
  })

  await step(page, '同名上傳是新版本，舊版可以下載和取回', async () => {
    await dropPaths(ann, [write('行程.txt', `${report}第二天去嵐山。\n`)], '.files')
    await trayRow('行程.txt').getByText('完成，這是第 2 版').waitFor()
    await settled(1)
    await row('行程.txt').click()
    const versions = details.getByRole('region', { name: '版本' })
    await versions.getByText('第 2 版').waitFor()
    const [old] = await Promise.all([
      page.waitForEvent('download'),
      versions.getByRole('link', { name: '下載第 1 版' }).click(),
    ])
    assert(old.suggestedFilename() === '行程.txt', old.suggestedFilename())
    assert(readFileSync(await old.path(), 'utf8') === report, 'the old version is what was first sent')
    await versions.getByRole('button', { name: '取回第 1 版' }).click()
    await versions.getByText('第 3 版').waitFor()
    await row('行程.txt').getByRole('button', { name: '「行程.txt」的動作', includeHidden: true }).click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const history = page.getByRole('dialog', { name: /修改紀錄.*行程\.txt/ })
    await history.getByText('取回「行程.txt」的舊版').waitFor()
    const listed = await history.locator('li.change').allInnerTexts()
    assert(
      listed.length === 3 && listed.every((t) => t.includes('行程.txt')),
      `only this file's: ${listed.join(' | ')}`,
    )
    await history.getByRole('button', { name: '關閉', exact: true }).click()
    await history.waitFor({ state: 'hidden' })
    const f = await fileNamed('行程.txt')
    assert(
      f.version === 3 && (await contentHash(f)) === sha256(Buffer.from(report)),
      'the old content is current again',
    )
    await dismissToasts(page)
    await shot(page, 'versions')
  })

  await step(page, 'AI 夥伴用 MCP 列出檔案，照 curl 說明上傳和下載', async () => {
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    agentId = agent.id
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId,
      name: null,
      expiresAt: null,
    })
    const client = await connect(issued.mcpUrl, issued.token)
    mcp = client
    const names = (await client.listTools()).tools.map((t) => t.name)
    for (const n of ['list_files', 'get_download_url', 'create_upload_url']) assert(names.includes(n), `no ${n} tool`)
    const listed = must(await tool<{ files: FileInfo[] }>(client, 'list_files', { projectId, folder: '收據' }))
    assert(listed.files.length === 3, `the agent sees 3 receipts, got ${listed.files.length}`)

    const body = randomBytes(300_000)
    const source = write('from-agent.bin', body)
    type Link = { url?: string; curl?: string }
    const up = must(
      await tool<Link>(client, 'create_upload_url', {
        projectId,
        folder: '報告',
        name: '交通費.bin',
        reason: '整理收據',
        curl: true,
      }),
    )
    assert(up.curl && !up.url && !up.curl.includes(issued.token), 'one command, and no long-lived token in it')
    const run = (line: string) => execFileSync('sh', ['-c', line], { cwd: local, encoding: 'utf8', stdio: 'pipe' })
    const quotedPath = up.curl.match(/-T ('[^']*')/)?.[1]
    assert(quotedPath, up.curl)
    const answer = JSON.parse(run(up.curl.replace(quotedPath, `'${source}'`))) as Outcome<FileInfo>
    assert(must(answer).folder === '報告', JSON.stringify(answer))
    let refused = ''
    try {
      run(up.curl.replace(quotedPath, `'${source}'`))
    } catch (e) {
      refused = String((e as { stdout: string }).stdout)
    }
    assert(refused.includes('not_found'), `a used link answered ${refused}`)

    const wanted = { projectId, fileId: must(answer).id }
    const down = must(await tool<Link>(client, 'get_download_url', { ...wanted, curl: true }))
    run(down.curl ?? '')
    assert(sha256(readFileSync(join(local, '交通費.bin'))) === sha256(body), 'curl got the same bytes')

    const spare = must(
      await tool<Link>(client, 'create_upload_url', { projectId, name: '不該出現.bin', reason: '測試權限' }),
    )
    const link = must(await tool<Link>(client, 'get_download_url', wanted))
    assert((await fetch(link.url ?? '')).status === 200, 'the link works while the agent may read')
    await call(page, 'members.set_agent_access', { projectId, access: 'private' })
    const [read, put] = [await fetch(link.url ?? ''), await fetch(spare.url ?? '', { method: 'PUT', body: 'x' })]
    assert(read.status === 404 && put.status === 404, `links outlived the access: ${read.status}, ${put.status}`)
    const gone = await tool(client, 'list_files', { projectId })
    assert(!gone.ok && gone.error.code === 'not_found', JSON.stringify(gone))
    await row('報告').waitFor()
  })

  await step(page, '一次上傳 200 個檔案', async () => {
    for (let i = 1; i <= 200; i++)
      write(`相片/IMG_${String(i).padStart(4, '0')}.png`, Buffer.concat([png, Buffer.from(`${i}`)]))
    const t0 = Date.now()
    await dropPaths(ann, [join(local, '相片')], '.files')
    await tray
      .locator('.uploads-summary')
      .getByText(/^正在上傳/)
      .waitFor()
    await settled(200)
    measured.push(`200 files of ${Math.round(png.length / 1024)} KB dropped to all listed: ${Date.now() - t0} ms`)
    await row('相片').locator('.files-cell-size').getByText('200 個檔案').waitFor()
  })

  await step(page, '標籤、篩選、搜尋、排序、多選搬移、刪除和復原', async () => {
    await row('住宿確認.pdf').click()
    await details.getByRole('combobox', { name: '加標籤' }).fill('住宿')
    await page.keyboard.press('Enter')
    await row('住宿確認.pdf').getByText('住宿', { exact: true }).waitFor()
    await page.getByRole('searchbox', { name: '搜尋檔名和標籤' }).fill('券')
    await row('特急券.txt').getByText('收據/交通').waitFor()
    assert((await grid.getByRole('row').count()) === 3, 'two tickets and the header')
    await page.getByRole('button', { name: '清除搜尋' }).click()
    await page.getByRole('button', { name: '篩選' }).click()
    await page.getByRole('menuitemcheckbox', { name: '住宿' }).click()
    await page.keyboard.press('Escape')
    await row('住宿確認.pdf').waitFor()
    assert((await grid.getByRole('row').count()) === 2, 'one file has the tag')
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByRole('menuitem', { name: '清除篩選' }).click()
    await grid.getByRole('button', { name: '大小' }).click()
    const first = grid.locator('.files-row[data-index]').filter({ hasNotText: '個檔案' }).first()
    await first.getByText('相機備份.bin').or(first.getByText('旅行影片.bin')).waitFor()
    await grid.getByRole('button', { name: '名稱' }).click()

    await row('行程.txt').click()
    await row('換算.py').click({ modifiers: ['ControlOrMeta'] })
    await page.getByText('已選 2 個').first().waitFor()
    await shot(page, 'selected')
    const bar = page.getByRole('region', { name: '已選 2 個' })
    await bar.getByRole('button', { name: '搬移' }).click()
    await page.keyboard.type('筆記/程式')
    await page.getByRole('option', { name: /新增「筆記\/程式」並搬過去/ }).click()
    await row('筆記').locator('.files-cell-size').getByText('2 個檔案').waitFor()
    await row('筆記').dblclick()
    await row('程式').dblclick()
    await row('換算.py').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Delete')
    await page.locator('.aina-toast').getByText('已刪除 2 個檔案').waitFor()
    await page.getByRole('heading', { name: '這個資料夾是空的' }).waitFor()
    await page.getByRole('button', { name: '復原' }).click()
    await row('換算.py').waitFor()
    await dismissToasts(page)
    await row('換算.py').click()
    await page.keyboard.press('Delete')
    await dismissToasts(page)
    await page.goto(`${BASE}/p/${projectId}/files?trash`)
    const deleted = page.getByRole('grid', { name: '已刪除的檔案' })
    await deleted.getByRole('row').filter({ hasText: '換算.py' }).click()
    await shot(page, 'trash')
    await details.getByRole('button', { name: '復原' }).click()
    await page.getByRole('heading', { name: '沒有已刪除的檔案' }).waitFor()
    assert((await fileNamed('換算.py')).folder === '筆記/程式', 'it came back where it was')
    await dismissToasts(page)
  })

  await step(page, '只用鍵盤：移動、選取、改名、開預覽、撤銷', async () => {
    await page.goto(`${BASE}/p/${projectId}/files/${encodeURIComponent('收據')}`)
    await row('湯豆腐.txt').waitFor()
    await page.getByRole('searchbox').focus()
    for (let i = 0; i < 12 && !(await grid.evaluate((el) => el === document.activeElement)); i++)
      await page.keyboard.press('Tab')
    assert(await grid.evaluate((el) => el === document.activeElement), 'Tab reaches the list')
    await page.keyboard.press('ArrowDown')
    const named = await grid.evaluate(
      (el) => document.getElementById(el.getAttribute('aria-activedescendant') ?? '')?.textContent,
    )
    assert(named?.includes('湯豆腐'), `the active row is named: ${named}`)
    await page.keyboard.press('F2')
    const field = page.getByRole('textbox', { name: '名稱' })
    await field.waitFor()
    const picked = await field.evaluate((el: HTMLInputElement) =>
      el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0),
    )
    assert(picked === '湯豆腐', `F2 selects the name without its extension: ${picked}`)
    await page.keyboard.type('午餐')
    await page.keyboard.press('Enter')
    await row('午餐.txt').waitFor()
    await page.keyboard.press('Enter')
    await preview.locator('pre').getByText('2,400').waitFor()
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    assert(await grid.evaluate((el) => el === document.activeElement), 'focus comes back to the list')
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: '修改紀錄' }).press('Enter')
    const history = page.getByRole('dialog', { name: /修改紀錄.*午餐\.txt/ })
    await history.getByText('把「湯豆腐.txt」改名為「午餐.txt」').waitFor()
    await history
      .getByRole('button', { name: /^撤銷：/ })
      .first()
      .press('Enter')
    await page.keyboard.press('Escape')
    await history.waitFor({ state: 'hidden' })
    await row('湯豆腐.txt').waitFor()
    await dismissToasts(page)
  })

  await step(page, '指令面板找得到檔名，選了就在它的資料夾打開', async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('特急券')
    await page.getByRole('option', { name: /特急券\.txt/ }).click()
    await preview.locator('pre').getByText('3,600').waitFor()
    assert(decodeURIComponent(page.url()).includes('/files/收據/交通?file='), page.url())
    await closePreview()
  })

  // Two people in one library, on a project of their own.
  let shared = ''
  let lib = ''
  let bob: Viewer | null = null
  const others = () => {
    assert(bob, 'Bob is not here')
    return bob
  }
  const listed = async (deleted = false) =>
    (await call<{ files: FileInfo[] }>(page, 'files.list', { projectId: shared, limit: 20000, deleted })).files
  const saved = async () => (await listed()).map((f) => (f.folder ? `${f.folder}/${f.name}` : f.name)).sort()
  /** One write by Bob, from a page that has just read the list. */
  const byBob = async (name: string, input: Record<string, unknown>) => {
    const { basis } = await call<{ basis: number }>(others().page, 'files.list', { projectId: shared, limit: 1 })
    await call(others().page, name, { projectId: shared, basis, ...input })
  }
  const idOf = async (name: string) => {
    const f = (await listed()).find((x) => x.name === name)
    assert(f, `「${name}」 is not in the list`)
    return f.id
  }
  /** Until this page has read the list again: a tag Bob puts on another file is on screen. */
  const seenBob = async (tag: string) => {
    await byBob('files.tag', { fileIds: [await idOf('旁邊的.txt')], add: [tag] })
    await row('旁邊的.txt').getByText(tag, { exact: true }).waitFor()
  }
  const toast = (words: string | RegExp) => page.locator('.aina-toast').filter({ hasText: words })
  const fromMenu = async (name: string, action: string) => {
    await row(name).hover()
    await row(name)
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: action }).click()
  }
  const nameBox = page.getByRole('textbox', { name: '名稱' })
  const onGrid = () => grid.evaluate((el) => el === document.activeElement)
  const put = async (names: string[]) => {
    await dropPaths(
      ann,
      names.map((n) => write(`共用/${n}`, n)),
      '.files',
    )
    await settled(names.length)
  }

  await step(page, '改名框和搬移視窗開著時別人先改了：不會蓋掉，打的名字還在', async () => {
    await call(page, 'account.set_password', { newPassword: 'correct horse battery 9' })
    shared = (await call<{ id: string }>(page, 'projects.create', { name: '合約' })).id
    lib = `${BASE}/p/${shared}/files`
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    bob = await open(browser)
    await bob.page.goto(`${BASE}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill('Bob')
    await bob.page.locator('input[name="password"]').fill('correct horse battery 8')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await bob.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId: shared, username: 'bob', role: 'develop' })

    await page.goto(lib)
    await page.getByRole('heading', { name: '還沒有檔案' }).waitFor()
    await put(['草約.txt', '旁邊的.txt', '附件.txt'])

    const id = await idOf('草約.txt')
    await row('草約.txt').click()
    await page.keyboard.press('F2')
    await nameBox.waitFor()
    await byBob('files.rename', { fileId: id, name: 'Bob 的版本.txt' })
    await seenBob('看過一')
    await page.locator('.files-scroll').click({ position: { x: 300, y: 500 } })
    await row('Bob 的版本.txt').waitFor()
    assert((await saved()).includes('Bob 的版本.txt'), 'a box closed without typing changes nothing')

    await row('Bob 的版本.txt').click()
    await page.keyboard.press('F2')
    await page.keyboard.type('小安的版本')
    await byBob('files.rename', { fileId: id, name: '定稿.txt' })
    await seenBob('看過二')
    await page.keyboard.press('Enter')
    await toast('別人剛改過').getByText('你輸入的是「小安的版本.txt」').waitFor()
    assert(await toast('別人剛改過').getByText('Bob剛改過這裡').count(), 'the message says who')
    await row('定稿.txt').waitFor()
    await shot(page, 'conflict')
    assert((await saved()).includes('定稿.txt'), 'what Bob wrote is still there')
    await page.getByRole('button', { name: '再改一次' }).click()
    assert((await nameBox.inputValue()) === '小安的版本.txt', 'the typed name is back in the box')
    await page.keyboard.press('Enter')
    await row('小安的版本.txt').waitFor()
    assert((await saved()).includes('小安的版本.txt'), 'and is saved the second time')

    await fromMenu('附件.txt', '搬移…')
    await page.getByRole('dialog').waitFor()
    await page.mouse.move(0, 0)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    const back = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
    assert(back === '「附件.txt」的動作', `closing the move dialog goes back to the file's menu button: ${back}`)

    await fromMenu('附件.txt', '搬移…')
    await page.keyboard.type('小安放的')
    await byBob('files.move', { fileIds: [await idOf('附件.txt')], folder: 'Bob 放的' })
    await page.waitForTimeout(5500)
    await page.getByRole('option', { name: /新增「小安放的」/ }).click()
    await toast('別人剛改過').waitFor()
    assert((await saved()).includes('Bob 放的/附件.txt'), 'the move of Bob stands')
    await dismissToasts(page)
  })

  await step(page, '斷線時改名、刪除、加標籤失敗，畫面立刻換回原來的樣子', async () => {
    await page.goto(lib)
    await row('小安的版本.txt').click()
    await throttle(-1, true)
    await page.keyboard.press('F2')
    await page.keyboard.type('沒有存到的名字')
    await page.keyboard.press('Enter')
    await toast('已經還原').waitFor()
    assert(await row('小安的版本.txt').count(), 'the old name is back as soon as the message says so')
    assert(!(await row('沒有存到的名字').count()), 'the new name is gone')
    await dismissToasts(page)
    await row('小安的版本.txt').click()
    await page.keyboard.press('Delete')
    await toast('已經還原').waitFor()
    assert(await row('小安的版本.txt').count(), 'the deleted file is back')
    await throttle(-1)
    await toast('已經還原').getByRole('button', { name: '再試一次' }).click()
    await toast('已刪除').getByRole('button', { name: '復原' }).click()
    await toast('已復原').waitFor()
    assert((await saved()).includes('小安的版本.txt'), 'trying again and undoing both reach the server')
    await dismissToasts(page)
  })

  await step(page, '垃圾桶的復原一次就成功，連點兩下關閉預覽不會離開檔案', async () => {
    await page.goto(lib)
    await row('旁邊的.txt').waitFor()
    await byBob('files.delete', { fileIds: [await idOf('旁邊的.txt')] })
    await page.getByRole('button', { name: '更多動作' }).click()
    await page.getByRole('menuitem', { name: /已刪除的檔案/ }).click()
    const deleted = page.getByRole('grid', { name: '已刪除的檔案' })
    await deleted.getByRole('row').filter({ hasText: '旁邊的.txt' }).click()
    await deleted.getByRole('button', { name: '「旁邊的.txt」的動作' }).click()
    await page.getByRole('menuitem', { name: '復原' }).click()
    await toast(/已復原|別人剛改過/).waitFor()
    assert(await toast('已復原').count(), 'no conflict that nobody caused')
    assert((await saved()).includes('旁邊的.txt'), 'it is back')
    await dismissToasts(page)

    await page.goto(`${BASE}/p/${shared}`)
    await page.getByRole('link', { name: '打開「合約」的檔案' }).click()
    await openFile('旁邊的.txt')
    await preview.getByRole('button', { name: '關閉預覽' }).evaluate((b: HTMLElement) => {
      b.click()
      b.click()
    })
    await preview.waitFor({ state: 'hidden' })
    await page.waitForTimeout(500)
    assert(page.url() === lib, `still in the library: ${page.url()}`)
  })

  await step(page, '標籤打了字直接按「完成」也會加上', async () => {
    await fromMenu('小安的版本.txt', '標籤…')
    await page.getByRole('dialog').getByRole('combobox', { name: '加標籤' }).fill('已簽')
    await page.getByRole('dialog').getByRole('button', { name: '完成' }).click()
    await row('小安的版本.txt').getByText('已簽', { exact: true }).waitFor()
  })

  await step(page, '勾選、選單、Shift+F10、Backspace：鍵盤一直是清單的，看不到的列不算選取', async () => {
    await page.goto(lib)
    await row('旁邊的.txt').hover()
    await row('旁邊的.txt').getByRole('checkbox', { name: '選取「旁邊的.txt」' }).click()
    assert(await onGrid(), 'ticking a row leaves the keys with the list')
    const all = grid.getByRole('checkbox', { name: '選取全部' })
    assert(await all.evaluate((el: HTMLInputElement) => el.indeterminate), 'the box for all does not say some')
    await page.keyboard.press('Delete')
    await toast('已刪除').getByRole('button', { name: '復原' }).click()
    await toast('已復原').waitFor()
    await dismissToasts(page)

    await row('旁邊的.txt').click()
    await row('旁邊的.txt').getByRole('button', { name: '「旁邊的.txt」的動作', includeHidden: true }).click()
    await page.getByRole('menuitem', { name: '改名' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menuitem', { name: '改名' }).waitFor({ state: 'hidden' })
    assert(await onGrid(), 'closing the menu gives the keys back to the list')
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: '改名' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menuitem', { name: '改名' }).waitFor({ state: 'hidden' })
    assert(await onGrid(), 'and so does the one the keyboard opened')

    await page.getByRole('searchbox').fill('小安')
    await row('小安的版本.txt').waitFor()
    assert(!(await page.getByRole('region', { name: /^已選/ }).count()), 'a row the search hides is not selected')
    assert(!(await grid.getByRole('checkbox', { name: '選取全部' }).isChecked()), 'nor does it tick the box for all')
    await page.getByRole('button', { name: '清除搜尋' }).click()

    await row('Bob 放的').dblclick()
    await row('附件.txt').click()
    await page.keyboard.press('Backspace')
    await toast('已刪除').getByRole('button', { name: '復原' }).click()
    await row('附件.txt').waitFor()
    assert(page.url().endsWith(encodeURIComponent('Bob 放的')), 'Backspace on a selection stays here')
    await dismissToasts(page)
    await grid.focus()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Backspace')
    await row('旁邊的.txt').waitFor()
    assert(page.url() === lib, 'without one it goes up')
  })

  await step(page, '名稱不能用時不送出，改成已有的資料夾先問，捲動時改名框還在', async () => {
    await page.goto(lib)
    await page.getByRole('button', { name: '更多動作' }).click()
    await page.getByRole('menuitem', { name: '新增資料夾' }).click()
    await nameBox.waitFor()
    await page.keyboard.type('帳單\\2026')
    await page.keyboard.press('Enter')
    await toast('這個動作做不到').waitFor()
    assert((await nameBox.inputValue()) === '帳單\\2026', 'the box stays open with what was typed')
    await shot(page, 'name-refused')
    await nameBox.fill('帳單')
    await page.keyboard.press('Enter')
    await dismissToasts(page)
    await row('帳單').dblclick()
    await page.getByRole('heading', { name: '這個資料夾是空的' }).waitFor()
    await put(['一月.txt'])

    await page.goto(lib)
    await row('帳單').click()
    await page.keyboard.press('F2')
    await page.keyboard.type('Bob 放的')
    await page.keyboard.press('Enter')
    const ask = page.getByRole('alertdialog')
    await ask.getByText('已經有「Bob 放的」了，要合併嗎？').waitFor()
    await shot(page, 'merge')
    await ask.getByRole('button', { name: '取消' }).click()
    await nameBox.waitFor()
    assert((await nameBox.inputValue()) === 'Bob 放的', 'saying no gives the name back to change')
    assert((await saved()).includes('帳單/一月.txt'), 'nothing moved')
    await page.keyboard.press('Enter')
    await ask.getByRole('button', { name: '合併' }).click()
    await row('帳單').waitFor({ state: 'hidden' })
    await row('Bob 放的').locator('.files-cell-size').getByText('2 個檔案').waitFor()

    for (const at of ['甲/1.txt', '乙/1.txt', '收/甲/2.txt', '收/乙/2.txt']) write(at, at)
    await dropPaths(
      ann,
      ['甲', '乙', '收'].map((d) => join(local, d)),
      '.files',
    )
    await settled(4)
    const moveBoth = async () => {
      await row('甲').click()
      await row('乙').click({ modifiers: ['ControlOrMeta'] })
      await page.getByRole('region', { name: '已選 2 個' }).getByRole('button', { name: '搬移' }).click()
      await page.getByRole('option', { name: '收', exact: true }).click()
      await ask.getByText('已經有「收/乙」了，要合併嗎？').waitFor()
      await ask.getByRole('button', { name: '合併' }).click()
      await ask.getByText('已經有「收/甲」了，要合併嗎？').waitFor()
    }
    await moveBoth()
    await ask.getByRole('button', { name: '取消' }).click()
    await ask.waitFor({ state: 'hidden' })
    assert((await saved()).includes('甲/1.txt'), 'one no keeps every folder where it was')
    await moveBoth()
    await ask.getByRole('button', { name: '合併' }).click()
    await row('甲').waitFor({ state: 'hidden' })
    await row('乙').waitFor({ state: 'hidden' })
    await row('收').locator('.files-cell-size').getByText('4 個檔案').waitFor()

    await put(Array.from({ length: 90 }, (_, i) => `z${String(i).padStart(2, '0')}.txt`))
    await fromMenu('小安的版本.txt', '改名')
    await page.keyboard.type('打到一半')
    await page.mouse.move(600, 500)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 900)
    await row('z89.txt').waitFor()
    await page.keyboard.type('接著打')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    assert((await saved()).includes('打到一半接著打.txt'), 'typing goes on out of sight and is saved')
  })

  await step(page, '上傳途中改資料夾名稱，檔案都在新的資料夾', async () => {
    await page.goto(lib)
    await throttle(300_000)
    const names = Array.from({ length: 14 }, (_, i) => write(`照片/p${i}.bin`, randomBytes(60_000)))
    await dropPaths(ann, [join(local, '照片')], '.files')
    await row('照片').click()
    await page.keyboard.press('F2')
    await page.keyboard.type('旅行照')
    await page.keyboard.press('Enter')
    await settled(names.length)
    await throttle(-1)
    await row('旅行照').locator('.files-cell-size').getByText('14 個檔案').waitFor()
    const folders = new Set((await listed()).filter((f) => f.name.endsWith('.bin')).map((f) => f.folder))
    assert([...folders].join() === '旅行照', `one folder: ${[...folders].join('、')}`)
    assert(!(await page.locator('.aina-toast').count()), 'and no message about a conflict')
  })

  await step(page, '「在資料夾裡顯示」和指令面板會清掉擋住的篩選並選取檔案', async () => {
    await page.goto(lib)
    await row('旅行照').waitFor()
    await dropPaths(ann, [write('剛傳的.txt', '1')], '.files')
    await trayRow('剛傳的.txt').getByText('完成').waitFor()
    await page.getByRole('searchbox').fill('z01')
    await row('剛傳的.txt').waitFor({ state: 'hidden' })
    await trayRow('剛傳的.txt')
      .getByRole('button', { name: /資料夾/ })
      .click()
    await row('剛傳的.txt').waitFor()
    assert((await row('剛傳的.txt').getAttribute('aria-selected')) === 'true', 'the file is picked out')
    await tray.getByRole('button', { name: '關閉上傳清單' }).click()
    await page.getByRole('searchbox').fill('z01')
    await row('剛傳的.txt').waitFor({ state: 'hidden' })
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('一月')
    await page.getByRole('option', { name: /一月\.txt/ }).click()
    await preview.waitFor()
    await closePreview()
    await row('一月.txt').waitFor()
    await row('附件.txt').waitFor()
  })

  await step(page, '檔案卡片收得下拖進來的檔案，放在別處也不會離開 Aina', async () => {
    await page.goto(`${BASE}/p/${shared}`)
    const tabs = ann.context.pages().length
    await dropPaths(ann, [write('放在卡片.txt', '1')], '.home-row[href$="/files"]', async () => {
      await page.locator('.home-row[data-drop]').waitFor()
      await shot(page, 'card-drop')
    })
    await settled(1)
    assert((await saved()).includes('放在卡片.txt'), 'it is in the library')
    for (const place of ['nav[aria-label="側邊欄"]', 'h1']) {
      await dropPaths(ann, [write('放錯地方.txt', '1')], place)
      await page.waitForTimeout(600)
    }
    assert(page.url() === `${BASE}/p/${shared}`, `the page is still there: ${page.url()}`)
    assert(ann.context.pages().length === tabs, 'and the browser opened nothing')
    assert(!(await saved()).includes('放錯地方.txt'), 'nor was it uploaded')
  })

  await step(page, '上傳到一半換別人登入就停下，本人回來才接著傳', async () => {
    const { page: hers, context, cdp } = others()
    await hers.goto(lib)
    await hers.getByRole('grid', { name: '檔案清單' }).waitFor()
    const slow = (uploadThroughput: number) =>
      cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput,
      })
    await slow(1_000_000)
    const body = randomBytes(12_000_000)
    await dropPaths(others(), [write('Bob 的錄影.bin', body)], '.files')
    const herTray = hers.getByRole('region', { name: '上傳', exact: true })
    await herTray.getByText(/^[1-9]\d?%$/).waitFor()
    const logIn = async (p: Page, username: string, password: string) => {
      await p.locator('input[name="username"]').fill(username)
      await p.locator('input[name="password"]').fill(password)
      await p.getByRole('button', { name: '登入', exact: true }).click()
    }
    const tab = await context.newPage()
    await tab.goto(BASE)
    await tab.getByRole('button', { name: /^帳號選單/ }).click()
    await tab.getByRole('menuitem', { name: '登出' }).click()
    await logIn(tab, 'ann', 'correct horse battery 9')
    await tab.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await hers.locator('input[name="username"]').waitFor({ timeout: 30000 })
    await slow(-1)
    await hers.waitForTimeout(1500)
    assert(!(await saved()).includes('Bob 的錄影.bin'), 'nothing arrives in the name of 小安')
    await logIn(hers, 'bob', 'correct horse battery 8')
    await herTray.getByText('1 個失敗').first().waitFor()
    assert(!(await herTray.getByText('完成', { exact: true }).count()), 'and it is not called done')
    await shot(hers, 'signed-out-upload')
    await herTray.getByRole('button', { name: '失敗的 1 個再試一次' }).click()
    await herTray.locator('.uploads-summary').getByText('1 個檔案上傳完成').waitFor({ timeout: 30000 })
    const f = (await listed()).find((x) => x.name === 'Bob 的錄影.bin')
    assert(f?.size === body.length, 'the whole file is there once Bob is back')
    const { changes } = await call<{ changes: { actor: { name: string } }[] }>(page, 'history.read_changes', {
      projectId: shared,
      row: { table: '_aina_files', key: [f.id] },
    })
    assert(changes.length > 0 && changes.every((c) => c.actor.name === 'Bob'), JSON.stringify(changes))
    await context.close()
  })

  await step(page, '3000 個檔案的專案，捲動和篩選都順', async () => {
    const many = await call<{ id: string }>(page, 'projects.create', { name: '相簿備份' })
    const cookie = (await ann.context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
    const headers = { cookie, origin: BASE, 'content-type': 'application/json' }
    const seed = async (i: number) => {
      const started = await fetch(`${BASE}/api/actions/files.start_upload`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: many.id,
          folder: '',
          name: `IMG_${String(i).padStart(4, '0')}.txt`,
          size: 4,
        }),
      })
      const { uploadId } = must((await started.json()) as Outcome<{ uploadId: string }>)
      const url = `${BASE}/api/files/uploads/${many.id}/${uploadId}?offset=0`
      const res = await fetch(url, {
        method: 'PUT',
        headers: { cookie, origin: BASE },
        body: String(i).padStart(4, '0'),
      })
      assert(res.ok, `seeding answered ${res.status}`)
      await res.arrayBuffer()
    }
    let next = 0
    await Promise.all(
      Array.from({ length: 12 }, async () => {
        while (next < 3000) await seed(next++)
      }),
    )
    const t0 = Date.now()
    await page.goto(`${BASE}/p/${many.id}/files`)
    await row('IMG_0000.txt').waitFor()
    const loaded = Date.now() - t0
    const drawnRows = await grid.getByRole('row').count()
    assert(drawnRows < 80, `${drawnRows} rows in the page`)
    assert((await grid.getAttribute('aria-rowcount')) === '3001', 'the grid says how many there are')
    const frames = await page.evaluate(async () => {
      const el = document.querySelector('.files-scroll')
      if (!el) throw new Error('no list')
      const gaps: number[] = []
      let last = performance.now()
      for (let i = 0; i < 90; i++) {
        el.scrollTop += 900
        await new Promise((r) => requestAnimationFrame(r))
        const now = performance.now()
        gaps.push(now - last)
        last = now
      }
      return { worst: Math.max(...gaps), median: gaps.sort((a, b) => a - b)[45] ?? 0 }
    })
    // A press on a row halfway down picks that row: taking the focus must not move the list first.
    const middle = await page.evaluate(() => {
      const box = document.querySelector('.files-scroll')?.getBoundingClientRect()
      const at = box ? document.elementFromPoint(box.left + 200, box.top + 300) : null
      return at?.closest('.files-row')?.querySelector('.file-name')?.textContent ?? ''
    })
    assert(middle && middle !== 'IMG_0000.txt', `a row in the middle: ${middle}`)
    await row(middle).click()
    await details.getByText(middle, { exact: true }).first().waitFor()
    await grid.focus()
    await page.keyboard.press('End')
    await row('IMG_2999.txt').waitFor()
    const t1 = Date.now()
    await page.getByRole('searchbox').fill('0420')
    await row('IMG_0420.txt').waitFor()
    measured.push(
      `3000 files: open to first rows ${loaded} ms; ${drawnRows} rows drawn; 90 scrolls of 900 px, frame median ${frames.median.toFixed(1)} ms, worst ${frames.worst.toFixed(1)} ms; filter ${Date.now() - t1} ms`,
    )
    assert(frames.median < 34, `scrolling is slow: ${frames.median} ms a frame`)
  })

  await step(page, '手機深色：清單、預覽、詳細資訊、選檔上傳，不超出畫面', async () => {
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    const m = phone.page
    const list = m.getByRole('grid', { name: '檔案清單' })
    await m.goto(`${BASE}/p/${projectId}/files`)
    await list.getByRole('row').filter({ hasText: '鳥居.png' }).waitFor()
    await checkNoOverflow(m, '.main')
    await shot(m, 'mobile-dark')
    const top = await list.boundingBox()
    await list
      .getByRole('checkbox', { name: '選取「行程.txt」' })
      .or(list.getByRole('checkbox', { name: '選取「車票.txt」' }))
      .first()
      .tap()
    await list.getByRole('checkbox', { name: '選取「空白.txt」' }).tap()
    await m.getByRole('region', { name: '已選 2 個' }).waitFor()
    assert((await list.boundingBox())?.y === top?.y, 'ticking a row does not move the rows')
    await checkNoOverflow(m, '.main')
    await shot(m, 'mobile-selected')
    const lone = list.getByRole('checkbox', { name: '選取「空白.txt」' })
    const at = await lone.boundingBox()
    assert(at, 'no box')
    // A finger 15px off the middle of the 18px box still ticks it.
    await m.touchscreen.tap(at.x + at.width / 2 + 15, at.y + at.height / 2)
    await m.getByRole('region', { name: '已選 1 個' }).waitFor()
    await m.getByRole('button', { name: '取消選取' }).tap()
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await list.getByRole('row').filter({ hasText: '鳥居.png' }).tap()
    const image = m.locator('.preview-image')
    await image.waitFor()
    await checkNoOverflow(m, '.preview')
    await shot(m, 'mobile-preview')
    await m.goBack()
    await image.waitFor({ state: 'hidden' })
    await list.getByRole('button', { name: '「住宿確認.pdf」的動作' }).tap()
    await m.getByRole('menuitem', { name: '詳細資訊' }).tap()
    const drawer = m.getByRole('dialog', { name: '詳細資訊' })
    await drawer.getByText('application/pdf').waitFor()
    await shot(m, 'mobile-details')
    await checkNoOverflow(m, '.panel')
    await drawer.getByRole('button', { name: '關閉詳細資訊' }).tap()
    await drawer.waitFor({ state: 'hidden' })
    const chooser = m.waitForEvent('filechooser')
    await m.getByRole('button', { name: '取消選取' }).tap()
    await m.getByRole('button', { name: '上傳檔案' }).tap()
    await (await chooser).setFiles([write('手機拍的.png', png)])
    const phoneTray = m.getByRole('region', { name: '上傳', exact: true })
    await phoneTray.locator('.uploads-summary').getByText('1 個檔案上傳完成').waitFor()
    await checkNoOverflow(m, '.uploads')
    await shot(m, 'mobile-uploaded')
    await phone.context.close()
  })

  await step(page, '桌面的 icon 都不透明，沒有行內 style 標籤', async () => {
    await page.goto(`${BASE}/p/${projectId}/files`)
    await row('鳥居.png').click()
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    assert((await page.locator('style').count()) === 0, 'no style elements')
  })

  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(
  `\nfiles: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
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
