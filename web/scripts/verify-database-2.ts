/**
 * Databases that know of one another, in headless Chromium against a real server. A column links costs
 * to sights: found by typing, followed to the row, seen from the other side, gone with a deleted row and
 * back with it. Files go into a cell from the disk, the library and by dropping them there, and open in
 * the preview; a deleted one says so. The same rows on a calendar, a timeline and a wall of cards, each
 * with its own filter; dragging, or the keyboard, changes the dates; two people have one view each open.
 * Cells are selected, copied and pasted, here and to and from a sheet, and what was done is undone.
 *
 * Screenshots go to web/out/database-2/, the chosen ones to docs/decisions/assets/database-2-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-database-2.ts    when the default port is taken
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'database-2')
const MCP_LOG = join(OUT, 'mcp.log')
const ASSETS = join(REPO, 'docs/decisions/assets')
const PORT = Number(process.env.VERIFY_PORT ?? 3990)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

/** Statuses the app gets on purpose: a conflict on save, more than a database holds, a view that is gone, a project one was removed from, a save after someone else logged in, a request while offline or cut off here. */
const EXPECTED =
  /Failed to load resource: (the server responded with a status of (401|404|409|422)|net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED)/

const PUBLISH: Record<string, string> = {
  relation: 'database-2-relation',
  'other-side': 'database-2-other-side',
  files: 'database-2-files',
  'file-preview': 'database-2-file-preview',
  'mobile-relation': 'database-2-mobile-relation',
  calendar: 'database-2-calendar',
  timeline: 'database-2-timeline',
  gallery: 'database-2-gallery',
  row: 'database-2-row',
  range: 'database-2-range',
  missed: 'database-2-missed',
  refused: 'database-2-undo-refused',
  'not-saved': 'database-2-not-saved',
  'mobile-calendar': 'database-2-mobile-calendar',
  'mobile-gallery': 'database-2-mobile-gallery',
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
  current = page
  page.setDefaultTimeout(8000)
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, context, close: () => context.close() }
}

async function shot(page: Page, name: string) {
  // Long enough for a sheet to come to rest.
  await page.waitForTimeout(600)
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

/** One at a time: closing a toast brings out the one behind it. */
async function dismissToasts(page: Page) {
  const close = page.locator('.toast .toast-close')
  await until('the toasts gone', async () => {
    await close
      .first()
      .click({ timeout: 500 })
      .catch(() => {})
    return (await page.locator('.toast').count()) === 0
  })
}

type Outcome<T> =
  { ok: true; value: T } | { ok: false; error: { code: string; message: string; issues?: { message: string }[] } }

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
  if (!out.ok) throw new Error(`${name}: ${JSON.stringify(out.error)}`)
  return out.value
}

const steps: StepResult[] = []
/** The page last opened, for a picture of what went wrong. */
let current: Page | null = null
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
    await current?.screenshot({ path: join(OUT, 'failed.png') }).catch(() => {})
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 400) })
  }
}

type Queried = {
  basis: number
  total: number
  rows: { rowId: string; cells: Record<string, unknown> }[]
  columns: { name: string; type: string; options?: string[] }[]
  summaries: { column: string; kind: string; value: number | null }[]
}

const grid = (page: Page) => page.getByRole('grid', { name: '資料表格' })
/** A cell by the row's place (1 is the first) and the column's name. */
async function cell(page: Page, row: number, column: string): Promise<Locator> {
  const at = await page.getByRole('columnheader', { name: `${column}，` }).getAttribute('aria-colindex')
  return page.locator(`.db-body [aria-rowindex="${row + 1}"] [aria-colindex="${at}"]`)
}
const header = (page: Page, column: string) => page.getByRole('columnheader', { name: `${column}，` })
const cellText = async (page: Page, row: number, column: string) =>
  ((await (await cell(page, row, column)).textContent()) ?? '').trim()
const panel = (page: Page) => page.locator('.db-editor')
/** Opens the panel of a cell, once the one before it is out of the way. */
async function openPanel(page: Page, row: number, column: string) {
  await until('the last panel gone', async () => (await panel(page).count()) === 0)
  await (await cell(page, row, column)).click()
  await panel(page).waitFor()
}
const saved = (page: Page) => page.locator('.db-status[data-state="saved"]').waitFor({ timeout: 10000 })

/** Which cell has the focus, as `row|column name`. */
const focusedAt = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement?.closest<HTMLElement>('[aria-colindex]')
    const col = el?.getAttribute('aria-colindex')
    const line = el?.closest('[role="row"]')?.getAttribute('aria-rowindex')
    const head = document.querySelector(`.db-head [aria-colindex="${col}"]`)?.getAttribute('aria-label')
    return `${Number(line) - 1}|${head?.split('，')[0] ?? ''}`
  })

async function until(what: string, check: () => Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`waited for ${what}`)
    await new Promise((r) => setTimeout(r, 80))
  }
}

