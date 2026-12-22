/**
 * Databases that know of one another, in headless Chromium against a real server. A column links costs
 * to sights: found by typing, followed to the row, seen from the other side, gone with a deleted row and
 * back with it. Files go into a cell from the disk, the library and by dropping them there, and open in
 * the preview; a deleted one says so. The same rows on a calendar, a timeline and a wall of cards, each
 * with its own filter; dragging, or the keyboard, changes the dates; two people have one view each open.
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

/** Statuses the app gets on purpose: a conflict on save, a project one was removed from, a save after someone else logged in, a request while offline or cut off here. */
const EXPECTED =
  /Failed to load resource: (the server responded with a status of (401|404|409)|net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED)/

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

async function dismissToasts(page: Page) {
  for (const close of await page.locator('.toast button').all()) await close.click().catch(() => {})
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
    await page.locator('.db-tab[aria-selected="true"]', { hasText: type }).waitFor()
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
    await tab(page, '月曆').click()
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
      await tab(other.page, '圖庫').click()
      await tab(page, '表格').click()
      await until('the filter only here', async () => (await page.locator('.db-body .db-row').count()) === 1)
      assert((await other.page.locator('.db-card').count()) === 9, 'all of them on the cards')
      await tab(page, '圖庫').click()
      await page.getByRole('button', { name: '「圖庫」的設定' }).click()
      await page.getByRole('button', { name: '刪除檢視' }).click()
      await until(
        'back on the first view',
        async () => (await tab(page, '表格').getAttribute('aria-selected')) === 'true',
      )
      await until('there as well', async () => (await tab(other.page, '圖庫').count()) === 0)
      await grid(other.page).waitFor()
      await page.locator('.toast').getByRole('button', { name: '復原' }).click()
      await tab(page, '圖庫').waitFor()
      await tab(other.page, '圖庫').waitFor()
      await page.reload()
      await tab(page, '圖庫').click()
      await page.reload()
      await until(
        'the view last looked at',
        async () => (await tab(page, '圖庫').getAttribute('aria-selected')) === 'true',
      )
    } finally {
      await other.close()
    }
    current = page
    await dismissToasts(page)
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
  })

  await step('手機、深色：月曆點日子看當天，時間軸和圖庫都看得完整', async () => {
    const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
    try {
      const { page } = phone
      await page.goto(url(trip))
      await tab(page, '月曆').tap()
      await page.locator(`[data-day="${on(8)}"]`).tap()
      await page.locator('.db-agenda').getByText('住町家').waitFor()
      await shot(page, 'mobile-calendar')
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      assert(await wide(), 'nothing sticks out')
      await tab(page, '時間軸').tap()
      await page.locator('.db-bar').first().waitFor()
      await shot(page, 'mobile-timeline')
      assert(await wide(), 'nothing sticks out')
      await tab(page, '圖庫').tap()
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
