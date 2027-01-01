/**
 * "匯出…" from a node's menu in headless Chromium against a real server: every format of a database and a
 * document is downloaded for real and opened, then once more on a phone in the dark theme. A second server
 * without the browser service shows what is said where PDF would be.
 *
 * Screenshots go to web/out/export/, the chosen ones to docs/decisions/assets/export-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-export.ts    when the default port is taken
 */
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { type Browser, chromium, type Page } from 'playwright'
import { removeSamples, signUp, startWorkspace } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'export')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
const PORT = Number(process.env.VERIFY_PORT ?? 3961)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const PUBLISH = { dialog: 'export-dialog', 'mobile-dark': 'export-mobile-dark' }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-export-'))
const server = spawn('bun', ['server/src/main.ts'], {
  cwd: REPO,
  env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
for (const stream of [server.stdout, server.stderr]) stream?.on('data', (c: Buffer) => (log += c.toString()))

const consoleErrors: string[] = []
const steps: { step: string; ok: boolean; detail?: string }[] = []

async function open(browser: Browser, mobile: boolean, state?: object) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    colorScheme: mobile ? 'dark' : 'light',
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'zh-TW',
    ...(state ? { storageState: state as never } : {}),
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return page
}

async function call<T>(page: Page, name: string, input: unknown): Promise<T> {
  const out = await page.evaluate(
    async ([n, i]) => {
      const res = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return (await res.json()) as { ok: boolean; value: unknown; error?: { message: string } }
    },
    [name, input] as const,
  )
  assert(out.ok, `${name}: ${out.error?.message}`)
  return out.value as T
}

async function shot(page: Page, name: string) {
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
}

/** An icon drawn with alpha darkens where its strokes cross. */
const translucentIcons = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('svg')]
      .filter((svg) => svg.checkVisibility() && svg.getBoundingClientRect().width)
      .filter((svg) => {
        if (/rgba\(.*,\s*0?\.\d+\)|\/\s*0?\.\d+\)/.test(getComputedStyle(svg).color)) return true
        for (let el: Element | null = svg; el; el = el.parentElement)
          if (Number(getComputedStyle(el).opacity) < 1) return true
        return false
      })
      .map((svg) => svg.parentElement?.className ?? ''),
  )

async function step(page: Page, name: string, fn: () => Promise<void>) {
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    await shot(page, `failure-${steps.length}`).catch(() => {})
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
    await page.keyboard.press('Escape').catch(() => {})
  }
}

const dialogOf = (page: Page, title: string) => page.getByRole('dialog', { name: `匯出「${title}」` })

/** The characters a PDF says its letters are, which is what can be selected and searched. */
function charactersOf(pdf: Buffer): Set<string> {
  const found = new Set<string>()
  const source = pdf.toString('latin1')
  const decode = (hex: string) => String.fromCodePoint(...(hex.match(/.{4}/g) ?? []).map((x) => Number.parseInt(x, 16)))
  for (const [, body = ''] of source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let text: string
    try {
      text = inflateSync(Buffer.from(body, 'latin1')).toString('latin1')
    } catch {
      continue
    }
    for (const [, block = ''] of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
      for (const [, to = ''] of block.matchAll(/<[0-9A-Fa-f]+>\s*<([0-9A-Fa-f]+)>/g)) found.add(decode(to))
    for (const [, block = ''] of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
      for (const [, from = '', until = '', to = ''] of block.matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g))
        for (let i = 0; i <= Number.parseInt(until, 16) - Number.parseInt(from, 16); i++)
          found.add(String.fromCodePoint(Number.parseInt(to, 16) + i))
  }
  return found
}

async function openFromTree(page: Page, title: string) {
  await page.getByRole('treeitem', { name: title }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '匯出…' }).click()
  await dialogOf(page, title).waitFor()
}

/** Presses 下載 and reads what arrives. */
async function download(page: Page, title: string) {
  const arriving = page.waitForEvent('download')
  await dialogOf(page, title).getByRole('button', { name: '下載', exact: true }).click()
  const file = await arriving
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }
}

