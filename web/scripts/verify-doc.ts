/**
 * The doc editor in headless Chromium against a real server, with a real MCP client. 小安 writes a
 * heading, a paragraph, a nested list, a todo, a table and code; types Chinese through an input method
 * (CDP composition events); reloads and finds it all. An agent reads the doc as Markdown, inserts a
 * paragraph in the middle and rewrites another with a reason, while 小安 keeps typing in a third: the
 * browser shows the agent's blocks without touching the one being typed in. The change list says which
 * agent changed which block, and undo puts it back. Two browsers edit different blocks (both save) and
 * then the same block (the later one gets a conflict and picks a version). The command palette finds a
 * paragraph and jumps to it. A restore point, a mess, a rewind: the doc comes back. Typing offline is
 * kept and saved once the connection returns. Someone else edits while an input method is composing: both
 * edits are there after. 小明 is removed from the project while typing, and can still copy what was not
 * saved. A phone-width, dark editor. Also measured: loading a
 * 2000-block doc, the size of each save while typing, and search with content indexed.
 *
 * Screenshots go to web/out/doc/, the chosen ones to docs/decisions/assets/doc-*.png. Exits non-zero
 * on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check (runs after scripts/verify-sheet.ts)
 *   VERIFY_PORT=4000 bun scripts/verify-doc.ts    when the default port is taken
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright'
import { dismissToasts, removeSamples } from './harness'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'doc')
const MCP_LOG = join(OUT, 'mcp.log')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3930)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

/** Statuses the app gets on purpose: a conflict on save, a project one was removed from, a request while offline. */
const EXPECTED =
  /Failed to load resource: (the server responded with a status of (401|404|409)|net::ERR_INTERNET_DISCONNECTED)/
const ANN_PASSWORD = 'verify-only-password-1'
const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-3' }

const PUBLISH: Record<string, string> = {
  written: 'doc-editor',
  'slash-menu': 'doc-slash-menu',
  'agent-edit': 'doc-agent-edit',
  'history-agent': 'doc-history-agent',
  conflict: 'doc-conflict',
  palette: 'doc-search',
  offline: 'doc-offline',
  stranded: 'doc-stranded',
  'mobile-dark': 'doc-mobile-dark',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

function startServer(dataDir: string): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      const m = log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (m) {
        clearTimeout(timer)
        resolve(m[0])
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

const consoleErrors: string[] = []
let expectedHttp = 0
/** Every doc.put_blocks request body, to report what a save costs while typing. */
const saves: { at: number; bytes: number; puts: number; deletes: number }[] = []

type Viewer = { page: Page; context: BrowserContext; close: () => Promise<void> }
async function open(
  browser: Browser,
  opts: {
    scheme?: 'light' | 'dark'
    mobile?: boolean
    state?: Awaited<ReturnType<BrowserContext['storageState']>>
  } = {},
): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    colorScheme: opts.scheme ?? 'light',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...(opts.state ? { storageState: opts.state } : {}),
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(
        `CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber} sample=${JSON.stringify(e.sample)}`,
      )
    })
  })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  page.on('request', (r) => {
    if (!r.url().endsWith('/api/actions/doc.put_blocks')) return
    const body = r.postData() ?? ''
    const parsed = JSON.parse(body) as { puts: unknown[]; deletes: unknown[] }
    saves.push({
      at: Date.now(),
      bytes: Buffer.byteLength(body),
      puts: parsed.puts.length,
      deletes: parsed.deletes.length,
    })
  })
  return { page, context, close: () => context.close() }
}

async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  mkdirSync(OUT, { recursive: true })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: opts.fullPage ?? false })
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

type Outcome<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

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

function logMcp(label: string, value: unknown) {
  appendFileSync(MCP_LOG, `## ${label}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n\n`)
}

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'aina-verify', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'aina-verify/1.0' } },
  })
  await client.connect(transport)
  return client
}

type ToolText = { content: { type: string; text: string }[]; isError?: boolean }
async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const r = (await client.callTool({ name, arguments: args })) as ToolText
  const text = r.content.map((c) => c.text).join('')
  logMcp(`callTool ${name} ${JSON.stringify(args)}`, text)
  const out = JSON.parse(text) as Outcome<T>
  if (!out.ok) throw new Error(`${name}: ${out.error.code} ${out.error.message}`)
  return out.value
}

const steps: StepResult[] = []
let broken = false
async function step(name: string, fn: () => Promise<void>) {
  if (broken) {
    steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
    return
  }
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    broken = true
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

/** The editor's top-level blocks, as text, from the DOM. */
async function blockTexts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('.doc-editor .bn-block-group > .bn-block-outer')]
      .filter((el) => el.parentElement?.closest('.bn-block-outer') === null)
      .map((el) => (el.textContent ?? '').trim()),
  )
}

const saved = (page: Page) => page.locator('.save-status [data-state="saved"]').waitFor({ timeout: 10000 })

/** Waits for a save after the `n`th one to go out and the page to say it is saved. */
async function waitForSave(page: Page, n: number) {
  const until = Date.now() + 15000
  while (saves.length <= n) {
    if (Date.now() > until) throw new Error('no save went out')
    await page.waitForTimeout(100)
  }
  await saved(page)
}

/** Puts the cursor at the end of the block that contains `text`. */
async function caretAtEnd(page: Page, text: string) {
  const el = page.locator('.doc-editor .bn-inline-content').filter({ hasText: text }).first()
  await el.click()
  // End scrolls the page on macOS; Cmd+Right is end of line there.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
}