async function pick(page: Page, menuItem: string) {
  await page.getByRole('menuitem', { name: menuItem, exact: true }).click()
}

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-database2-'))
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
  let mcp = null as Client | null
  const createNode = async (kind: string, title: string) => {
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
    return call<{ id: string }>(ann.page, 'tree.create_node', { projectId, basis, parentId: null, kind, title })
  }
  const act = async <T>(action: string, input: object) => {
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
    return call<T>(ann.page, action, { projectId, basis, ...input })
  }
  const write = async (nodeId: string, ...rows: Record<string, unknown>[]) =>
    (
      await act<{ rows: { rowId: string }[] }>('database.write_rows', {
        nodeId,
        addOptions: true,
        rows: rows.map((cells) => ({ cells })),
      })
    ).rows.map((r) => r.rowId)
  const query = (nodeId: string) => call<Queried>(ann.page, 'database.query', { projectId, nodeId })
  const url = (nodeId: string) => `${BASE}/p/${projectId}/n/${nodeId}`
  let [places, costs] = ['', '']
  let spots: string[] = []

  const deleteRow = async (page: Page, row: number) => {
    await page.locator(`.db-body [aria-rowindex="${row + 1}"] .db-gutter`).click()
    await pick(page, '刪除這一列')
  }

  await step('關聯：新增欄位時選資料庫，在格子裡搜尋、選兩列，另一邊看得到', async () => {
    const { page } = ann
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    places = (await createNode('database', '景點')).id
    spots = await write(
      places,
      { 名稱: '清水寺', 日期: '2026-04-01', 類別: '寺院' },
      { 名稱: '嵐山', 日期: '2026-04-02', 類別: '風景' },
      { 名稱: '錦市場', 日期: '2026-04-02', 類別: '市場' },
      { 名稱: '清水寺', 日期: '2026-04-05', 類別: '夜間點燈' },
    )
    costs = (await createNode('database', '開銷')).id
    await write(costs, { 名稱: '門票' }, { 名稱: '午餐' }, { 名稱: '計程車' })
    await page.goto(url(costs))
    await grid(page).waitFor()
    await page.getByRole('columnheader', { name: '新增欄位' }).click()
    await page.getByLabel('名稱', { exact: true }).fill('地點')
    await page.locator('.db-type', { hasText: '關聯' }).click()
    await page.getByLabel('連到哪個資料庫').selectOption({ label: '景點' })
    await shot(page, 'new-relation')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await header(page, '地點').waitFor()
    await openPanel(page, 1, '地點')
    const search = panel(page).getByRole('combobox')
    await search.fill('清水')
    await until('only the matching rows', async () => (await page.getByRole('option').count()) === 2)
    await page.getByRole('option', { name: /2026\/4\/1|2026-04-01/ }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await panel(page).locator('.db-held').getByText('清水寺').waitFor()
    await search.fill('嵐山')
    await until('the other row', async () => (await page.getByRole('option').count()) === 1)
    await page.getByRole('option', { name: /嵐山/ }).click()
    await shot(page, 'relation')
    await page.keyboard.press('Tab')
    await until('both in the cell', async () => (await cellText(page, 1, '地點')) === '清水寺嵐山')
    await saved(page)
    const stored = (await query(costs)).rows[0]?.cells.地點
    assert(
      JSON.stringify(stored) === JSON.stringify([`清水寺 (${spots[0]})`, `嵐山 (${spots[1]})`]),
      JSON.stringify(stored),
    )
  })

  await step('點進去到那一列；那邊有反向欄位，只能看，說得出要去哪裡改', async () => {
    const { page } = ann
    await openPanel(page, 1, '地點')
    await panel(page)
      .getByRole('button', { name: /嵐山 ?到「景點」看這一列/ })
      .click()
    await page.waitForURL(url(places))
    await until('the focus on that row', async () => (await focusedAt(page)) === '2|名稱')
    await until('the cost over here', async () => (await cellText(page, 1, '開銷・地點')) === '門票')
    await openPanel(page, 2, '開銷・地點')
    await panel(page).getByText('這是「開銷」連過來的，要改請到那裡的「地點」。').waitFor()
    await shot(page, 'other-side')
    await page.keyboard.press('Escape')
    await header(page, '開銷・地點').click()
    assert((await page.getByRole('menuitem', { name: '刪除欄位' }).count()) === 0, 'it is not this table’s to delete')
    await page.keyboard.press('Escape')
  })

  await step('刪掉一列：連到它的格子跟著少一筆；復原後兩邊都回來', async () => {
    const { page } = ann
    await deleteRow(page, 1)
    await saved(page)
    assert((await query(costs)).rows[0]?.cells.地點?.toString().startsWith('嵐山'), 'the link is gone with it')
    await page.locator('.toast').getByRole('button', { name: '復原' }).click()
    await until('the row and its link', async () => (await cellText(page, 1, '開銷・地點')) === '門票')
    const back = (await query(costs)).rows[0]?.cells.地點
    assert(Array.isArray(back) && back.length === 2, JSON.stringify(back))
    await dismissToasts(page)
  })

  await step('兩個人：對方改了那一列的名字，這邊的格子幾秒內跟著變；離線選的列，連線後存好', async () => {
    const { page, context } = ann
    await page.goto(url(costs))
    await grid(page).waitFor()
    await act('database.write_rows', { nodeId: places, rows: [{ rowId: spots[0], cells: { 名稱: '音羽山清水寺' } }] })
    await until('the new name', async () => (await cellText(page, 1, '地點')) === '音羽山清水寺嵐山')
    await openPanel(page, 2, '地點')
    await page.getByRole('option', { name: /錦市場/ }).waitFor()
    await context.setOffline(true)
    await page.getByRole('option', { name: /錦市場/ }).click()
    await page.keyboard.press('Tab')
    await until('shown before it is saved', async () => (await cellText(page, 2, '地點')) === '錦市場')
    await page.locator('.db-status[data-state="offline"]').waitFor()
    await write(costs, { 名稱: '別人加的' }).catch(() => undefined)
    await context.setOffline(false)
    await saved(page)
    assert(
      (await query(costs)).rows[1]?.cells.地點?.toString() === `錦市場 (${spots[2]})`,
      'saved after the line came back',
    )
  })

  await step('Agent 用名字寫關聯，重名會被告知是哪幾列；SQL 照 list_tables 的寫法就能接', async () => {
    const { page } = ann
    await act('database.write_rows', { nodeId: places, rows: [{ rowId: spots[0], cells: { 名稱: '清水寺' } }] })
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT, canCreateProjects: false })
    await call(page, 'agents.set_grant', { agentId: agent.id, projectId, role: 'use' })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      projects: [projectId],
      expiresAt: null,
    })
    mcp = await connect(issued.mcpUrl, issued.token)
    const at = { projectId, nodeId: costs }
    const { basis } = await tool<Queried>(mcp, 'query_table', at)
    const rows = (地點: string) => [{ cells: { 名稱: '紀念品', 地點 } }]
    const twice = await tool(mcp, 'write_rows', { ...at, basis, reason: '記帳', rows: rows('清水寺') }).then(
      () => '',
      (e: Error) => e.message,
    )
    assert(twice.includes('有 2 列叫「清水寺」') && twice.includes(String(spots[3])), twice)
    await tool(mcp, 'write_rows', { ...at, basis, reason: '記帳', rows: rows(String(spots[3])) })
    const { join: how } = await tool<{ join: string }>(mcp, 'list_tables', { projectId })
    const sql = how.replace(/（.*$/, '').replace('a.*, b.*', 'a."名稱", b."日期"')
    const joined = await tool<{ rows: unknown[][] }>(mcp, 'query_sql', { projectId, sql })
    assert(JSON.stringify(joined.rows).includes('["紀念品","2026-04-05"]'), JSON.stringify(joined.rows))
    await until('the row on screen', async () => (await cellText(page, 4, '地點')) === '清水寺', 10000)
  })

  await step('檔案：從電腦選、從檔案庫找、拖進格子；縮圖點開就預覽', async () => {
    const { page } = ann
    await page.getByRole('columnheader', { name: '新增欄位' }).click()
    await page.getByLabel('名稱', { exact: true }).fill('單據')
    await page.locator('.db-type', { hasText: '檔案' }).click()
    await page.keyboard.press('Enter')
    await header(page, '單據').waitFor()
    await openPanel(page, 1, '單據')
    const picture = await page.evaluate(async () => {
      const c = new OffscreenCanvas(320, 240)
      const g = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      const sky = g.createLinearGradient(0, 0, 0, 240)
      sky.addColorStop(0, '#f4b16a')
      sky.addColorStop(1, '#7c4a6b')
      g.fillStyle = sky
      g.fillRect(0, 0, 320, 240)
      g.fillStyle = '#b3261e'
      g.fillRect(70, 90, 180, 16)
      g.fillRect(95, 90, 14, 130)
      g.fillRect(210, 90, 14, 130)
      g.fillRect(85, 122, 150, 10)
      return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())]
    })
    await panel(page)
      .locator('input[type=file]')
      .setInputFiles([
        { name: '鳥居.png', mimeType: 'image/png', buffer: Buffer.from(picture) },
        { name: '門票收據.txt', mimeType: 'text/plain', buffer: Buffer.from('清水寺 拜觀料 500 圓') },
      ])
    await until('both in the cell', async () => (await (await cell(page, 1, '單據')).locator('.db-file').count()) === 2)
    await saved(page)
    await openPanel(page, 2, '單據')
    await panel(page).getByRole('combobox').fill('鳥居')
    await page.getByRole('option', { name: /鳥居/ }).click()
    await page.keyboard.press('Tab')
    await until(
      'the same file in another cell',
      async () => (await (await cell(page, 2, '單據')).locator('img').count()) === 1,
    )
    const target = await cell(page, 3, '單據')
    const data = await page.evaluateHandle(() => {
      const d = new DataTransfer()
      d.items.add(new File(['計程車 1,200 圓'], '計程車收據.txt', { type: 'text/plain' }))
      return d
    })
    await target.dispatchEvent('dragover', { dataTransfer: data })
    await page.locator('.db-cell[data-drop]').waitFor()
    await shot(page, 'files-drop')
    await target.dispatchEvent('drop', { dataTransfer: data })
    await until('dropped into the cell', async () => (await cellText(page, 3, '單據')).includes('計程車收據.txt'))
    await saved(page)
    await shot(page, 'files')
    await (await cell(page, 1, '單據')).locator('img').click()
    const dialog = page.getByRole('dialog', { name: /鳥居/ })
    await dialog.locator('.preview-body img').waitFor()
    await shot(page, 'file-preview')
    await page.keyboard.press('ArrowRight')
    await page
      .getByRole('dialog', { name: /門票收據/ })
      .getByText('拜觀料')
      .waitFor()
    await page.keyboard.press('Escape')
    await until('closed', async () => (await page.locator('.preview').count()) === 0)
  })

  await step('檔案刪掉後，格子說得出它已刪除；從垃圾桶救回來就恢復', async () => {
    const { page } = ann
    const { files } = await call<{ files: { id: string; name: string }[] }>(page, 'files.list', {
      projectId,
      limit: 100,
    })
    const picture = files.find((f) => f.name === '鳥居.png')
    await act('files.delete', { fileIds: [picture?.id] })
    await until(
      'told in both cells',
      async () =>
        (await page.locator('.db-file[data-gone]').count()) === 2 &&
        (await cellText(page, 2, '單據')).includes('已刪除'),
    )
    await shot(page, 'file-gone')
    await act('files.restore', { fileIds: [picture?.id] })
    await until('back', async () => (await page.locator('.db-file[data-gone]').count()) === 0)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
  })

  await step('手機、深色：點格子從底下選列，控制項夠大，畫面沒有東西超出去', async () => {
    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      const { page } = phone
      await page.goto(url(costs))
      await grid(page).waitFor()
      await (await cell(page, 3, '地點')).tap()
      await page.getByRole('option').first().waitFor()
      await page.getByRole('option', { name: /嵐山/ }).tap()
      await panel(page).locator('.db-held').getByText('嵐山').waitFor()
      await shot(page, 'mobile-relation')
      const small = await panel(page).evaluate((el) =>
        [...el.querySelectorAll('button, input:not([type=file]), [role=option]')]
          .map((x) => ({
            is: x.className,
            h: x.getBoundingClientRect().height,
            right: x.getBoundingClientRect().right,
          }))
          .filter((x) => x.h < 43.5 || x.right > window.innerWidth),
      )
      assert(small.length === 0, JSON.stringify(small))
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
    } finally {
      await phone.close()
    }
  })

  const month = await ann.page.evaluate(() => new Date().toLocaleDateString('sv').slice(0, 7))
  const on = (day: number) => `${month}-${String(day).padStart(2, '0')}`
  let trip = ''
  let stops: string[] = []
  const stop = async (i: number) => (await query(trip)).rows.find((r) => r.rowId === stops[i])?.cells ?? {}
  const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
  const addView = async (page: Page, type: string) => {
    await page.getByRole('button', { name: '新增檢視' }).click()
    await pick(page, type)
    await page.locator('.db-tab[aria-selected="true"]', { hasText: `${type}檢視` }).waitFor()
  }
  const drag = async (page: Page, from: Locator, dx: number, dy: number, at: 'middle' | 'end' = 'middle') => {
    const box = await from.boundingBox()
    assert(box, 'something to drag')
    const [x, y] = [at === 'end' ? box.x + box.width - 2 : box.x + Math.min(30, box.width / 2), box.y + box.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 })
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
  }

  await step('月曆：新增後照日期欄排好；拖到別天就改日期，時間留著；鍵盤也能改', async () => {
    const { page } = ann
    current = page
    trip = (await createNode('database', '行程')).id
    await act('database.change_schema', {
      nodeId: trip,
      ops: [
        { op: 'add', name: '到', type: 'date' },
        { op: 'add', name: '照片', type: 'file' },
      ],
    })
    stops = await write(
      trip,
      { 名稱: '搭新幹線', 日期: `${on(7)}T09:30`, 類別: '交通' },
      { 名稱: '清水寺', 日期: on(8), 到: on(10), 類別: '景點' },
      { 名稱: '嵐山竹林', 日期: on(9), 到: on(9), 類別: '景點' },
      { 名稱: '住町家', 日期: on(8), 到: on(13), 類別: '住宿' },
      { 名稱: '錦市場', 日期: on(8), 類別: '美食' },
      { 名稱: '抹茶', 日期: on(8), 類別: '美食' },
      { 名稱: '和服體驗', 日期: on(8), 類別: '景點' },
      { 名稱: '還沒決定' },
    )
    await page.goto(url(trip))
    await grid(page).waitFor()
    await addView(page, '月曆')
    const event = page.locator('.db-event', { hasText: '搭新幹線' })
    const cellOf = async (day: number) =>
      (await page.locator(`[data-day="${on(day)}"]`).boundingBox()) ?? { x: 0, y: 0 }
    await page.getByRole('button', { name: '1 列沒有日期' }).waitFor()
    const [a, b] = [await cellOf(7), await cellOf(17)]
    await event.first().waitFor()
    await drag(page, event, b.x - a.x, b.y - a.y)
    await page.locator(`[data-day="${on(17)}"][data-over]`).waitFor()
    await shot(page, 'calendar-drag')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    assert((await page.getByRole('dialog').count()) === 0, 'calling it off is not a click')
    await drag(page, event, b.x - a.x, b.y - a.y)
    await page.mouse.up()
    await page.locator(`[data-day="${on(17)}"]`, { hasText: '搭新幹線' }).waitFor()
    await saved(page)
    assert((await stop(0)).日期 === `${on(17)}T09:30`, JSON.stringify(await stop(0)))
    await event.focus()
    await page.keyboard.press('Shift+ArrowRight')
    await page.locator(`[data-day="${on(18)}"]`, { hasText: '搭新幹線' }).waitFor()
    assert(await event.evaluate((el) => el === document.activeElement), 'the focus goes along')
    await page.getByRole('status').getByText('「搭新幹線」改到').waitFor()
    await page.locator('.db-day-more').click()
    await page.locator('.db-row-list').getByText('抹茶').waitFor()
    await page.keyboard.press('Escape')
    await shot(page, 'calendar')
  })

  await step('在月曆的某一天新增一列：帶著那天的日期，一欄一欄往下填', async () => {
    const { page } = ann
    const day = page.locator(`[data-day="${on(22)}"]`)
    await day.hover()
    await day.getByRole('button', { name: /新增一列/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('回程')
    await page.keyboard.press('Tab')
    await until('on to the next column', async () => (await dialog.getByRole('textbox').inputValue()) === on(22))
    await shot(page, 'row-date')
    await page.keyboard.press('Escape')
    await dialog.getByRole('button', { name: '關閉' }).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await day.getByText('回程').waitFor()
    await saved(page)
    const { rows } = await query(trip)
    assert(
      rows.some((r) => r.cells.名稱 === '回程' && r.cells.日期 === on(22)),
      JSON.stringify(rows),
    )
  })

  await step('時間軸：拖整條改兩個日期，拖尾端只改結束', async () => {
    const { page } = ann
    await addView(page, '時間軸')
    await page.getByText('日', { exact: true }).click()
    const bar = page.locator('.db-bar', { hasText: '清水寺' })
    await page.locator('.db-line').first().waitFor()
    const go = page.getByRole('button', { name: /^捲到「清水寺」/ })
    if (await go.count()) await go.click()
    await drag(page, bar, 44 * 2, 0)
    await shot(page, 'timeline-drag')
    await page.mouse.up()
    await saved(page)
    await until('both dates', async () => (await stop(1)).日期 === on(10) && (await stop(1)).到 === on(12))
    await drag(page, bar, 44, 0, 'end')
    await page.mouse.up()
    await until('the end only', async () => (await stop(1)).日期 === on(10) && (await stop(1)).到 === on(13))
    assert((await page.getByRole('dialog').count()) === 0, 'a drag is not a click')
    await page.getByText('週', { exact: true }).click()
    await shot(page, 'timeline')
    await tab(page, '月曆檢視').click()
    await page.locator(`[data-day="${on(10)}"]`, { hasText: '清水寺' }).waitFor()
  })

  await step('圖庫：用檔案欄當封面；卡片點開看得到全部欄位，也能直接改', async () => {
    const { page } = ann
    const { files } = await call<{ files: { id: string; name: string }[] }>(page, 'files.list', {
      projectId,
      limit: 100,
    })
    const file = (name: string) => files.find((f) => f.name === name)?.id ?? ''
    await act('database.write_rows', {
      nodeId: trip,
      rows: [
        { rowId: stops[1], cells: { 照片: [file('鳥居.png')] } },
        { rowId: stops[4], cells: { 照片: [file('門票收據.txt')] } },
      ],
    })
    await addView(page, '圖庫')
    const card = page.locator('.db-card', { hasText: '清水寺' })
    await until('the picture', () =>
      card.locator('.db-cover img').evaluate((el) => (el as HTMLImageElement).naturalWidth > 0),
    )
    await shot(page, 'gallery')
    await card.click()
    const dialog = page.getByRole('dialog', { name: '清水寺' })
    await dialog.getByRole('button', { name: /類別/ }).click()
    await dialog.getByRole('option', { name: '住宿' }).click()
    await dialog.getByRole('button', { name: /類別.*住宿/ }).waitFor()
    await shot(page, 'row')
    await dialog.getByRole('button', { name: '關閉' }).click()
    await saved(page)
    assert((await stop(1)).類別 === '住宿', JSON.stringify(await stop(1)))
  })

  await step('兩個人：各看各的檢視，篩選各自獨立；正在看的被刪掉就回第一個，復原後又在', async () => {
    const { page } = ann
    await act('database.set_view', {
      nodeId: trip,
      viewId: 'view_table',
      config: { filters: [{ column: 'col_date', op: 'empty' }] },
    })
    const other = await open(browser, { state: await ann.context.storageState() })
    try {
      await other.page.goto(url(trip))
      await tab(other.page, '圖庫檢視').click()
      await tab(page, '表格').click()
      await until('the filter only here', async () => (await page.locator('.db-body .db-row').count()) === 1)
      assert((await other.page.locator('.db-card').count()) === 9, 'all of them on the cards')
      await tab(page, '圖庫檢視').click()
      await page.getByRole('button', { name: '「圖庫檢視」的設定' }).click()
      await page.getByRole('button', { name: '刪除檢視' }).click()
      await until(
        'back on the first view',
        async () => (await tab(page, '表格').getAttribute('aria-selected')) === 'true',
      )
      await until('there as well', async () => (await tab(other.page, '圖庫檢視').count()) === 0)
      await grid(other.page).waitFor()
      await page.locator('.toast').getByRole('button', { name: '復原' }).click()
      await tab(page, '圖庫檢視').waitFor()
      await tab(other.page, '圖庫檢視').waitFor()
      await page.reload()
      await tab(page, '圖庫檢視').click()
      await page.reload()
      await until(
        'the view last looked at',
        async () => (await tab(page, '圖庫檢視').getAttribute('aria-selected')) === 'true',
      )
    } finally {
      await other.close()
    }
    current = page
    await dismissToasts(page)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
  })

  await step('選多格：Shift 加方向鍵或拖曳，複製貼上照原樣，單選和日期都在；⌘Z 一步復原', async () => {
    current = ann.page
    const { page } = ann
    await ann.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
    await act('database.set_view', { nodeId: trip, viewId: 'view_table', config: { filters: [] } })
    await tab(page, '表格').click()
    await grid(page).waitFor()
    await until('every row', async () => (await page.locator('.db-body .db-row').count()) === 9)
    const from = await cell(page, 1, '名稱')
    await from.focus()
    for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(`Shift+${key}`)
    await page.getByText('已選 2 列、3 欄').waitFor()
    assert((await page.locator('.db-cell[aria-selected="true"]').count()) === 6, 'six cells')
    assert((await focusedAt(page)) === '1|名稱', 'the focus stays where it began')
    await page.keyboard.press('ControlOrMeta+c')
    const plain = await page.evaluate(() => navigator.clipboard.readText())
    assert(plain.split('\n').length === 2 && plain.startsWith('搭新幹線\t'), `copied ${JSON.stringify(plain)}`)
    const before = JSON.stringify((await query(trip)).rows)
    await (await cell(page, 8, '名稱')).focus()
    await page.keyboard.press('ControlOrMeta+v')
    await page.locator('.toast').getByText('已貼上 6 格').waitFor()
    await saved(page)
    const { rows } = await query(trip)
    for (const [a, b] of [
      [0, 7],
      [1, 8],
    ] as const) {
      for (const c of ['名稱', '日期', '類別'])
        assert(rows[a]?.cells[c] === rows[b]?.cells[c], `${c} of ${b}: ${JSON.stringify(rows[b])}`)
    }
    await page.keyboard.press('ControlOrMeta+z')
    await page.locator('.toast').getByText('已復原「貼上」').waitFor()
    assert(JSON.stringify((await query(trip)).rows) === before, 'all of it back at once')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await page.locator('.toast').getByText('已重做「貼上」').waitFor()
    await page.keyboard.press('ControlOrMeta+z')
    await until('undone again', async () => JSON.stringify((await query(trip)).rows) === before)
    await dismissToasts(page)

    // Dragging over cells selects them; pressing Delete empties what is selected.
    const start = await (await cell(page, 2, '日期')).boundingBox()
    const end = await (await cell(page, 5, '類別')).boundingBox()
    assert(start && end, 'cells to drag over')
    await page.mouse.move(start.x + 20, start.y + 12)
    await page.mouse.down()
    await page.mouse.move(end.x + 30, end.y + 12, { steps: 6 })
    await shot(page, 'range')
    await page.mouse.up()
    await page.getByText('已選 4 列、2 欄').waitFor()
    assert((await panel(page).count()) === 0, 'letting go opens nothing')
    await page.keyboard.press('Delete')
    await saved(page)
    assert(
      (await query(trip)).rows.slice(1, 5).every((r) => !('日期' in r.cells) && !('類別' in r.cells)),
      'emptied',
    )
    await page.getByRole('button', { name: '復原', exact: true }).first().click()
    await until('back', async () => JSON.stringify((await query(trip)).rows) === before)
  })

  await step('從 Excel 貼上：依欄位轉換，多的列自動新增，轉不了的列出來，缺的選項可以一次補上', async () => {
    const { page } = ann
    await dismissToasts(page)
    await page.evaluate(() =>
      navigator.clipboard.writeText('伏見稻荷\t2027/1/3\t景點\r\n"鴨川\n散步"\t下週\t散步\r\n祇園\t1/5\t美食\r\n'),
    )
    await (await cell(page, 9, '名稱')).focus()
    await page.keyboard.press('ControlOrMeta+v')
    const dialog = page.getByRole('dialog', { name: '2 格沒有貼上' })
    await dialog.getByText('下週').waitFor()
    await dialog.getByText('沒有這個選項').waitFor()
    await shot(page, 'missed')
    await dialog.getByRole('button', { name: '新增 1 個選項再填入' }).click()
    await page.getByRole('dialog', { name: '1 格沒有貼上' }).waitFor()
    await page.getByRole('dialog').getByRole('button', { name: '關閉' }).click()
    await saved(page)
    const { rows, total } = await query(trip)
    assert(total === 11, `${total} rows`)
    const [, , last] = rows.slice(8)
    assert(rows[9]?.cells.名稱 === '鴨川\n散步' && rows[9]?.cells.類別 === '散步', JSON.stringify(rows[9]))
    assert(last?.cells.類別 === '美食' && String(last?.cells.日期).endsWith('-01-05'), JSON.stringify(last))
    for (let i = 0; i < 2; i++) await page.keyboard.press('ControlOrMeta+z')
    await until('as it was', async () => (await query(trip)).total === 9)
  })

  await step('和試算表互貼：複製過去成為格子，複製回來關聯和檔案用名稱對上，同名的列出來', async () => {
    const { page } = ann
    await page.goto(url(costs))
    await grid(page).waitFor()
    await (await cell(page, 1, '名稱')).focus()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    const sheet = (await createNode('sheet', '對帳')).id
    await page.goto(url(sheet))
    await page.waitForFunction(
      () =>
        window.ainaSheet?.settled === true &&
        !document.querySelector('.sheet-overlay') &&
        document.getElementById('__editor___INTERNAL_EDITOR__DOCS_NORMAL') !== null &&
        [...document.querySelectorAll('.sheet-host canvas')].some((c) => c.clientWidth > 200 && c.clientHeight > 200),
    )
    const at = await page.evaluate(() => {
      const cell = window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange('A1').getCellRect()
      const canvas = [...document.querySelectorAll('.sheet-host canvas')].sort(
        (a, b) => b.clientWidth - a.clientWidth,
      )[0]
      const c = canvas?.getBoundingClientRect()
      if (!cell || !c) throw new Error('no sheet on the page')
      return { x: c.left + cell.left + cell.width / 2, y: c.top + cell.top + cell.height / 2 }
    })
    await page.mouse.click(at.x, at.y)
    await page.keyboard.press('ControlOrMeta+v')
    const read = () =>
      call<{ values: unknown[][] }>(page, 'sheet.read', { projectId, nodeId: sheet, tab: '工作表1', range: 'A1:D3' })
    await until('the cells in the sheet', async () => (await read()).values[0]?.[0] === '門票')
    await shot(page, 'in-sheet')
    await page.keyboard.press('ControlOrMeta+c')
    // The sheet writes the clipboard a moment later; until then it holds what the table put there.
    await until('the copy of the sheet', () =>
      page
        .evaluate(async () => {
          const [item] = await navigator.clipboard.read()
          const html = item?.types.includes('text/html') ? await (await item.getType('text/html')).text() : ''
          return html.includes('門票') && !html.includes('mso-number-format')
        })
        .catch(() => false),
    )
    await page.goto(url(costs))
    await grid(page).waitFor()
    await page.locator('.db-foot [aria-colindex="2"]').focus()
    await page.keyboard.press('ControlOrMeta+v')
    const missed = page.getByRole('dialog', { name: '2 格沒有貼上' })
    await missed.getByText('有好幾個同名').first().waitFor()
    await missed.getByRole('button', { name: '關閉' }).click()
    await saved(page)
    const { rows } = await query(costs)
    const cells = rows.map((r) => JSON.stringify(r.cells))
    assert(cells.length === 8, `${cells.length} rows`)
    assert(cells[1]?.includes('錦市場 (row_') && cells[1]?.includes('鳥居.png (fl_'), `linked before: ${cells[1]}`)
    assert(cells[5] === cells[1] && cells[6] === cells[2], `the rows that came back: ${cells.slice(4).join()}`)
    assert(rows[4]?.cells.單據 !== undefined && rows[4]?.cells.地點 === undefined, `one of two names: ${cells[4]}`)
  })

  await step('對方後來改過：⌘Z 說明不能復原，什麼都不動；更早的還是能復原', async () => {
    const { page } = ann
    await page.goto(url(trip))
    await tab(page, '表格').click()
    await grid(page).waitFor()
    const type = async (row: number, words: string) => {
      await (await cell(page, row, '名稱')).click()
      await page.locator('.db-cell textarea, .db-cell input').first().fill(words)
      await page.keyboard.press('Enter')
      await saved(page)
    }
    await type(4, '住町家兩晚')
    await type(3, '嵐山')
    // Another tab of the same person stands for anyone else: what counts is that it was changed since.
    await act('database.write_rows', { nodeId: trip, rows: [{ rowId: stops[2], cells: { 名稱: '嵐山小火車' } }] })
    await until('shown here', async () => (await cellText(page, 3, '名稱')) === '嵐山小火車')
    await page.keyboard.press('ControlOrMeta+z')
    await page.locator('.toast').getByText('「修改」不能復原').waitFor()
    await shot(page, 'refused')
    assert((await stop(2)).名稱 === '嵐山小火車', 'left alone')
    await page.keyboard.press('ControlOrMeta+z')
    await until('the one before', async () => (await stop(3)).名稱 === '住町家')
    await dismissToasts(page)
  })

  await step('手機：從列的選單複製整列，再貼到別的地方；按鈕就能復原', async () => {
    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      const { page } = phone
      await phone.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
      await page.goto(url(trip))
      await tab(page, '表格').tap()
      await grid(page).waitFor()
      await page.locator('.db-body [aria-rowindex="2"] .db-gutter').tap()
      await pick(page, '複製這一列')
      await page.locator('.toast').getByText('已複製這一列').waitFor()
      await page.locator('.db-body [aria-rowindex="8"] .db-gutter').tap()
      await pick(page, '從這一列開始貼上…')
      const box = page.getByRole('dialog', { name: '貼上' }).getByRole('textbox')
      await box.focus()
      await shot(page, 'mobile-paste')
      await page.keyboard.press('ControlOrMeta+v')
      await until('pasted', async () => (await query(trip)).rows[6]?.cells.名稱 === '搭新幹線')
      await shot(page, 'mobile-pasted')
      await dismissToasts(page)
      await page.locator('.db-undo').tap()
      await until('undone', async () => (await query(trip)).rows[6]?.cells.名稱 !== '搭新幹線')
      const undo = await page.locator('.db-undo').boundingBox()
      assert((undo?.width ?? 0) >= 44 && (undo?.height ?? 0) >= 44, `big enough: ${JSON.stringify(undo)}`)
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
    } finally {
      await phone.close()
    }
  })

  await step('手機、深色：月曆點日子看當天，時間軸和圖庫都看得完整', async () => {
    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      const { page } = phone
      await page.goto(url(trip))
      await tab(page, '月曆檢視').tap()
      await page.locator(`[data-day="${on(8)}"]`).tap()
      await page.locator('.db-agenda').getByText('住町家').waitFor()
      await shot(page, 'mobile-calendar')
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      assert(await wide(), 'nothing sticks out')
      await tab(page, '時間軸檢視').tap()
      await page.locator('.db-bar').first().waitFor()
      await shot(page, 'mobile-timeline')
      assert(await wide(), 'nothing sticks out')
      await tab(page, '圖庫檢視').tap()
      await page.locator('.db-card img').waitFor()
      await shot(page, 'mobile-gallery')
      await page.locator('.db-card', { hasText: '清水寺' }).tap()
      await page.getByRole('dialog').getByRole('button', { name: /^名稱/ }).tap()
      await shot(page, 'mobile-row')
      const bad = await checkIconsOpaque(page)
      assert(bad.length === 0, bad.join('; '))
    } finally {
      await phone.close()
    }
  })

  await step('時間軸：結束比開始早的列說得出來，移動後結束日期還在', async () => {
    const { page } = ann
    const plan = (await createNode('database', '退房')).id
    await act('database.change_schema', { nodeId: plan, ops: [{ op: 'add', name: '到', type: 'date' }] })
    await write(plan, { 名稱: '寫反了', 日期: on(12), 到: `${on(9)}T18:00` })
    const dates = async () => {
      const { 日期, 到 } = (await query(plan)).rows[0]?.cells ?? {}
      return `${日期} ${到}`
    }
    await page.goto(url(plan))
    await grid(page).waitFor()
    await addView(page, '時間軸')
    await page.getByText('日', { exact: true }).click()
    const bar = page.getByRole('button', { name: /^寫反了，.*比開始還早/ })
    await page.locator('.db-line').first().waitFor()
    const go = page.getByRole('button', { name: /^捲到「寫反了」/ })
    if (await go.count()) await go.click()
    await drag(page, bar, 44 * 2, 0)
    await page.mouse.up()
    await until('moved', async () => (await dates()) === `${on(14)} ${on(9)}T18:00`)
    await bar.focus()
    await page.keyboard.press('Shift+ArrowRight')
    await until('moved again', async () => (await dates()) === `${on(15)} ${on(9)}T18:00`)
    await saved(page)
    await shot(page, 'timeline-slip')
    await page.keyboard.press('Shift+Alt+ArrowRight')
    await until('an end again', async () => (await dates()) === `${on(15)} ${on(16)}T18:00`)
    await saved(page)
  })

  await step('很多列連到同一列：格子說總數，打開可以一直往下列完', async () => {
    const { page } = ann
    const [town, days] = [(await createNode('database', '城市')).id, (await createNode('database', '日子')).id]
    await act('database.change_schema', {
      nodeId: days,
      ops: [{ op: 'add', name: '在', type: 'relation', database: town }],
    })
    const [kyoto] = await write(town, { 名稱: '京都' })
    await write(days, ...Array.from({ length: 700 }, (_, i) => ({ 名稱: `第 ${i + 1} 天`, 在: [kyoto] })))
    await page.goto(url(town))
    await grid(page).waitFor()
    await until('how many', async () => (await cellText(page, 1, '日子・在')).startsWith('700 列第 1 天'))
    assert((await (await cell(page, 1, '日子・在')).locator('.db-row-chip').count()) === 20, 'no more than it can show')
    await openPanel(page, 1, '日子・在')
    await panel(page).getByText('共 700 列，先列出 100 列').waitFor()
    await shot(page, 'many')
    const more = panel(page).getByRole('button', { name: '再列出一些' })
    await more.focus()
    await page.keyboard.press('Enter')
    await panel(page).getByText('先列出 600 列').waitFor()
    await until('on to the new ones', async () =>
      page.evaluate(() => document.activeElement?.textContent?.includes('第 101 天') ?? false),
    )
    await more.click()
    await until('all of them', async () => (await panel(page).locator('.db-held > li').count()) === 700)
    assert((await more.count()) === 0, 'nothing more to list')
    await page.keyboard.press('Escape')
  })

  await step('一格最多 200 個：選第 201 列、一次上傳 201 個檔案都先擋下來，直接說原因', async () => {
    const { page } = ann
    const [many, one] = [(await createNode('database', '候選')).id, (await createNode('database', '清單')).id]
    await act('database.change_schema', {
      nodeId: one,
      ops: [
        { op: 'add', name: '挑', type: 'relation', database: many },
        { op: 'add', name: '附件', type: 'file' },
      ],
    })
    const all = await write(many, ...Array.from({ length: 201 }, (_, i) => ({ 名稱: `店 ${i + 1}` })))
    await write(one, { 名稱: '想去', 挑: all.slice(0, 200) })
    await page.goto(url(one))
    await grid(page).waitFor()
    await openPanel(page, 1, '挑')
    await panel(page).getByRole('combobox').fill('店 201')
    await page.getByRole('option', { name: '店 201' }).click()
    await page.locator('.toast').getByText('一格最多 200 個').waitFor()
    await page.keyboard.press('Escape')
    await dismissToasts(page)
    const held = async () => (await call<{ total: number }>(page, 'files.list', { projectId, limit: 1 })).total
    const before = await held()
    await openPanel(page, 1, '附件')
    await panel(page)
      .locator('input[type=file]')
      .setInputFiles(
        Array.from({ length: 201 }, (_, i) => ({
          name: `${i}.txt`,
          mimeType: 'text/plain',
          buffer: Buffer.from(String(i)),
        })),
      )
    await page.locator('.toast').getByText('一格最多 200 個').waitFor()
    await shot(page, 'too-many')
    assert((await held()) === before, 'nothing went up')
    await dismissToasts(page)
  })

  await step('匯出：上次看的檢視被別人刪掉後，改用第一個檢視', async () => {
    const { page } = ann
    const { id, title } = { ...(await createNode('database', '會員')), title: '會員' }
    await write(id, { 名稱: '小安' })
    await page.goto(url(id))
    await grid(page).waitFor()
    await addView(page, '圖庫')
    await until('remembered', () => page.evaluate((k) => localStorage.getItem(k) !== null, `aina-view-${id}`))
    const { views } = await call<{ views: { id: string; type: string }[] }>(page, 'database.rows', {
      projectId,
      nodeId: id,
    })
    await page.goto(url(costs))
    await grid(page).waitFor()
    await act('database.change_view', { nodeId: id, change: { op: 'delete', viewId: views[1]?.id } })
    const row = page.getByRole('treeitem', { name: title })
    await row.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '匯出…' }).click()
    const dialog = page.getByRole('dialog', { name: `匯出「${title}」` })
    await dialog.getByRole('radio', { name: /CSV/ }).check()
    await dialog.getByRole('radio', { name: /目前的檢視/ }).check()
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '下載', exact: true }).click()
    assert((await download).suggestedFilename().startsWith(title), 'a file came')
  })

  await step('資料庫滿了：貼不進去的說得出來、可以帶走，後面的修改照常存，⌘Z 直接丟掉', async () => {
    const { page } = ann
    const full = (await createNode('database', '書摘')).id
    const words = '一'.repeat(19_990)
    await write(full, { 名稱: '第一章' })
    for (let i = 0; i < 4; i++) await write(full, ...Array.from({ length: 249 }, () => ({ 名稱: words })))
    await page.goto(url(full))
    await grid(page).waitFor()
    await page.locator('.db-foot [aria-colindex="2"]').focus()
    await page.evaluate(
      (text) => navigator.clipboard.writeText(text),
      Array.from({ length: 12 }, (_, i) => `${i}${words}`).join('\n'),
    )
    await page.keyboard.press('ControlOrMeta+v')
    const card = page.locator('.db-clash', { hasText: '「貼上」沒有存到：12 格' })
    await card.getByText('2,000 萬字').waitFor({ timeout: 20000 })
    await dismissToasts(page)
    await (await cell(page, 1, '名稱')).click()
    await page.locator('.db-cell textarea, .db-cell input').first().fill('序章')
    await page.keyboard.press('Enter')
    await until('what came after it saved', async () => (await query(full)).rows[0]?.cells.名稱 === '序章', 20000)
    await card.getByRole('button', { name: '複製沒存到的內容' }).click()
    await card.getByRole('status').getByText('已複製').waitFor()
    const kept = await page.evaluate(() => navigator.clipboard.readText())
    assert(kept.split('\n').length === 12 && kept.startsWith('0一'), kept.slice(0, 40))
    await shot(page, 'not-saved')
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'mobile-not-saved')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out')
    await page.setViewportSize({ width: 1280, height: 860 })
    await page.emulateMedia({ colorScheme: 'light' })
    await (await cell(page, 1, '名稱')).focus()
    await page.keyboard.press('ControlOrMeta+z')
    await until('the edit undone', async () => (await query(full)).rows[0]?.cells.名稱 === '第一章', 20000)
    await page.keyboard.press('ControlOrMeta+z')
    await page.locator('.toast').getByText('已丟掉沒存到的「貼上」').waitFor()
    await card.waitFor({ state: 'detached' })
    await saved(page)
    assert((await query(full)).total === 997, 'none of it was there')
  })

  await step('加號加的是同一份資料的檢視，名字看得出來；要第二個資料庫就在同一個選單，放在同一層', async () => {
    const { page } = ann
    current = page
    const home = (await createNode('doc', '出差')).id
    const under = await act<{ id: string }>('tree.create_node', { parentId: home, kind: 'database', title: '報帳' })
    await write(under.id, { 名稱: '車票' })
    await page.goto(url(under.id))
    await grid(page).waitFor()
    const plus = page.getByRole('button', { name: '新增檢視' })
    await plus.click()
    await page.getByRole('menu').getByText('同一份資料，另一種看法').waitFor()
    await shot(page, 'add-view')
    await pick(page, '表格')
    await tab(page, '表格檢視 2').waitFor()
    await until('the same rows', async () => (await cellText(page, 1, '名稱')) === '車票')
    await plus.click()
    await pick(page, '月曆')
    await tab(page, '月曆檢視').waitFor()

    await plus.click()
    await pick(page, '新增另一個資料庫')
    const title = page.getByRole('textbox', { name: '名稱', exact: true })
    await title.waitFor()
    await until('ready to name', () => title.evaluate((el) => el === document.activeElement))
    await title.fill('住宿')
    await title.press('Enter')
    await page.getByRole('heading', { name: '住宿' }).waitFor()
    await grid(page).waitFor()
    assert((await page.getByRole('tab').allTextContents()).join() === '表格', 'one view of its own')
    const made = page.url().split('/n/')[1] ?? ''
    assert(made !== under.id && (await query(made)).total === 0, 'data of its own')
    const { tree } = await call<{ tree: { id: string; parentId: string | null }[] }>(page, 'projects.get', {
      projectId,
    })
    assert(tree.find((n) => n.id === made)?.parentId === home, 'beside the one it was made from')
    assert((await query(under.id)).total === 1, 'the first one is as it was')

    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      await phone.page.goto(url(under.id))
      await phone.page.getByRole('button', { name: '新增檢視' }).tap()
      await phone.page.getByText('同一份資料，另一種看法').waitFor()
      await shot(phone.page, 'mobile-add-view')
      const bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, bad.join('; '))
    } finally {
      await phone.close()
    }
  })

  await mcp?.close()
  await browser.close()
} finally {
  server.proc.kill()
  rmSync(dataDir, { recursive: true, force: true })
}
const okCount = steps.filter((s) => s.ok).length
console.log(
  `\ndatabase-2: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected`,
)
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