/** Closes the list of what was left behind, when there is one. */
async function close(page: Page, title: string) {
  const dialog = dialogOf(page, title)
  // Not the one in the corner: that is there from the start, and goes with a dialog that closes by itself.
  const button = dialog.locator('.aina-dialog-body').getByRole('button', { name: '關閉', exact: true })
  if (await button.isVisible()) await button.click()
  await dialog.waitFor({ state: 'hidden' })
}

const workbook = async (bytes: Buffer) => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  return book
}

let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
let browser: Browser | null = null
/** The project on the server without a browser service, and who is logged in there. */
let there = ''
let state: object | undefined
try {
  const setupLink = () => log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)?.[0]
  for (let i = 0; i < 150 && !setupLink(); i++) await new Promise((r) => setTimeout(r, 100))
  const setup = setupLink()
  assert(setup, `no setup link in the startup log:\n${log}`)
  browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const page = await open(browser, false)
  await page.goto(setup)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()

  const projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const write = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  const node = async (kind: string, title: string) =>
    (await write<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const database = await node('database', '訂房')
  await write('database.change_schema', { nodeId: database, ops: [{ op: 'add', name: '金額', type: 'number' }] })
  await write('database.write_rows', {
    nodeId: database,
    rows: [{ cells: { 名稱: '京都車站旅館', 類別: '住宿', 金額: 8800 } }],
    addOptions: true,
  })
  const doc = await node('doc', '行程')
  await write('doc.insert_blocks', { nodeId: doc, afterBlockId: null, markdown: '# 第一天\n\n去**伏見稻荷**。' })
  await page.goto(`${BASE}/p/${projectId}`)
  await page.getByRole('treeitem', { name: '訂房' }).waitFor()

  await step(page, '資料庫下載 xlsx，並列出沒帶過去的東西', async () => {
    await openFromTree(page, '訂房')
    await shot(page, 'dialog')
    const icons = await translucentIcons(page)
    assert(icons.length === 0, `translucent icons in ${icons.join(', ')}`)
    const xlsx = await download(page, '訂房')
    assert(xlsx.name === '訂房.xlsx', xlsx.name)
    const rows = (await workbook(xlsx.bytes)).worksheets[0]?.getSheetValues()
    assert(JSON.stringify(rows).includes('8800'), JSON.stringify(rows))
    await dialogOf(page, '訂房').getByText('下面這些沒有帶過去').waitFor()
    await shot(page, 'left-behind')
    await close(page, '訂房')
  })

  await step(page, '資料庫下載照目前版面的 csv，帶 BOM', async () => {
    await openFromTree(page, '訂房')
    await dialogOf(page, '訂房').getByRole('radio', { name: /CSV/ }).check()
    await dialogOf(page, '訂房')
      .getByRole('radio', { name: /目前的版面/ })
      .check()
    const csv = await download(page, '訂房')
    assert(csv.bytes.subarray(0, 3).toString('hex') === 'efbbbf', 'no byte order mark')
    assert(csv.bytes.toString('utf8').includes('京都車站旅館,,住宿,8800'), csv.bytes.toString('utf8'))
    await close(page, '訂房')
  })

  await step(page, '文件下載 docx 和 md', async () => {
    await openFromTree(page, '行程')
    const docx = await download(page, '行程')
    assert(docx.name === '行程.docx', docx.name)
    const xml = await (await JSZip.loadAsync(docx.bytes)).file('word/document.xml')?.async('string')
    assert(xml?.includes('伏見稻荷'), 'the text is not in the Word file')
    await close(page, '行程')
    await openFromTree(page, '行程')
    await dialogOf(page, '行程')
      .getByRole('radio', { name: /Markdown/ })
      .check()
    const md = await download(page, '行程')
    assert(md.name === '行程.md' && md.bytes.toString('utf8').includes('去**伏見稻荷**'), md.name)
    await close(page, '行程')
  })

  await step(page, '文件下載 PDF，中文可以搜尋', async () => {
    await openFromTree(page, '行程')
    await dialogOf(page, '行程').getByRole('radio', { name: /PDF/ }).check()
    await shot(page, 'pdf')
    const pdf = await download(page, '行程')
    assert(pdf.name === '行程.pdf' && pdf.bytes.subarray(0, 5).toString() === '%PDF-', pdf.name)
    const found = charactersOf(pdf.bytes)
    const missing = [...'行程第一天去伏見稻荷'].filter((c) => !found.has(c))
    assert(missing.length === 0, `not in the text of the PDF: ${missing.join('')}`)
    await close(page, '行程')
  })

  const phone = await open(browser, true, await page.context().storageState())
  await step(phone, '手機深色：從節點頁的選單匯出', async () => {
    await phone.goto(`${BASE}/p/${projectId}/n/${database}`)
    await phone.getByRole('button', { name: '詳細資訊' }).tap()
    await phone.getByRole('button', { name: '「訂房」的動作' }).tap()
    await phone.getByRole('menuitem', { name: '匯出…' }).tap()
    await dialogOf(phone, '訂房').waitFor()
    await shot(phone, 'mobile-dark')
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    assert(!wide, 'the page is wider than the phone')
    const icons = await translucentIcons(phone)
    assert(icons.length === 0, `translucent icons in ${icons.join(', ')}`)
    const file = await download(phone, '訂房')
    assert(file.name === '訂房.xlsx', file.name)
    await close(phone, '訂房')
  })

  await step(phone, '手機深色：文件的匯出有 PDF', async () => {
    await phone.goto(`${BASE}/p/${projectId}/n/${doc}`)
    await phone.getByRole('button', { name: '詳細資訊' }).tap()
    await phone.getByRole('button', { name: '「行程」的動作' }).tap()
    await phone.getByRole('menuitem', { name: '匯出…' }).tap()
    await dialogOf(phone, '行程').getByRole('radio', { name: /PDF/ }).check()
    await shot(phone, 'mobile-dark-pdf')
    const file = await download(phone, '行程')
    assert(file.name === '行程.pdf', file.name)
    await close(phone, '行程')
  })

  const bare = await startWorkspace(PORT + 1, { env: { AINA_BROWSER: 'off' } })
  try {
    for (const mobile of [false, true]) {
      const without = await open(bare.browser, mobile, mobile ? state : undefined)
      await step(without, `沒有瀏覽器服務${mobile ? '（手機深色）' : ''}：不列 PDF，寫原因`, async () => {
        if (!mobile) {
          await signUp(without, bare.setup)
          const id = (await call<{ id: string }>(without, 'projects.create', { name: PROJECT })).id
          const { basis } = await call<{ basis: number }>(without, 'projects.get', { projectId: id })
          const node = { projectId: id, basis, parentId: null, kind: 'doc', title: '行程' }
          const made = await call<{ id: string }>(without, 'tree.create_node', node)
          there = `${bare.base}/p/${id}/n/${made.id}`
          state = await without.context().storageState()
        }
        await without.goto(there)
        if (mobile) {
          await without.getByRole('button', { name: '詳細資訊' }).tap()
          await without.getByRole('button', { name: '「行程」的動作' }).tap()
          await without.getByRole('menuitem', { name: '匯出…' }).tap()
        } else await openFromTree(without, '行程')
        const dialog = dialogOf(without, '行程')
        await dialog.getByText('這台 Aina 沒有開瀏覽器服務，所以不能存成 PDF').waitFor()
        assert((await dialog.getByRole('radio', { name: /PDF/ }).count()) === 0, 'PDF is offered')
        assert((await dialog.getByRole('radio', { name: /Word/ }).count()) === 1, 'Word is gone')
        await shot(without, mobile ? 'no-pdf-mobile-dark' : 'no-pdf')
      })
    }
  } finally {
    await bare.browser.close()
    await bare.stop()
  }
} finally {
  await browser?.close()
  server.kill()
  rmSync(dataDir, { recursive: true, force: true })
}

const passed = steps.filter((s) => s.ok).length
console.log(`\nexport: ${passed}/${steps.length} steps, ${consoleErrors.length} console errors`)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
if (passed !== steps.length || consoleErrors.length) failed = true
mkdirSync(ASSETS, { recursive: true })
for (const [from, to] of Object.entries(PUBLISH)) {
  const src = join(OUT, `${from}.png`)
  try {
    statSync(src)
    copyFileSync(src, join(ASSETS, `${to}.png`))
  } catch {
    console.log(`  ASSET missing ${from}.png`)
    failed = true
  }
}
process.exit(failed ? 1 : 0)