type DocRead = { basis: number; markdown: string; blocks: { id: string; start: number; end: number }[] }

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-doc-'))
const server = startServer(dataDir)
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const measured: string[] = []
try {
  const setup = await server.setupLink
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  let projectId = ''
  let docId = ''
  let docUrl = ''
  let mcp = null as Client | null
  let second = null as Viewer | null
  const read = () => call<DocRead>(ann.page, 'doc.read', { projectId, nodeId: docId })

  await step('小安建立帳號、專案和一份文件，打開它', async () => {
    await ann.page.goto(setup)
    await ann.page.locator('input[name="username"]').fill('ann')
    await ann.page.locator('input[name="displayName"]').fill('小安')
    await ann.page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(ann.page)
    await ann.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    const p = await call<{ id: string }>(ann.page, 'projects.create', { name: PROJECT })
    projectId = p.id
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
    const n = await call<{ id: string }>(ann.page, 'tree.create_node', {
      projectId,
      basis,
      parentId: null,
      kind: 'doc',
      title: '行程',
    })
    docId = n.id
    docUrl = `${BASE}/p/${projectId}/n/${docId}`
    await ann.page.goto(docUrl)
    await ann.page.locator('.doc-editor .bn-editor').waitFor()
  })

  await step('打標題、段落、巢狀清單、待辦、表格和程式碼，自動存檔', async () => {
    const page = ann.page
    await page.locator('.doc-editor .bn-editor').click()
    const k = page.keyboard
    await k.type('# 京都五天')
    await k.press('Enter')
    await k.type('第一天去伏見稻荷，早上人比較少。')
    await k.press('Enter')
    await k.type('- 要帶的東西')
    await k.press('Enter')
    await k.press('Tab')
    await k.type('護照')
    await k.press('Enter')
    await k.type('日圓現金')
    await k.press('Enter')
    await k.press('Shift+Tab')
    await k.press('Enter')
    await k.type('[] 訂 JR Pass')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('```ts ')
    await page.locator('.doc-editor [data-content-type="codeBlock"]').waitFor()
    await k.type('const days = 5')
    await k.press('Shift+Enter')
    await k.type('/表格')
    await page.locator('.bn-suggestion-menu').waitFor()
    await shot(page, 'slash-menu')
    await k.press('Enter')
    await page.locator('.doc-editor table').waitFor()
    await k.type('日期')
    await k.press('Tab')
    await k.type('地點')
    await k.press('Tab')
    await k.press('Tab')
    await k.type('1/12')
    await k.press('Tab')
    await k.type('伏見稻荷')
    await saved(page)
    await page.waitForTimeout(1500)
    await saved(page)
    const md = (await read()).markdown
    for (const want of [
      '# 京都五天',
      '第一天去伏見稻荷',
      '* 要帶的東西\n  * 護照\n  * 日圓現金',
      '* [ ] 訂 JR Pass',
      '| 日期',
      '伏見',
      '```ts\nconst days = 5\n```',
    ]) {
      assert(md.includes(want), `server Markdown has ${JSON.stringify(want)}:\n${md}`)
    }
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await shot(page, 'written')
  })

  await step('游標在別的輸入框時按 Cmd+Z，不會復原文件的字', async () => {
    const page = ann.page
    await saved(page)
    const before = await blockTexts(page)
    await page.locator('.page-title button').click()
    await page.locator('.page-title-input').waitFor()
    for (let i = 0; i < 5; i++) await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(500)
    const after = await blockTexts(page)
    await page.keyboard.press('Escape')
    assert(JSON.stringify(after) === JSON.stringify(before), `the doc was not touched:\n${before}\n${after}`)
  })

  await step('用輸入法（CDP 組字）打中文：組字中不存檔、不斷字，確定後才存', async () => {
    const page = ann.page
    await saved(page)
    await caretAtEnd(page, '第一天去伏見稻荷')
    const cdp = await ann.context.newCDPSession(page)
    const before = saves.length
    await cdp.send('Input.imeSetComposition', { text: 'ㄐ', selectionStart: 1, selectionEnd: 1 })
    await cdp.send('Input.imeSetComposition', { text: 'ㄐㄧㄥ', selectionStart: 3, selectionEnd: 3 })
    await page.waitForTimeout(300)
    await cdp.send('Input.imeSetComposition', { text: '京都車站', selectionStart: 4, selectionEnd: 4 })
    await page.waitForTimeout(2000)
    assert(saves.length === before, `no save while composing (${saves.length - before} sent)`)
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 229,
      nativeVirtualKeyCode: 229,
    })
    await cdp.send('Input.insertText', { text: '京都車站' })
    await waitForSave(page, before)
    const texts = await blockTexts(page)
    assert(
      texts.filter((t) => t.includes('京都車站')).length === 1 &&
        texts.includes('第一天去伏見稻荷，早上人比較少。京都車站'),
      `composed text joined to its paragraph once: ${JSON.stringify(texts)}`,
    )
    assert((await read()).markdown.includes('早上人比較少。京都車站'), 'the server has the composed text')
  })

  await step('重新整理，全部都還在', async () => {
    const page = ann.page
    const before = await blockTexts(page)
    await page.reload()
    await page.locator('.doc-editor .bn-editor').waitFor()
    await page.waitForFunction((n) => document.querySelectorAll('.doc-editor .bn-block-outer').length >= n, 6)
    const after = await blockTexts(page)
    assert(JSON.stringify(after) === JSON.stringify(before), `same blocks after reload:\n${before}\n${after}`)
  })

  await step('AI 夥伴經 MCP 讀 Markdown、在中間插入一段、帶理由改寫一塊；正在打字的那塊不被打斷', async () => {
    const page = ann.page
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    mcp = await connect(issued.mcpUrl, issued.token)
    const names = (await mcp.listTools()).tools.map((t) => t.name)
    for (const n of ['read_doc', 'edit_doc', 'insert_doc', 'replace_doc_block', 'delete_doc_blocks'])
      assert(names.includes(n), `tool ${n} is listed`)
    const doc = await tool<DocRead>(mcp, 'read_doc', { projectId, nodeId: docId })
    assert(doc.markdown.includes('# 京都五天') && doc.markdown.includes('* [ ] 訂 JR Pass'), 'Markdown for the agent')
    const first = doc.blocks.find((b) => doc.markdown.slice(b.start, b.end).startsWith('第一天'))
    assert(first, 'the first-day block')

    await caretAtEnd(page, '要帶的東西')
    const typed = '和充電器'
    await page.keyboard.type(typed.slice(0, 2), { delay: 120 })
    await tool(mcp, 'insert_doc', {
      projectId,
      nodeId: docId,
      basis: doc.basis,
      afterBlockId: first.id,
      markdown: '第二天去嵐山，搭小火車。',
      reason: '使用者說第二天想去嵐山',
    })
    await tool(mcp, 'edit_doc', {
      projectId,
      nodeId: docId,
      basis: doc.basis,
      find: '* [ ] 訂 JR Pass',
      replace: '* [ ] 訂 JR Pass（七日券）',
      reason: '五天行程用七日券比較划算',
    })
    await page.keyboard.type(typed.slice(2), { delay: 120 })
    await page.locator('.doc-editor').getByText('第二天去嵐山，搭小火車。').waitFor({ timeout: 8000 })
    await page.locator('.doc-editor').getByText('訂 JR Pass（七日券）').waitFor({ timeout: 8000 })
    const texts = await blockTexts(page)
    assert(
      texts.some((t) => t.startsWith(`要帶的東西${typed}`)),
      `typing kept: ${JSON.stringify(texts)}`,
    )
    const order = texts.findIndex((t) => t.startsWith('第一天'))
    assert(
      texts[order + 1] === '第二天去嵐山，搭小火車。',
      `inserted right after the first day: ${JSON.stringify(texts)}`,
    )
    const n = saves.length
    await waitForSave(page, n - 1)
    await page.waitForTimeout(1200)
    const md = (await read()).markdown
    assert(
      md.includes(`要帶的東西${typed}`) && md.includes('七日券') && md.includes('第二天去嵐山'),
      `both kept:\n${md}`,
    )
    await shot(page, 'agent-edit')
  })

  await step('開著的文件標出 AI 夥伴改的段落、理由和時間，人打的不標；旁註可以撤銷，撤銷不了會說', async () => {
    const page = ann.page
    assert(mcp, 'the agent of the step before')
    const agent = mcp
    const marked = page.locator('.doc-editor .bn-block-outer[data-vein]')
    const note = (reason: string) => page.locator('.doc-note').filter({ hasText: reason })
    await note('五天行程用七日券比較划算').waitFor({ timeout: 8000 })
    const words = (await marked.allTextContents()).join('｜')
    assert((await marked.count()) === 2, `the two blocks the agent wrote are marked: ${words}`)
    assert(words.includes('第二天去嵐山') && words.includes('七日券'), `the right two: ${words}`)
    const said = await note('使用者說第二天想去嵐山').textContent()
    assert(said?.includes(AGENT) && said.includes('加了這段') && said.includes('剛剛'), `who, what and when: ${said}`)

    const add = async (markdown: string, reason: string) => {
      const doc = await tool<DocRead>(agent, 'read_doc', { projectId, nodeId: docId })
      const after = doc.blocks.find((b) => doc.markdown.slice(b.start, b.end).startsWith('第二天去嵐山'))
      const to = { projectId, nodeId: docId, basis: doc.basis }
      const made = { ...to, afterBlockId: after?.id, markdown, reason }
      return (await tool<{ written: { id: string }[] }>(agent, 'insert_doc', made)).written.map((b) => b.id)
    }
    await add('記得帶雨傘。', '那天可能下雨')
    await note('那天可能下雨').getByRole('button', { name: '撤銷' }).click()
    await page.locator('.doc-editor').getByText('記得帶雨傘。').waitFor({ state: 'detached', timeout: 8000 })
    await note('那天可能下雨').waitFor({ state: 'detached' })
    assert(!(await read()).markdown.includes('雨傘'), 'undone on the server')

    const blockIds = await add('早餐在旅館。\n\n午餐在車站。', '補上兩餐')
    await note('補上兩餐').waitFor({ timeout: 8000 })
    await caretAtEnd(page, '午餐在車站')
    const n = saves.length
    await page.keyboard.type('買便當')
    await waitForSave(page, n)
    await page.waitForFunction(() => document.querySelectorAll('.bn-block-outer[data-vein]').length === 3)
    await note('補上兩餐').getByRole('button', { name: '撤銷' }).click()
    await page.getByText('沒有撤銷：這裡後來又改過').waitFor()
    assert((await read()).markdown.includes('午餐在車站。買便當'), 'what the person wrote is kept')
    const { basis } = await read()
    await tool(agent, 'delete_doc_blocks', { projectId, nodeId: docId, basis, blockIds, reason: '收拾' })
    await page.locator('.doc-editor').getByText('午餐在車站').waitFor({ state: 'detached', timeout: 8000 })
    await dismissToasts(page)
  })

  await step('旁註只留上次看過以後的：重新整理、切到別的文件再回來都不再出現，按「知道了」馬上收起', async () => {
    const page = ann.page
    assert(mcp, 'the agent of the step before')
    const agent = mcp
    const notes = page.locator('.doc-note')
    const note = (reason: string) => notes.filter({ hasText: reason })
    const only = async (reason: string, why: string) => {
      await note(reason).waitFor({ timeout: 8000 })
      const said = await notes.allTextContents()
      assert(said.length === 1, `${why}: ${JSON.stringify(said)}`)
    }
    const blockIds: string[] = []
    const add = async (markdown: string, reason: string) => {
      const doc = await tool<DocRead>(agent, 'read_doc', { projectId, nodeId: docId })
      const after = doc.blocks.find((b) => doc.markdown.slice(b.start, b.end).startsWith('第二天去嵐山'))
      const made = { projectId, nodeId: docId, basis: doc.basis, afterBlockId: after?.id, markdown, reason }
      const { written } = await tool<{ written: { id: string }[] }>(agent, 'insert_doc', made)
      blockIds.push(...written.map((b) => b.id))
    }
    const { basis: now } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const other = { projectId, basis: now, parentId: null, kind: 'doc', title: '別的文件' }
    await call(page, 'tree.create_node', other)
    const open = (title: string) =>
      page.getByRole('navigation', { name: '側邊欄' }).getByText(title, { exact: true }).click()

    await page.reload()
    await add('晚上看夜楓。', '重新整理後加的')
    await only('重新整理後加的', 'what was there before the page was loaded again is not marked')

    await open('別的文件')
    await page.locator('.doc-editor').getByText('晚上看夜楓。').waitFor({ state: 'detached' })
    await add('先訂和服。', '不在時加的')
    await open('行程')
    await only('不在時加的', 'what was there when the doc was left is not marked')

    // The first tab is still open: what it showed is kept at once, not only when it closes.
    const tab = await page.context().newPage()
    await tab.goto(docUrl)
    await tab.locator('.doc-editor').getByText('先訂和服。').waitFor()
    await tab.waitForTimeout(2000)
    assert((await tab.locator('.doc-note').count()) === 0, 'seen in one tab is seen in another')
    await tab.close()

    await add('穿好走的鞋。', '路很長')
    await note('路很長').waitFor({ timeout: 8000 })
    await note('不在時加的').getByRole('button', { name: '知道了' }).click()
    await note('不在時加的').waitFor({ state: 'detached' })
    await only('路很長', 'the other one stays')
    await note('路很長').getByRole('button', { name: '知道了' }).click()
    await note('路很長').waitFor({ state: 'detached' })
    const lines = page.locator('.doc-editor .bn-block-outer[data-vein]')
    assert((await lines.count()) === 0, 'the lines at the blocks go with the notes')

    const { basis } = await read()
    await tool(agent, 'delete_doc_blocks', { projectId, nodeId: docId, basis, blockIds, reason: '收拾' })
    await page.locator('.doc-editor').getByText('先訂和服。').waitFor({ state: 'detached', timeout: 8000 })
  })

  await step('修改紀錄看得出哪個 AI 夥伴改了哪一塊，撤銷後回到原本', async () => {
    const page = ann.page
    assert((await page.locator('.page .change, .page .kind-chip').count()) === 0, 'only the title and the text')
    await page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await page
      .locator('#node-details')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const change = page.locator('li.change').filter({ hasText: '七日券' }).first()
    await change.waitFor({ timeout: 8000 })
    const line = await change.textContent()
    assert(line?.includes('Rakazo') && line?.includes('訂 JR Pass'), `change names the agent and the block: ${line}`)
    assert(line?.includes('五天行程用七日券比較划算'), 'the agent’s reason is shown')
    await change.scrollIntoViewIfNeeded()
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await shot(page, 'history-agent')
    await change.getByRole('button', { name: /^撤銷：/ }).click()
    await page.locator('.doc-editor').getByText('訂 JR Pass（七日券）').waitFor({ state: 'detached', timeout: 8000 })
    const md = (await read()).markdown
    assert(md.includes('* [ ] 訂 JR Pass\n') && !md.includes('七日券'), `undone on the server:\n${md}`)
    await page
      .getByRole('dialog', { name: /^修改紀錄/ })
      .getByRole('button', { name: '關閉' })
      .click()
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await dismissToasts(page)
  })

  await step('兩個瀏覽器改不同段都存成功；改同一段時後存的人看到衝突並選擇', async () => {
    second = await open(browser, { state: await ann.context.storageState() })
    const a = ann.page
    const b = second.page
    await b.goto(docUrl)
    await b.locator('.doc-editor .bn-editor').waitFor()
    await caretAtEnd(a, '京都五天')
    await a.keyboard.type('（冬天）')
    await caretAtEnd(b, '日圓現金')
    await b.keyboard.type('三萬')
    await Promise.all([waitForSave(a, saves.length - 1), waitForSave(b, saves.length - 1)])
    await b.locator('.doc-editor').getByText('京都五天（冬天）').waitFor({ timeout: 8000 })
    await a.locator('.doc-editor').getByText('日圓現金三萬').waitFor({ timeout: 8000 })
    const md = (await read()).markdown
    assert(md.includes('# 京都五天（冬天）') && md.includes('日圓現金三萬'), `both saved:\n${md}`)

    await caretAtEnd(a, '搭小火車')
    await caretAtEnd(b, '搭小火車')
    await a.keyboard.type('早上出發')
    await b.keyboard.type('下午回來')
    const clash = await Promise.race([
      a
        .locator('.doc-clash')
        .waitFor({ timeout: 12000 })
        .then(() => a),
      b
        .locator('.doc-clash')
        .waitFor({ timeout: 12000 })
        .then(() => b),
    ])
    const other = clash === a ? b : a
    await clash.waitForTimeout(500)
    assert((await other.locator('.doc-clash').count()) === 0, 'only the later save is in conflict')
    const card = clash.locator('.doc-clash')
    const text = await card.textContent()
    assert(text?.includes('早上出發') && text?.includes('下午回來'), `both versions shown: ${text}`)
    assert(text?.includes('小安'), `says who changed it: ${text}`)
    await clash.locator('.doc-status[data-state="conflict"]').waitFor()
    await shot(clash, 'conflict')
    await card.getByRole('button', { name: '保留我的' }).click()
    await card.waitFor({ state: 'detached' })
    const mine = clash === a ? '早上出發' : '下午回來'
    const theirs = clash === a ? '下午回來' : '早上出發'
    await waitForSave(clash, saves.length - 1)
    await other.locator('.doc-editor').getByText(`搭小火車。${mine}`).waitFor({ timeout: 8000 })
    const final = (await read()).markdown
    assert(final.includes(`搭小火車。${mine}`) && !final.includes(theirs), `kept the chosen version:\n${final}`)
  })

  await step('指令面板搜得到內容，點了跳到那一段', async () => {
    const page = ann.page
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    await page.getByRole('button', { name: '搜尋', exact: true }).click()
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('嵐山')
    const hit = page.locator('.command-passage').first()
    await hit.waitFor()
    assert(((await hit.textContent()) ?? '').includes('第二天去嵐山'), 'the snippet')
    await shot(page, 'palette')
    await hit.click()
    await page.waitForURL(`**/n/${docId}`)
    const jumped = page.locator('.bn-block-outer.doc-jumped')
    await jumped.waitFor({ timeout: 8000 })
    assert(((await jumped.textContent()) ?? '').includes('第二天去嵐山'), 'jumped to that block')
    assert(await jumped.isVisible(), 'in view')
  })

  await step('重新整理後第一次按 ⌘K，馬上打的字全部進搜尋框，一個都不進文件', async () => {
    const page = ann.page
    await page.reload()
    await caretAtEnd(page, '京都五天')
    const before = await blockTexts(page)
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('嵐山')
    const input = page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' })
    assert((await input.inputValue()) === '嵐山', `the field has ${await input.inputValue()}`)
    assert(JSON.stringify(await blockTexts(page)) === JSON.stringify(before), 'the doc took some of it')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await input.waitFor({ state: 'detached' })
  })

  await step('建還原點、亂改、倒回，內容回來', async () => {
    const page = ann.page
    const before = await blockTexts(page)
    const point = await call<{ id: string }>(page, 'timemachine.create_restore_point', { projectId, name: '整理前' })
    await caretAtEnd(page, '搭小火車')
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('全部刪掉了')
    await waitForSave(page, saves.length - 1)
    assert(!(await read()).markdown.includes('京都五天'), 'the mess is saved')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await call(page, 'timemachine.rewind', { projectId, pointId: point.id })
    await page.locator('.doc-editor').getByText('京都五天（冬天）').waitFor({ timeout: 10000 })
    await page.waitForTimeout(800)
    const after = await blockTexts(page)
    assert(JSON.stringify(after) === JSON.stringify(before), `back to the point:\n${before}\n${after}`)
  })

  await step('連不上時搜尋不說「找不到」，開頁面說連不上，兩個都在連線恢復後自己好', async () => {
    const page = ann.page
    const hit = page.getByRole('dialog').getByRole('option').first()
    await ann.context.setOffline(true)
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('嵐山')
    await page.getByText('連不上伺服器，現在不能搜尋。').waitFor()
    assert((await hit.count()) === 0, 'nothing is found while offline')
    await ann.context.setOffline(false)
    await hit.waitFor()
    assert((await page.getByText('連不上伺服器，現在不能搜尋。').count()) === 0, 'it no longer says so')

    // Only the API: a page cannot be loaded at all from a server that is down.
    await page.route('**/api/**', (r) => r.abort('internetdisconnected'))
    await page.reload()
    await page.getByRole('heading', { name: '連不上 Aina' }).waitFor()
    await page.unroute('**/api/**')
    await page.locator('.bn-editor').waitFor()
  })

  await step('離線時打的字不會默默不見，連沒開過的頁面都打不開也一樣，連線恢復後自動存好', async () => {
    const page = ann.page
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const sheet = { projectId, basis, parentId: null, kind: 'sheet', title: '沒開過' }
    const { id: unopened } = await call<{ id: string }>(page, 'tree.create_node', sheet)
    await page.reload()
    await caretAtEnd(page, '京都五天')
    await ann.context.setOffline(true)
    await page.keyboard.type('、離線時寫的')
    await page.locator('.doc-status[data-state="offline"]').waitFor({ timeout: 10000 })
    await shot(page, 'offline')
    await page.getByRole('navigation', { name: '側邊欄' }).getByText('沒開過').click()
    await page.getByRole('heading', { name: '現在打不開' }).waitFor()
    // Longer than the first tries to save, so that it is the connection that sets off the next one.
    await page.waitForTimeout(8000)
    assert(await page.getByRole('navigation', { name: '側邊欄' }).isVisible(), 'the sidebar stays')
    const back = page.waitForResponse('**/api/actions/doc.put_blocks', { timeout: 3000 })
    await ann.context.setOffline(false)
    await back
    await page.locator('.sheet-host[data-status="ready"]').waitFor({ timeout: 15000 })
    await call(page, 'tree.delete_node', {
      projectId,
      basis: (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis,
      nodeId: unopened,
    })
    await page.goBack()
    await saved(page)
    assert((await read()).markdown.includes('離線時寫的'), 'saved after reconnecting')
  })

  await step('組字期間別人改了同一份文件：組字不被打斷，結束後兩邊的內容都在，同一段會問要哪個', async () => {
    assert(second, 'the second browser')
    const a = ann.page
    const b = second.page
    await saved(a)
    await b.goto(docUrl)
    await b.locator('.doc-editor').getByText('離線時寫的').waitFor({ timeout: 8000 })
    await caretAtEnd(a, '搭小火車')
    const cdp = await ann.context.newCDPSession(a)
    await cdp.send('Input.imeSetComposition', { text: 'ㄅㄤ', selectionStart: 2, selectionEnd: 2 })
    const before = await blockTexts(a)

    await caretAtEnd(b, '日圓現金')
    await b.keyboard.type('和零錢')
    await caretAtEnd(b, '搭小火車')
    await b.keyboard.type('記得先訂票')
    await waitForSave(b, saves.length - 1)
    await b.waitForTimeout(1500)
    const theirs = (await read()).markdown
    assert(theirs.includes('和零錢') && theirs.includes('記得先訂票'), `the other browser saved both:\n${theirs}`)
    await a.waitForTimeout(4000)
    assert(JSON.stringify(await blockTexts(a)) === JSON.stringify(before), 'nothing changes under the composition')

    await cdp.send('Input.insertText', { text: '傍晚下山' })
    const card = a.locator('.doc-clash')
    await card.waitFor({ timeout: 10000 })
    await a.locator('.doc-editor').getByText('和零錢').waitFor({ timeout: 8000 })
    const text = await card.textContent()
    assert(text?.includes('傍晚下山') && text?.includes('記得先訂票'), `both versions shown: ${text}`)
    const kept = (await read()).markdown
    assert(kept.includes('記得先訂票') && !kept.includes('傍晚下山'), `theirs is not overwritten:\n${kept}`)
    await card.getByRole('button', { name: '保留我的' }).click()
    await card.waitFor({ state: 'detached' })
    await b.locator('.doc-editor').getByText('傍晚下山').waitFor({ timeout: 10000 })
    const final = (await read()).markdown
    assert(final.includes('傍晚下山') && final.includes('和零錢'), `both edits are in the doc:\n${final}`)
  })

  await step(
    '小明打字打到一半被移出專案：沒存到的文字還在畫面上，說明原因，可以複製；換人登入就看不到，也不會用他的名義存',
    async () => {
      const invite = await call<{ path: string }>(ann.page, 'admin.create_invite', {
        username: MING.username,
        isAdmin: false,
      })
      const ming = await open(browser)
      try {
        const page = ming.page
        await ming.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
        await page.goto(`${BASE}${invite.path}`)
        await page.locator('input[name="displayName"]').fill(MING.displayName)
        await page.locator('input[name="password"]').fill(MING.password)
        await page.getByRole('button', { name: '用密碼建立帳號' }).click()
        await removeSamples(page)
        await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
        const { members } = await call<{ members: { userId: string; username: string }[] }>(ann.page, 'members.add', {
          projectId,
          username: MING.username,
          role: 'use',
        })
        const added = members.find((m) => m.username === MING.username)
        assert(added, '小明 is a member')
        await page.goto(docUrl)
        await page.locator('.doc-editor .bn-editor').waitFor()
        await caretAtEnd(page, '日圓現金')
        await page.keyboard.type('，')
        const other = await ming.context.newPage()
        await other.goto(docUrl)
        await other.locator('.doc-editor .bn-editor').waitFor()
        await caretAtEnd(other, '日圓現金')
        await call(ann.page, 'members.remove', { projectId, userId: added.userId })
        await Promise.all([page.keyboard.insertText('小明寫的一大段還沒存'), other.keyboard.insertText('另一個分頁')])
        const card = page.locator('.stranded')
        await card.waitFor({ timeout: 10000 })
        const said = await card.textContent()
        assert(said?.includes('行程') && said.includes('不在這個專案裡'), `says what and why: ${said}`)
        const field = card.getByRole('textbox')
        assert((await field.inputValue()).includes('小明寫的一大段還沒存'), 'the text is there')
        await card.getByRole('button', { name: '複製文字' }).click()
        await card.getByText('已複製').first().waitFor()
        const copied = await page.evaluate(() => navigator.clipboard.readText())
        assert(copied.includes('小明寫的一大段還沒存'), `on the clipboard: ${copied}`)
        const bad = await checkIconsOpaque(page)
        assert(bad.length === 0, bad.join('; '))
        await page.waitForTimeout(4000)
        assert(await card.isVisible(), 'still there after the app noticed')
        await page
          .locator('.aina-toast', { hasText: '把你加進了' })
          .locator('.aina-icon-button')
          .click({ timeout: 1000 })
          .catch(() => {})
        await shot(page, 'stranded')
        assert(!(await read()).markdown.includes('小明寫的'), 'nothing of it was saved')

        await other.locator('.stranded').getByRole('button', { name: '不需要了' }).click({ timeout: 10000 })
        await other.locator('.stranded').waitFor({ state: 'detached' })
        await other.close()

        await call(ann.page, 'account.set_password', { newPassword: ANN_PASSWORD })
        const logIn = async (page: Page, username: string, password: string) => {
          await page.getByLabel('帳號名稱').fill(username)
          await page.getByLabel('密碼').fill(password)
          await page.getByRole('button', { name: '登入', exact: true }).click()
          await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
        }
        const switchTo = async (username: string, password: string) => {
          await page.getByRole('button', { name: /^帳號選單/ }).click()
          await page.getByRole('menuitem', { name: '登出' }).click()
          await logIn(page, username, password)
        }
        await switchTo(MING.username, MING.password)
        await card.waitFor()
        await switchTo('ann', ANN_PASSWORD)
        await page
          .getByRole('button', { name: /^帳號選單/ })
          .getByText('小安')
          .waitFor()
        await page.waitForTimeout(1000)
        assert((await card.count()) === 0, 'the next person to log in to this tab does not see the text')

        // The login is the whole browser's: 小明 logs in on another tab while 小安's stays open.
        await call(ann.page, 'members.add', { projectId, username: MING.username, role: 'use' })
        await page.goto(docUrl)
        await page.locator('.doc-editor .bn-editor').waitFor()
        // 小安's tab asks the server every few seconds, and must not hear of the other login before she types.
        let hear = () => {}
        const typed = new Promise<void>((done) => {
          hear = done
        })
        await page.route('**/api/**', async (route) => {
          await typed
          await route.continue()
        })
        const beside = await ming.context.newPage()
        await beside.goto(`${BASE}/`)
        await beside.getByRole('button', { name: /^帳號選單/ }).click()
        await beside.getByRole('menuitem', { name: '登出' }).click()
        await logIn(beside, MING.username, MING.password)
        await caretAtEnd(page, '日圓現金')
        await page.keyboard.type('小安在舊分頁打的')
        hear()
        await page.getByLabel('帳號名稱').waitFor({ timeout: 10000 })
        assert(!(await read()).markdown.includes('小安在舊分頁打的'), 'not saved in the name of 小明')
        await logIn(page, 'ann', ANN_PASSWORD)
        const saved = async () => (await read()).markdown.includes('小安在舊分頁打的')
        for (let i = 0; i < 50 && !(await saved()); i++) await page.waitForTimeout(100)
        assert(await saved(), 'saved once 小安 is back')
        const { changes } = await call<{ changes: { actor: { name: string } }[] }>(ann.page, 'history.read_changes', {
          projectId,
        })
        assert(changes[0]?.actor.name === '小安', `written by ${changes[0]?.actor.name}`)
      } finally {
        await ming.close()
      }
    },
  )

  await step('同一個分頁裡開過試算表再開文件、反過來也一樣：兩個都能編輯，文件的樣式不變，沒有 CSP 違規', async () => {
    const page = ann.page
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const sheet = await call<{ id: string }>(page, 'tree.create_node', {
      projectId,
      basis,
      parentId: null,
      kind: 'sheet',
      title: '旅費',
    })
    const sheetUrl = `${BASE}/p/${projectId}/n/${sheet.id}`
    const sidebar = page.getByRole('navigation', { name: '側邊欄' })
    const docLook = () =>
      page.evaluate(() => {
        const props = ['font-family', 'font-size', 'font-weight', 'line-height', 'color', 'background-color']
        const more = ['padding-top', 'padding-left', 'margin-top', 'border-top-width', 'border-top-style', 'display']
        const selectors = [
          '.doc-editor .bn-editor',
          '.doc-editor h1',
          '.doc-editor .bn-inline-content',
          '.doc-editor [data-content-type="checkListItem"] input',
          '.doc-editor table td',
          '.doc-editor pre',
          '.save-status',
        ]
        return selectors.map((sel) => {
          const el = document.querySelector(sel)
          if (!el) return `${sel}: missing`
          const cs = getComputedStyle(el)
          return `${sel}: ${[...props, ...more].map((p) => cs.getPropertyValue(p)).join(' | ')}`
        })
      })
    const docReady = async () => {
      await page.locator('.doc-editor .bn-editor').waitFor()
      await page.locator('.doc-editor h1').waitFor()
    }
    const sheetReady = () =>
      page.waitForFunction(
        () =>
          window.ainaSheet?.settled === true &&
          !document.querySelector('.sheet-overlay') &&
          document.getElementById('__editor___INTERNAL_EDITOR__DOCS_NORMAL') !== null &&
          [...document.querySelectorAll('.sheet-host canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200),
        null,
        { timeout: 15000 },
      )
    const typeInDoc = async (words: string) => {
      const n = saves.length
      await caretAtEnd(page, '第二天去嵐山')
      await page.keyboard.type(words)
      await waitForSave(page, n)
      assert((await read()).markdown.includes(words), `the doc saved ${words}`)
    }
    const typeInSheet = async (a1: string, value: string) => {
      await page.locator('.sheet-pane').scrollIntoViewIfNeeded()
      const p = await page.evaluate((ref) => {
        const range = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange(ref)
        const canvas = [...document.querySelectorAll('.sheet-host canvas')].sort(
          (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
        )[0]
        if (!range || !canvas) return null
        const c = canvas.getBoundingClientRect()
        const r = range.getCellRect()
        return { x: c.left + r.left + r.width / 2, y: c.top + r.top + r.height / 2 }
      }, a1)
      assert(p, 'the sheet is on the page')
      await page.mouse.click(p.x, p.y)
      await page.waitForTimeout(80)
      await page.keyboard.type(value, { delay: 15 })
      await page.keyboard.press('Enter')
      await sheetReady()
      const r = await call<{ values: unknown[][] }>(page, 'sheet.read', { projectId, nodeId: sheet.id, range: a1 })
      assert(r.values[0]?.[0] === value, `the sheet saved ${value} in ${a1}, got ${JSON.stringify(r.values)}`)
    }
    const errorsBefore = consoleErrors.length

    await page.goto(docUrl)
    await docReady()
    const alone = await docLook()
    await sidebar.getByText('旅費', { exact: true }).click()
    await sheetReady()
    await typeInSheet('A1', '文件之後')
    await sidebar.getByText('行程', { exact: true }).click()
    await docReady()
    const afterSheet = await docLook()
    assert(JSON.stringify(afterSheet) === JSON.stringify(alone), `doc looks the same:\n${alone}\n${afterSheet}`)
    await typeInDoc('（先文件後試算表）')

    await page.goto(sheetUrl)
    await sheetReady()
    await typeInSheet('A2', '試算表先')
    await sidebar.getByText('行程', { exact: true }).click()
    await docReady()
    const sheetFirst = await docLook()
    assert(JSON.stringify(sheetFirst) === JSON.stringify(alone), `doc looks the same:\n${alone}\n${sheetFirst}`)
    await typeInDoc('（先試算表後文件）')
    await sidebar.getByText('旅費', { exact: true }).click()
    await sheetReady()
    await typeInSheet('A3', '再回來')
    const csp = consoleErrors.slice(errorsBefore).filter((e) => e.includes('CSP'))
    assert(csp.length === 0, `no CSP violations:\n${csp.join('\n')}`)
    await page.goto(docUrl)
    await docReady()
  })

  await step('手機寬度、深色：可以編輯，不超出畫面', async () => {
    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      const page = phone.page
      await page.goto(docUrl)
      await page.locator('.doc-editor .bn-editor').waitFor()
      await caretAtEnd(page, '第二天去嵐山')
      await page.keyboard.type('手機上補一句。')
      await waitForSave(page, saves.length - 1)
      assert((await read()).markdown.includes('手機上補一句。'), 'saved from the phone')
      await checkNoOverflow(page, '.doc')
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
      await page.locator('.doc-editor').getByText('京都五天').scrollIntoViewIfNeeded()
      await shot(page, 'mobile-dark')
    } finally {
      await phone.close()
    }
  })

  await step('量測：兩千段的文件載入、打字時每次存檔的大小、內容進索引後的搜尋', async () => {
    const page = ann.page
    const typing = saves.filter((x) => x.puts === 1 && x.deletes === 0).map((x) => x.bytes)
    typing.sort((x, y) => x - y)
    measured.push(
      `one-block saves while typing: ${typing.length} saves, median ${typing[Math.floor(typing.length / 2)]} bytes, max ${typing.at(-1)} bytes`,
    )
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const long = await call<{ id: string }>(page, 'tree.create_node', {
      projectId,
      basis,
      parentId: null,
      kind: 'doc',
      title: '長文件',
    })
    const words = ['京都', '嵐山', '伏見稻荷', '湯豆腐', '清水寺', '金閣寺', '錦市場', '鴨川', '祇園', '二條城']
    const markdown = Array.from({ length: 2000 }, (_, i) =>
      i % 50 === 0
        ? `## 第 ${i / 50 + 1} 章`
        : `第 ${i} 段：今天去${words[i % 10]}，晚上吃${words[(i * 3) % 10]}附近的小店。`,
    ).join('\n\n')
    const now = await call<{ basis: number }>(page, 'doc.blocks', { projectId, nodeId: long.id })
    await call(page, 'doc.insert_blocks', {
      projectId,
      nodeId: long.id,
      basis: now.basis,
      afterBlockId: null,
      markdown,
    })
    const loads: number[] = []
    for (let i = 0; i < 3; i++) {
      await page.goto(`${BASE}/p/${projectId}`)
      await page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
      const t0 = Date.now()
      await page.goto(`${BASE}/p/${projectId}/n/${long.id}`)
      await page.waitForFunction(() => document.querySelectorAll('.doc-editor .bn-block-outer').length >= 2000, null, {
        timeout: 60000,
      })
      loads.push(Date.now() - t0)
    }
    loads.sort((x, y) => x - y)
    measured.push(
      `2000-block doc, navigation to all blocks in the editor: ${loads.join(' / ')} ms (median ${loads[1]})`,
    )
    const n = saves.length
    await caretAtEnd(page, '第 1001 段')
    const t0 = Date.now()
    await page.keyboard.type('補充')
    const typed = Date.now() - t0
    await waitForSave(page, n)
    const last = saves.at(-1)
    measured.push(
      `typing 2 characters in the 2000-block doc: ${typed} ms; that save: ${last?.bytes} bytes, ${last?.puts} block`,
    )
    const times = await page.evaluate(async () => {
      const out: number[] = []
      for (const q of ['嵐山', '湯豆腐 小店', '補充']) {
        const t = performance.now()
        await fetch('/api/actions/search.query', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: q, limit: 20 }),
        })
        out.push(Math.round(performance.now() - t))
      }
      return out
    })
    measured.push(
      `search over HTTP with 2000+ paragraphs indexed: ${times.join(' / ')} ms for 嵐山 / 湯豆腐 小店 / 補充`,
    )
  })

  await mcp?.close()
  await second?.close()

  await browser.close()
} finally {
  server.proc.kill()
  rmSync(dataDir, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(`\ndoc: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`)
for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
for (const m of measured) console.log(`  MEASURE ${m}`)
if (okCount !== steps.length || consoleErrors.length) failed = true
console.log(`  MCP log: ${MCP_LOG}`)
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
