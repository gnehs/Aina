/**
 * Databases in headless Chromium against a real server, with a real MCP client. 小安 fills in a list of
 * sights with the keyboard, the mouse and an input method (CDP composition events), adds columns of every
 * type, sorts, filters and sums. An agent queries, writes and is told how to fix its mistakes. Changing a
 * type says first how many cells it touches, and undo brings them back. Two browsers edit one row: both
 * cells stay, and for one same cell the later person sees both versions. Offline edits wait. The command
 * palette finds a row and jumps to it. 小明, who may only read, sees all of a cell; he is given the right
 * to edit, and removed while typing, and can still copy what was not saved. A phone-width, dark table.
 * Also measured: opening, scrolling, editing and sorting 10,000 rows.
 *
 * Screenshots go to web/out/database/, the chosen ones to docs/decisions/assets/database-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   bun run --cwd web verify     build, then check (runs last)
 *   VERIFY_PORT=4000 bun scripts/verify-database.ts    when the default port is taken
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Browser, BrowserContext, Locator, Page } from 'playwright'
import {
  assert,
  type Viewer as BaseViewer,
  call,
  calm,
  checkIconsOpaque,
  connect,
  createScript,
  dismissToasts,
  lookAgain,
  tool as outcome,
  readAgain,
  removeSamples,
  signUp,
  startWorkspace,
  takePicture,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3940)
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'

const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-3' }

const {
  out: OUT,
  track,
  open: openViewer,
  measured,
  finish,
} = createScript({
  name: 'database',
  // Statuses the app gets on purpose: a conflict on save, a project one was removed from, a save after someone else logged in, a request while offline or cut off here.
  expected:
    /Failed to load resource: (the server responded with a status of (401|404|409)|net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED)/,
  pictures: {
    table: 'database-table',
    filter: 'database-filter',
    retype: 'database-retype',
    history: 'database-history',
    conflict: 'database-conflict',
    offline: 'database-offline',
    search: 'database-search',
    stranded: 'database-stranded',
    'mobile-dark': 'database-mobile-dark',
    'mobile-edit': 'database-mobile-edit',
    'ten-thousand': 'database-ten-thousand',
  },
})
const MCP_LOG = join(OUT, 'mcp.log')

type Viewer = BaseViewer & { close: () => Promise<void> }
async function open(
  browser: Browser,
  opts: {
    scheme?: 'light' | 'dark'
    mobile?: boolean
    state?: Awaited<ReturnType<BrowserContext['storageState']>>
  } = {},
): Promise<Viewer> {
  const viewer = await openViewer(browser, {
    mobile: opts.mobile,
    dark: opts.scheme === 'dark',
    state: opts.state,
    screen: opts.mobile ? {} : { viewport: { width: 1280, height: 860 } },
  })
  viewer.page.setDefaultTimeout(8000)
  return { ...viewer, close: () => viewer.context.close() }
}

const shot = (page: Page, name: string) => takePicture(page, join(OUT, `${name}.png`), 600)

/** 「小安把你加進了…」, when it is there. */
const dismissNotice = (page: Page) =>
  page
    .locator('.aina-toast', { hasText: '把你加進了' })
    .locator('.aina-icon-button')
    .click({ timeout: 1000 })
    .catch(() => {})

function logMcp(label: string, value: unknown) {
  appendFileSync(MCP_LOG, `## ${label}\n${JSON.stringify(value, null, 2)}\n\n`)
}

async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const out = await outcome<T>(client, name, args)
  logMcp(`callTool ${name} ${JSON.stringify(args)}`, out)
  if (!out.ok) throw new Error(`${name}: ${JSON.stringify(out.error)}`)
  return out.value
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
const editor = (page: Page) => page.locator('.db-input textarea')
const panel = (page: Page) => page.locator('.db-editor')
const saved = (page: Page) => page.locator('.save-status [data-state="saved"]').waitFor({ timeout: 10000 })
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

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

type Step = ReturnType<typeof track>

/** A row of steps with a server, a browser and 小安 to itself. `at` is the table they are about, once there is one. */
async function desk(port: number) {
  const step = track()
  const { base: BASE, setup, browser } = await startWorkspace(port)
  const ann = await open(browser)
  const at = { projectId: '', tableId: '', tableUrl: '' }
  const basis = async () => (await call<{ basis: number }>(ann.page, 'projects.get', { projectId: at.projectId })).basis
  const query = (more: Record<string, unknown> = {}) =>
    call<Queried>(ann.page, 'database.query', { projectId: at.projectId, nodeId: at.tableId, ...more })
  const createNode = async (kind: string, title: string) =>
    call<{ id: string }>(ann.page, 'tree.create_node', {
      projectId: at.projectId,
      basis: await basis(),
      parentId: null,
      kind,
      title,
    })
  const begin = async () => {
    await signUp(ann.page, setup)
    at.projectId = (await call<{ id: string }>(ann.page, 'projects.create', { name: PROJECT })).id
    at.tableId = (await createNode('database', '景點清單')).id
    at.tableUrl = `${BASE}/p/${at.projectId}/n/${at.tableId}`
  }
  /** The list of sights as the steps of `filledIn` leave it, for those that only go on from there. */
  const sights = async () => {
    await begin()
    const to = { projectId: at.projectId, nodeId: at.tableId }
    const columns = { 預算: 'number', 去過: 'bool', 標籤: 'multi', 官網: 'url' }
    await call(ann.page, 'database.change_schema', {
      ...to,
      basis: await basis(),
      ops: Object.entries(columns).map(([name, type]) => ({ op: 'add', name, type })),
    })
    await call(ann.page, 'database.write_rows', {
      ...to,
      basis: await basis(),
      addOptions: true,
      rows: [
        ['伏見稻荷大社', '2026-04-01', '景點', 1200, ['神社', '免費'], true, 'https://inari.jp/'],
        ['錦市場', '2026-04-01', '美食', 2800, ['免費入場']],
        ['清水寺', '2026-04-02', '景點', 500, ['世界遺產']],
        ['二條城', '2026-04-02', '景點', 1300, ['世界遺產']],
        ['嵐山竹林', '2026-04-03', '景點', 0, ['免費']],
        ['京都站到嵐山', '2026-04-03T09:30', '交通', 240],
        ['鴨川夜散步', '2026-04-04', '散步', 0, ['免費']],
      ].map(([名稱, 日期, 類別, 預算, 標籤, 去過, 官網]) => ({ cells: { 名稱, 日期, 類別, 預算, 標籤, 去過, 官網 } })),
    })
    await ann.page.goto(at.tableUrl)
    await grid(ann.page).getByText('鴨川夜散步').waitFor()
  }
  const joinAgent = async () => {
    const agent = await call<{ id: string }>(ann.page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(ann.page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    return connect(issued.mcpUrl, issued.token)
  }
  return { step, BASE, browser, ann, at, query, createNode, begin, sights, joinAgent }
}

/** 小安 fills in the table by hand; the agent joins in. */
async function filledIn(port: number) {
  const { step, BASE, browser, ann, at, query, begin, joinAgent } = await desk(port)
  await step(ann.page, '小安建立帳號、專案和一個資料庫，打開就是一張有欄位的表', async () => {
    const { page } = ann
    await begin()
    await page.goto(at.tableUrl)
    await grid(page).waitFor()
    for (const name of ['名稱', '日期', '類別']) await header(page, name).waitFor()
    await page.getByText('還沒有資料，從第一列開始吧。').waitFor()
    await shot(page, 'empty')
  })
  const { projectId, tableId, tableUrl } = at

  await step(ann.page, '新增列後直接打字；Tab 一格一格往下填，日期選日曆，類別就地新增選項', async () => {
    const { page } = ann
    await page.locator('.db-foot', { hasText: '共 0 列' }).locator('.db-add-row').click()
    await editor(page).waitFor()
    await page.keyboard.type('伏見稻荷大社')
    await page.keyboard.press('Tab')
    await panel(page).getByLabel('日期', { exact: true }).fill('2026-04-01')
    await shot(page, 'date')
    await page.keyboard.press('Enter')
    await until('the date in the cell', async () => (await cellText(page, 1, '日期')) === '2026/4/1 週三')
    await until('focus back on the cell', async () => (await focusedAt(page)) === '1|日期')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await panel(page).getByRole('combobox').fill('景點')
    await page.getByRole('option', { name: '新增「景點」' }).waitFor()
    await shot(page, 'select')
    await page.keyboard.press('Enter')
    await until('the option in the cell', async () => (await cellText(page, 1, '類別')) === '景點')
    await saved(page)
    const [row] = (await query()).rows
    assert(
      JSON.stringify(row?.cells) === JSON.stringify({ 名稱: '伏見稻荷大社', 日期: '2026-04-01', 類別: '景點' }),
      `the server has the row: ${JSON.stringify(row)}`,
    )
  })
  await step(ann.page, '新增欄位：預算（數字）、去過（勾選）、標籤（多選）、網址，各用各的編輯方式', async () => {
    const { page } = ann
    for (const [name, type] of [
      ['預算', '數字'],
      ['去過', '勾選'],
      ['標籤', '多選'],
      ['官網', '網址'],
    ] as const) {
      await page.getByRole('columnheader', { name: '新增欄位' }).click()
      await page.getByLabel('名稱', { exact: true }).fill(name)
      await page.locator('.db-type', { hasText: type }).click()
      if (name === '預算') await shot(page, 'new-column')
      await page.keyboard.press('Enter')
      await header(page, name).waitFor()
    }
    await (await cell(page, 1, '預算')).click()
    await page.keyboard.type('一千')
    await page.keyboard.press('Enter')
    await page.getByRole('alert').getByText('請只輸入數字').waitFor()
    await page.keyboard.press(`${mod}+A`)
    await page.keyboard.type('1,200')
    await page.keyboard.press('Tab')
    await until('the number', async () => (await cellText(page, 1, '預算')) === '1,200')
    await until('focus on the checkbox', async () => (await focusedAt(page)) === '1|去過')
    await page.keyboard.press('Space')
    await until('checked', async () => (await cellText(page, 1, '去過')) === '已勾選')
    await (await cell(page, 1, '標籤')).click()
    for (const tag of ['神社', '免費']) {
      await panel(page).getByRole('combobox').fill(tag)
      await page.getByRole('option', { name: `新增「${tag}」` }).click()
      await panel(page).locator('.db-picked').getByText(tag).waitFor()
    }
    await shot(page, 'multi')
    await page.keyboard.press('Tab')
    await editor(page).waitFor()
    await page.keyboard.type('inari.jp/')
    await page.keyboard.press('Enter')
    await until('the address', async () => (await cellText(page, 1, '官網')).startsWith('inari.jp'))
    const link = (await cell(page, 1, '官網')).getByRole('link')
    assert((await link.getAttribute('href')) === 'https://inari.jp/', 'the address opens')
    assert((await link.getAttribute('rel')) === 'noopener noreferrer', 'without handing this page over')
    await saved(page)
    const [row] = (await query()).rows
    const want = { 名稱: '伏見稻荷大社', 日期: '2026-04-01', 類別: '景點', 預算: 1200, 去過: true }
    const got = JSON.stringify({ ...row?.cells })
    assert(got === JSON.stringify({ ...want, 標籤: ['神社', '免費'], 官網: 'https://inari.jp/' }), got)
  })

  await step(ann.page, '真的 MCP 客戶端查和寫：網頁自己出現新的列，錯誤說得出怎麼修', async () => {
    const { page } = ann
    const mcp = await joinAgent()
    const names = (await mcp.listTools()).tools.map((t) => t.name)
    for (const n of ['query_table', 'list_tables', 'query_sql', 'write_rows', 'change_schema'])
      assert(names.includes(n), `tool ${n} is listed`)
    const at = { projectId, nodeId: tableId }
    const read = await tool<Queried>(mcp, 'query_table', at)
    assert(read.rows[0]?.cells.類別 === '景點' && read.columns.length === 7, 'the agent reads names, not ids')
    const { databases } = await tool<{ databases: { tables: { table: string; sql: string; rows: number }[] }[] }>(
      ...([mcp, 'list_tables', { projectId }] as const),
    )
    const tables = databases.flatMap((d) => d.tables)
    assert(tables.length === 1 && tables[0]?.rows === read.total, `the database is a table: ${JSON.stringify(tables)}`)
    const counted = await tool<{ rows: unknown[][] }>(mcp, 'query_sql', {
      projectId,
      sql: `SELECT COUNT(*), COUNT("名稱") FROM ${tables[0]?.sql}`,
    })
    assert(counted.rows[0]?.[0] === read.total, `SQL counts the same rows: ${JSON.stringify(counted.rows)}`)
    const refused = await tool(mcp, 'write_rows', {
      ...at,
      basis: read.basis,
      rows: [{ cells: { 名稱: '錦市場', 類別: '美食' } }],
      reason: '試試看',
    }).then(
      () => null,
      (e: Error) => e.message,
    )
    assert(refused?.includes('美食') && refused.includes('addOptions'), `says how to fix it: ${refused}`)
    await tool(mcp, 'write_rows', {
      ...at,
      basis: read.basis,
      addOptions: true,
      reason: '使用者請我把清單排完',
      rows: [
        ['錦市場', '2026-04-01', '美食', 3000, ['免費入場']],
        ['清水寺', '2026-04-02', '景點', 500, ['世界遺產']],
        ['二條城', '2026-04-02', '景點', 1300, ['世界遺產']],
        ['嵐山竹林', '2026-04-03', '景點', 0, ['免費']],
        ['京都站到嵐山', '2026-04-03T09:30', '交通', 240, []],
        ['鴨川散步', '2026-04-04', '散步', 0, ['免費']],
      ].map(([名稱, 日期, 類別, 預算, 標籤]) => ({ cells: { 名稱, 日期, 類別, 預算, 標籤 } })),
    })
    await grid(page).getByText('嵐山竹林').waitFor()
    assert((await cellText(page, 6, '日期')) === '2026/4/3 週五 09:30', 'the time as written, in no time zone')
    const wide = await page.evaluate(() => {
      const el = document.querySelector('.db-scroll')
      const budget = document.querySelector('.db-head [aria-label^="預算"]')?.getBoundingClientRect()
      return {
        fits: (budget?.right ?? 9999) <= window.innerWidth,
        scroll: (el?.scrollWidth ?? 0) - (el?.clientWidth ?? 0),
      }
    })
    assert(wide.fits, '景點、日期、類別、預算 all in view at 1280')
    const bad = await checkIconsOpaque(page)
    assert(bad.length === 0, bad.join('; '))
    await page.mouse.move(700, 600)
    await page.locator('.db-scroll').evaluate((el) => el.scrollTo({ left: 0 }))
    await shot(page, 'table')
  })

  await step(ann.page, '排序、篩選、小計從欄位選單和工具列設，重新整理後還在，伺服器算的一樣', async () => {
    const { page } = ann
    await header(page, '預算').click()
    await shot(page, 'column-menu')
    await pick(page, '由大到小排序')
    await until('sorted', async () => (await cellText(page, 1, '名稱')) === '錦市場')
    assert((await header(page, '預算').getAttribute('aria-sort')) === 'descending', 'aria-sort')
    await page.locator('.db-foot [aria-label="「預算」的小計"]').click()
    await page.getByRole('menuitemradio', { name: '總和' }).click()
    const foot = page.locator('.db-foot .db-summary')
    await foot.waitFor()
    assert(((await foot.textContent()) ?? '') === '總和6,240', `sum: ${await foot.textContent()}`)
    await header(page, '類別').click()
    await pick(page, '用這一欄篩選')
    await page.getByLabel('值', { exact: true }).selectOption({ label: '景點' })
    await until('filtered', async () => (await grid(page).getAttribute('aria-rowcount')) === '6')
    assert(((await foot.textContent()) ?? '') === '總和3,000', `sum of the filtered: ${await foot.textContent()}`)
    await page.getByText('7 列中的 4 列').waitFor()
    await shot(page, 'filter')
    await page.keyboard.press('Escape')
    await saved(page)
    await page.waitForTimeout(700)
    await saved(page)
    await page.reload()
    await page.getByText('7 列中的 4 列').waitFor()
    const server = await query({
      filter: [{ column: '類別', op: 'eq', value: '景點' }],
      sort: [{ column: '預算', direction: 'desc' }],
      summaries: [{ column: '預算', kind: 'sum' }],
    })
    const onScreen = await Promise.all([1, 2, 3, 4].map((n) => cellText(page, n, '名稱')))
    assert(
      JSON.stringify(server.rows.map((r) => r.cells.名稱)) === JSON.stringify(onScreen) &&
        server.summaries[0]?.value === 3000,
      `same as the server: ${onScreen}`,
    )
    await page.locator('.db-add-row').click()
    await page.getByText('8 列中的 5 列').waitFor()
    assert((await cellText(page, 5, '類別')) === '景點', 'a new row has the option the filter asks for')
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+z')
    await page.getByText('7 列中的 4 列').waitFor()
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByRole('button', { name: '移除這個條件' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^排序/ }).click()
    await page.getByRole('button', { name: '移除這個排序' }).click()
    await page.keyboard.press('Escape')
    await page.getByText('共 7 列').waitFor()
  })

  await step(
    ann.page,
    '只用鍵盤：方向鍵、Enter、Esc、Tab、Home／End、Space、Shift+F10，焦點一直在看得到的格子上',
    async () => {
      const { page } = ann
      await (await cell(page, 1, '去過')).click()
      await page.keyboard.press('Space')
      await until('back to checked', async () => (await cellText(page, 1, '去過')) === '已勾選')
      await page.keyboard.press('Home')
      assert((await focusedAt(page)) === '1|名稱', `Home: ${await focusedAt(page)}`)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      assert((await focusedAt(page)) === '2|預算', `arrows: ${await focusedAt(page)}`)
      const ring = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle)
      assert(ring === 'solid', 'the focus can be seen')
      await page.keyboard.press('Enter')
      await page.keyboard.press(`${mod}+A`)
      await page.keyboard.type('99')
      await page.keyboard.press('Escape')
      assert((await cellText(page, 2, '預算')) === '3,000', 'Escape gives up the edit')
      assert((await focusedAt(page)) === '2|預算', 'and stays on the cell')
      await page.keyboard.press('Enter')
      await page.keyboard.press(`${mod}+A`)
      await page.keyboard.type('2800')
      await page.keyboard.press('Shift+Tab')
      await panel(page).waitFor()
      await page.keyboard.press('Escape')
      await panel(page).waitFor({ state: 'detached' })
      await until('focus on 類別', async () => (await focusedAt(page)) === '2|類別')
      assert((await cellText(page, 2, '預算')) === '2,800', 'Shift+Tab kept the edit')
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menuitem', { name: '下移' }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await page.keyboard.press('Tab')
      const left = await page.evaluate(() => !document.activeElement?.closest('.db-canvas [data-at]'))
      assert(left, 'Escape then Tab leaves the table')
      await saved(page)
      // Off and on again faster than one save: the last one counts.
      const [row] = (await query()).rows
      assert(row?.cells.去過 === true, `still checked on the server: ${JSON.stringify(row?.cells)}`)
    },
  )

  await step(ann.page, '用輸入法（CDP 組字）打中文：選字的 Enter 不會送出，再按一次才存', async () => {
    const { page } = ann
    const cdp = await ann.context.newCDPSession(page)
    const pickCandidate = async (typed: string, chosen: string) => {
      await cdp.send('Input.imeSetComposition', {
        text: typed,
        selectionStart: typed.length,
        selectionEnd: typed.length,
      })
      await cdp.send('Input.imeSetComposition', {
        text: chosen,
        selectionStart: chosen.length,
        selectionEnd: chosen.length,
      })
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 }
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter })
      await cdp.send('Input.insertText', { text: chosen })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
    }
    await (await cell(page, 7, '名稱')).click()
    await page.keyboard.press(`${mod}+A`)
    await pickCandidate('ㄧㄚㄔㄨㄢ', '鴨川')
    await page.waitForTimeout(200)
    assert((await editor(page).inputValue()) === '鴨川', `still editing: ${await editor(page).count()}`)
    await page.keyboard.type('夜散步')
    await page.keyboard.press('Enter')
    await until('the name', async () => (await cellText(page, 7, '名稱')) === '鴨川夜散步')

    await (await cell(page, 7, '類別')).click()
    const before = (await query()).columns.find((c) => c.name === '類別')?.options?.length
    await panel(page).getByRole('combobox').focus()
    await pickCandidate('ㄐㄧㄥ', '景')
    await page.waitForTimeout(400)
    assert(await panel(page).isVisible(), 'choosing a character does not choose an option')
    assert((await query()).columns.find((c) => c.name === '類別')?.options?.length === before, 'nor add one')
    await page.keyboard.press('Escape')
    await panel(page).waitFor({ state: 'detached' })
    await saved(page)
  })

  await step(ann.page, '兩個瀏覽器：同一列的不同格都留下；同一格時後存的人看到兩個版本並選擇', async () => {
    const second = await open(browser, { state: await ann.context.storageState() })
    const a = ann.page
    const b = second.page
    await b.goto(tableUrl)
    await grid(b).getByText('錦市場').waitFor()
    const type = async (page: Page, row: number, column: string, words: string) => {
      await (await cell(page, row, column)).click()
      await editor(page).waitFor()
      await page.keyboard.press(`${mod}+A`)
      await page.keyboard.type(words)
    }
    await type(a, 2, '預算', '3500')
    await type(b, 2, '名稱', '錦市場早午餐')
    await Promise.all([a.keyboard.press('Enter'), b.keyboard.press('Enter')])
    for (const page of [a, b]) {
      await until(
        'both edits',
        async () =>
          (await cellText(page, 2, '預算')) === '3,500' && (await cellText(page, 2, '名稱')) === '錦市場早午餐',
      )
    }
    await Promise.all([saved(a), saved(b)])
    assert((await a.locator('.db-clash').count()) + (await b.locator('.db-clash').count()) === 0, 'no clash')

    await type(b, 5, '名稱', '嵐山竹林（下午）')
    await type(a, 5, '名稱', '嵐山竹林（清晨）')
    await a.keyboard.press('Enter')
    await saved(a)
    await readAgain(b, 'database.rows')
    assert((await editor(b).inputValue()) === '嵐山竹林（下午）', 'typing is not interrupted by the other save')
    await b.keyboard.press('Enter')
    const clash = b.locator('.db-clash')
    await clash.waitFor()
    await clash.getByText('小安在你存檔之前也改了這一格').waitFor()
    const words = (await clash.textContent()) ?? ''
    assert(words.includes('（下午）') && words.includes('（清晨）'), `both versions: ${words}`)
    await shot(b, 'conflict')
    await clash.getByRole('button', { name: '保留我的' }).click()
    await clash.waitFor({ state: 'detached' })
    await until('the chosen one on both', async () => (await cellText(a, 5, '名稱')) === '嵐山竹林（下午）')
    await second.close()
  })

  await step(ann.page, '離線時改的格子和新增的列都留著，連線恢復後自動存好', async () => {
    const { page } = ann
    await ann.context.setOffline(true)
    await (await cell(page, 4, '預算')).click()
    await page.keyboard.press(`${mod}+A`)
    await page.keyboard.type('1400')
    await page.keyboard.press('Enter')
    await page.locator('.db-status[data-state="offline"]').waitFor()
    await page.locator('.db-add-row').click()
    await editor(page).waitFor()
    await page.keyboard.type('離線時想到的抹茶店')
    await page.keyboard.press('Enter')
    await grid(page).getByText('離線時想到的抹茶店').waitFor()
    await shot(page, 'offline')
    await ann.context.setOffline(false)
    await saved(page)
    const now = await query()
    assert(now.rows[3]?.cells.預算 === 1400 && now.rows[7]?.cells.名稱 === '離線時想到的抹茶店', 'both saved, in place')
  })

  await step(ann.page, '搜尋得到列的內容，點了跳到那一列，就算它被篩選擋住', async () => {
    const { page } = ann
    await header(page, '類別').click()
    await pick(page, '用這一欄篩選')
    await page.getByLabel('值', { exact: true }).selectOption({ label: '交通' })
    await page.getByText('8 列中的 1 列').waitFor()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(700)
    await saved(page)
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('button', { name: '搜尋', exact: true }).click()
    await page.getByRole('combobox', { name: '搜尋頁面、檔案和專案' }).fill('抹茶店')
    const hit = page.locator('.command-passage').first()
    await hit.waitFor()
    await shot(page, 'search')
    await hit.click()
    await page.waitForURL(`**/n/${tableId}`)
    await until('focus on the row', async () =>
      page.evaluate(() => document.activeElement?.textContent === '離線時想到的抹茶店'),
    )
    await page.getByRole('button', { name: /^篩選/ }).click()
    await page.getByRole('button', { name: '移除這個條件' }).click()
    await page.keyboard.press('Escape')
    await saved(page)
  })
}

/** What the table is made of: types, options, rows and columns moved about, and the way back. */
async function rearranged(port: number) {
  const { step, browser, ann, at, query, sights, joinAgent } = await desk(port)
  await step(ann.page, '同一張表再一份，供改類型、選項和順序的步驟用', async () => {
    await sights()
    await ann.page.locator('.db-foot [aria-label="「預算」的小計"]').click()
    await ann.page.getByRole('menuitemradio', { name: '總和' }).click()
    await ann.page.locator('.db-foot .db-summary').waitFor()
    await saved(ann.page)
  })
  const { projectId, tableId } = at

  await step(ann.page, '改類型前先說會影響幾格；取消不動，確定後可以復原，還原點也在', async () => {
    const { page } = ann
    const retype = async (column: string, type: string) => {
      await header(page, column).click()
      await page.getByRole('menuitem', { name: '改變類型' }).hover()
      await page.getByRole('menuitem', { name: type, exact: true }).click()
    }
    await retype('名稱', '數字')
    const dialog = page.getByRole('alertdialog')
    await dialog.waitFor()
    const words = (await dialog.textContent()) ?? ''
    assert(words.includes('7 格的內容放不進新的類型') && words.includes('伏見稻荷大社'), words)
    await shot(page, 'retype')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
    assert((await cellText(page, 1, '名稱')) === '伏見稻荷大社', 'nothing changed')
    await retype('標籤', '文字')
    await until('retyped', async () => (await header(page, '標籤').getAttribute('aria-label')) === '標籤，文字欄')
    assert((await cellText(page, 1, '標籤')) === '神社、免費', `kept as words: ${await cellText(page, 1, '標籤')}`)
    await page.locator('.aina-toast').getByRole('button', { name: '復原' }).click()
    await until('back', async () => (await header(page, '標籤').getAttribute('aria-label')) === '標籤，多選欄')
    assert((await cellText(page, 1, '標籤')) === '神社免費', 'the options are back')
    await dismissToasts(page)

    await header(page, '預算').click()
    await pick(page, '刪除欄位')
    await dialog.waitFor()
    assert(((await dialog.textContent()) ?? '').includes('這一欄有 7 格有內容'), 'says how many cells go with it')
    await dialog.getByRole('button', { name: '刪除' }).click()
    await header(page, '預算').waitFor({ state: 'detached' })
    const points = await call<{ points: { cause: string }[] }>(page, 'timemachine.list_restore_points', { projectId })
    assert(
      points.points.some((p) => p.cause === 'before_schema_change'),
      'a restore point from before it',
    )
    await page.locator('.aina-toast').getByRole('button', { name: '復原' }).click()
    await header(page, '預算').waitFor()
    await until('the budget', async () => (await cellText(page, 2, '預算')) === '2,800')
    await page.locator('.db-foot .db-summary').waitFor()
    await dismissToasts(page)
  })

  await step(ann.page, '改選項的名字和順序，用到的格子跟著變；欄位改名', async () => {
    const { page } = ann
    await header(page, '類別').click()
    await pick(page, '編輯選項…')
    const dialog = page.getByRole('dialog', { name: '「類別」的選項' })
    await dialog.getByLabel('第 1 個選項的名稱').fill('必去景點')
    await dialog.getByLabel('「必去景點」的顏色').selectOption('green')
    const names = () => dialog.locator('li input').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))
    const before = await names()
    const grip = dialog.getByRole('button', { name: '移動選項「必去景點」' })
    const line = await grip.boundingBox()
    assert(line, 'a grip')
    const lift = async () => {
      await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2)
      await page.mouse.down()
      await page.mouse.move(line.x + line.width / 2, line.y + line.height * 2, { steps: 6 })
      await dialog.locator('li[data-lifted]').waitFor()
    }
    await lift()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await dialog.locator('li[data-lifted]').waitFor({ state: 'detached' })
    assert((await names()).join() === before.join() && (await dialog.isVisible()), 'Escape only ends the drag')
    await lift()
    await page.mouse.up()
    await until('dragged down', async () => (await names())[1] === '必去景點')
    await grip.press('ArrowUp')
    await until('back up', async () => (await names())[0] === '必去景點')
    await grip.press('ArrowDown')
    await until('down again', async () => (await names())[1] === '必去景點')
    await shot(page, 'options')
    const asks = page.getByRole('alertdialog', { name: '捨棄填好的內容？' })
    await page.mouse.click(5, 5)
    await asks.getByRole('button', { name: '取消' }).click()
    await asks.waitFor({ state: 'detached' })
    assert((await names())[1] === '必去景點', 'a press outside loses nothing')
    // An option that is in use is taken out: saying no to that comes back to everything filled in.
    const stored = async () => (await query()).columns.find((c) => c.name === '類別')?.options?.join()
    const storedBefore = await stored()
    const kept = await names()
    await dialog.getByRole('button', { name: '拿掉「必去景點」' }).click()
    await dialog.getByRole('button', { name: '新增選項' }).click()
    await page.keyboard.type('夜市')
    const filled = await names()
    await dialog.getByRole('button', { name: '儲存' }).click()
    const affects = page.getByRole('alertdialog')
    await affects.waitFor()
    await shot(page, 'options-confirm')
    await affects.getByRole('button', { name: '取消' }).click()
    await affects.waitFor({ state: 'detached' })
    assert((await names()).join() === filled.join(), `still filled in: ${await names()}`)
    assert((await stored()) === storedBefore, 'nothing saved')
    await page.keyboard.press('Escape')
    await asks.getByRole('button', { name: '捨棄' }).click()
    await dialog.waitFor({ state: 'detached' })
    await header(page, '類別').click()
    await pick(page, '編輯選項…')
    await dialog.getByLabel('第 1 個選項的名稱').fill('必去景點')
    await dialog.getByLabel('「必去景點」的顏色').selectOption('green')
    await dialog.getByRole('button', { name: '移動選項「必去景點」' }).press('ArrowDown')
    await until('as before', async () => (await names()).join() === kept.join())
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.waitFor({ state: 'detached' })
    await until('the option renamed', async () => (await cellText(page, 1, '類別')) === '必去景點')
    await header(page, '去過').click()
    await pick(page, '改名')
    await page.keyboard.type('去過了')
    await page.keyboard.press('Enter')
    await header(page, '去過了').waitFor()
    assert(
      (await query()).columns.some((c) => c.name === '去過了'),
      'renamed on the server',
    )
    await header(page, '去過了').dblclick()
    await page.locator('.db-rename').and(page.locator(':focus')).waitFor()
    assert((await page.getByRole('menu').count()) === 0, 'no menu in the way')
    await page.keyboard.type('走過了')
    await page.keyboard.press('Enter')
    await header(page, '走過了').dblclick()
    await page.keyboard.type('去過了')
    await page.keyboard.press('Enter')
    await header(page, '去過了').waitFor()
  })

  await step(ann.page, '刪除一列後可以復原，回到原本的位置', async () => {
    const { page } = ann
    await page.locator('.db-body [aria-rowindex="4"] .db-gutter').click()
    await shot(page, 'row-menu')
    await pick(page, '刪除這一列')
    await until('the row gone', async () => (await cellText(page, 3, '名稱')) === '二條城')
    await page.locator('.aina-toast').getByText('已刪除「清水寺」').waitFor()
    await saved(page)
    const left = await query()
    assert(left.total === 6, `gone on the server: ${left.total}`)
    await page.locator('.aina-toast').getByRole('button', { name: '復原' }).click()
    await until('the row back', async () => (await cellText(page, 3, '名稱')) === '清水寺')
    assert((await query()).total === 7, 'back on the server')
    await dismissToasts(page)
    await page.locator('.db-body [aria-rowindex="4"] .db-gutter').click()
    await pick(page, '上移')
    await until('moved up', async () => (await cellText(page, 2, '名稱')) === '清水寺')
    await saved(page)
    assert((await query()).rows[1]?.cells.名稱 === '清水寺', 'and on the server')
  })

  await step(ann.page, '從一列寫內文：整頁上方是它的欄位，改了就存，回到資料庫那一列有記號', async () => {
    const { page } = ann
    const row = page.locator('.db-body [role="row"]').filter({ hasText: '清水寺' })
    await row.locator('.db-gutter').click()
    await pick(page, '打開這一列')
    const write = page.getByRole('dialog').getByRole('button', { name: '寫內文' })
    await write.waitFor()
    await shot(page, 'row-doc-dialog')
    await write.click()
    const fields = page.getByRole('region', { name: '欄位' })
    await fields.waitFor()
    await page.getByRole('heading', { name: '清水寺' }).waitFor()
    await page.locator('.bn-editor').click()
    await page.keyboard.type('早上八點前人比較少，從清水坂走上去。')
    await saved(page)
    await fields.locator('button[data-field]').filter({ hasText: '預算' }).click()
    await fields.locator('[data-open] :is(input, textarea)').fill('400')
    await page.keyboard.press('Enter')
    await until('the field', async () => (await query()).rows.some((r) => r.cells.預算 === 400))
    // Renaming right after a field: the row is newer than the tree, and the name is still taken.
    await page.getByRole('heading', { name: '清水寺' }).getByRole('button').click()
    await page.locator('.page-title-input').fill('清水寺本堂')
    await page.keyboard.press('Enter')
    await until('the new name', async () => (await query()).rows.some((r) => r.cells.名稱 === '清水寺本堂'))
    await page.getByRole('heading', { name: '清水寺本堂' }).waitFor()
    await shot(page, 'row-doc-page')
    const phone = await open(browser, { mobile: true, state: await ann.context.storageState() })
    try {
      await phone.page.goto(page.url())
      await phone.page.getByRole('region', { name: '欄位' }).waitFor()
      await phone.page.locator('.bn-editor').getByText('清水坂').waitFor()
      const outside = await phone.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert(outside <= 0, `the page of a row goes ${outside}px past a phone`)
      await shot(phone.page, 'row-doc-mobile')
    } finally {
      await phone.close()
    }
    // The title bar says which database it is in, and goes back there.
    await page.getByRole('navigation', { name: '所在位置' }).getByText('景點清單').click()
    await grid(page).waitFor()
    await row.getByRole('link', { name: '打開內文' }).waitFor()
    await shot(page, 'row-doc-mark')
    const { rows } = await query()
    assert(rows.filter((r) => 'docId' in r).length === 1, 'one row has a document')
    assert((await row.textContent())?.includes('清水寺本堂'), 'the table shows the new name')
    const rowId = rows.find((r) => 'docId' in r)?.rowId
    const rename = async (名稱: string) =>
      call(page, 'database.write_rows', {
        projectId: at.projectId,
        nodeId: at.tableId,
        basis: (await call<{ basis: number }>(page, 'projects.get', { projectId: at.projectId })).basis,
        rows: [{ rowId, cells: { 名稱 } }],
      })
    // A cell that says more than a title can is changed in its field, not over the page's name.
    await rename('清水寺\n舞台')
    await row.getByRole('link', { name: '打開內文' }).click()
    const heading = page.getByRole('heading', { name: '清水寺 舞台' })
    await fields.locator('button[data-field]').filter({ hasText: '名稱' }).waitFor()
    await until('a name that cannot be typed over', async () => (await heading.getByRole('button').count()) === 0)
    // The steps after this one know the row by the name it had.
    await rename('清水寺')
    await page.getByRole('navigation', { name: '所在位置' }).getByText('景點清單').click()
    await until('the old name', async () => (await row.textContent())?.includes('舞台') === false)
  })

  await step(ann.page, '修改紀錄說得出哪一列哪一格從什麼變成什麼，撤銷後回來', async () => {
    const { page } = ann
    const mcp = await joinAgent()
    const to = { projectId, nodeId: tableId }
    const read = await tool<Queried>(mcp, 'query_table', {
      ...to,
      filter: [{ column: '名稱', op: 'eq', value: '二條城' }],
    })
    await tool(mcp, 'write_rows', {
      ...to,
      basis: read.basis,
      rows: [{ rowId: read.rows[0]?.rowId, cells: { 預算: 800, 日期: '2026-04-04' } }],
      reason: '門票降價了，改到最後一天',
    })
    await page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await page
      .locator('#node-details')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const change = page.locator('li.change').filter({ hasText: '門票降價了' }).first()
    await change.waitFor()
    const words = (await change.textContent()) ?? ''
    for (const w of ['改了「二條城」的 2 格', AGENT, '二條城：預算', '1300', '800'])
      assert(words.includes(w), `${w}: ${words}`)
    await until('the new price on screen', async () => (await cellText(page, 4, '預算')) === '800')
    await shot(page, 'history')
    await change.getByRole('button', { name: /^撤銷：/ }).click()
    await until('the price back', async () => (await cellText(page, 4, '預算')) === '1,300')
    await page
      .getByRole('dialog', { name: /修改紀錄/ })
      .getByRole('button', { name: '關閉' })
      .click()
    await page.getByRole('button', { name: '關閉詳細資訊' }).click()
    await dismissToasts(page)
  })

  await step(ann.page, '拖拉和鍵盤調欄寬、隱藏欄位，重新整理後還在', async () => {
    const { page } = ann
    const widthOf = async (name: string) => (await header(page, name).boundingBox())?.width ?? 0
    const before = await widthOf('名稱')
    const box = await header(page, '名稱').boundingBox()
    assert(box, 'the header')
    await page.mouse.move(box.x + box.width - 1, box.y + 12)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 39, box.y + 12, { steps: 4 })
    await page.mouse.up()
    await until('wider', async () => (await widthOf('名稱')) === before + 40)
    await header(page, '名稱').focus()
    await page.keyboard.press('Shift+ArrowLeft')
    await until('narrower', async () => (await widthOf('名稱')) === before + 20)
    await header(page, '官網').click()
    await pick(page, '隱藏')
    await header(page, '官網').waitFor({ state: 'detached' })
    await page.waitForTimeout(700)
    await saved(page)
    await page.reload()
    await grid(page).waitFor()
    assert((await widthOf('名稱')) === before + 20, 'the width is kept')
    assert((await header(page, '官網').count()) === 0, 'still hidden')
    await page.getByRole('button', { name: /^欄位/ }).click()
    await shot(page, 'fields')
    await page.getByRole('checkbox', { name: '官網' }).click()
    await page.keyboard.press('Escape')
    await header(page, '官網').waitFor()
  })

  await step(
    ann.page,
    '欄位清單裡拖把手或按上下鍵換順序：畫面先照著排、失敗退回、隱藏的欄也能移，復原得回來',
    async () => {
      const { page } = ann
      const inTable = () =>
        page
          .locator('.db-head [role="columnheader"][aria-label*="，"]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')?.split('，')[0] ?? ''))
      const list = page.locator('.db-popover .db-fields')
      const inList = () => list.locator('.db-field-name').allTextContents()
      const onServer = async () => (await query()).columns.map((c) => c.name)
      const same = (a: readonly string[], b: readonly string[]) => a.join() === b.join()
      const to = (names: readonly string[], name: string, at: number) =>
        names.filter((n) => n !== name).toSpliced(at, 0, name)
      const grip = (name: string) => list.getByRole('button', { name: `移動欄位「${name}」` })
      const box = (name: string) => list.getByRole('checkbox', { name, exact: true })
      const openList = async () => {
        await page.getByRole('button', { name: /^欄位/ }).click()
        await list.waitFor()
      }
      const closeList = async () => {
        await page.keyboard.press('Escape')
        await list.waitFor({ state: 'detached' })
      }
      const press = async (name: string, key: 'ArrowUp' | 'ArrowDown', times: number) => {
        await grip(name).focus()
        for (let i = 0; i < times; i++) await page.keyboard.press(key)
      }
      /** Presses on a grip and takes it past the row of `over`, without letting go. */
      const lift = async (name: string, over: string) => {
        const from = await grip(name).boundingBox()
        const target = await list.locator('li', { hasText: over }).boundingBox()
        assert(from && target, 'the rows')
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(from.x + from.width / 2, target.y + target.height * 0.8, { steps: 8 })
      }
      let writes = 0
      const count = (r: { url(): string }) => {
        if (r.url().includes('database.change_schema')) writes++
      }
      page.on('request', count)

      const before = await inTable()
      const [first = '', second = '', , fourth = ''] = before
      await openList()
      assert(same(await inList(), before), 'the list is in the order of the table')

      await lift(second, fourth)
      await page.locator('.db-fields li[data-lifted]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.db-fields li[data-lifted]').waitFor({ state: 'detached' })
      await page.mouse.up()
      await page.waitForTimeout(300)
      assert(await list.isVisible(), 'Escape mid-drag leaves the list open')
      assert(same(await inList(), before) && writes === 0, `Escape changes nothing: ${writes} writes`)

      const dragged = to(before, second, 3)
      await lift(second, fourth)
      await shot(page, 'column-drag')
      // Held up on its way, so that what shows meanwhile is what was asked for.
      const slow = '**/api/actions/database.change_schema'
      await page.route(slow, async (route) => {
        await new Promise((r) => setTimeout(r, 600))
        await route.continue()
      })
      await page.mouse.up()
      await until('the new order in the list', async () => same(await inList(), dragged), 400)
      assert(same(await onServer(), before), 'the server does not have it yet')
      await until('the new order in the table', async () => same(await inTable(), dragged))
      assert(same(await inList(), dragged), 'the list kept it')

      // Pressed faster than the server answers: every place the column takes is further on than the last.
      await list.evaluate((ul, name) => {
        const seen: number[] = []
        const note = () => {
          const at = [...ul.querySelectorAll('.db-field-name')].findIndex((x) => x.textContent === name)
          if (at !== seen.at(-1)) seen.push(at)
        }
        note()
        new MutationObserver(note).observe(ul, { childList: true })
        Object.assign(window, { seen })
      }, first)
      await press(first, 'ArrowDown', 3)
      const pressed = to(dragged, first, 3)
      await until('three places down', async () => same(await inList(), pressed), 400)
      assert(
        await grip(first).evaluate((el) => el === document.activeElement),
        'the focus stays on the grip that moved',
      )
      await list.page().getByText(`「${first}」移到第 4 個，共 ${before.length} 個`).waitFor({ state: 'attached' })
      await until('three places down on the server', async () => same(await onServer(), pressed))
      await until('three places down in the table', async () => same(await inTable(), pressed))
      const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen)
      assert(seen.join() === '0,1,2,3', `the list never went back: ${seen}`)
      await page.unroute(slow)

      await page.route(slow, (route) => route.abort())
      await press(first, 'ArrowDown', 1)
      await until('back to how things are', async () => same(await inList(), pressed))
      await page.unroute(slow)
      assert(same(await onServer(), pressed), 'nothing was moved')
      if (!(await list.isVisible())) await openList()

      await closeList()
      await saved(page)
      await page.reload()
      await grid(page).waitFor()
      assert(same(await inTable(), pressed), 'the order is kept')

      // A hidden column moves like any other; put first it is shown whatever the view says.
      await openList()
      await box('官網').click()
      await header(page, '官網').waitFor({ state: 'detached' })
      const from = pressed.indexOf('官網')
      assert(from > 0, 'a column that is not first')
      await press('官網', 'ArrowUp', from)
      await until('the hidden column first', async () => same(await inList(), to(pressed, '官網', 0)))
      assert((await box('官網').isChecked()) && (await box('官網').isDisabled()), 'the first column is shown')
      await until('it is in the table', async () => same(await inTable(), to(pressed, '官網', 0)))
      assert(!(await page.getByRole('button', { name: /^欄位/ }).textContent())?.includes('隱藏'), 'none is hidden')
      await press('官網', 'ArrowDown', from)
      await until('back in its place', async () => same(await inList(), pressed))
      assert(!(await box('官網').isChecked()) && (await box('官網').isEnabled()), 'and hidden as before')
      await until('out of the table', async () =>
        same(
          await inTable(),
          pressed.filter((n) => n !== '官網'),
        ),
      )
      await box('官網').click()
      await header(page, '官網').waitFor()

      await press(second, 'ArrowUp', 1)
      const once = to(pressed, second, pressed.indexOf(second) - 1)
      await until('one place up', async () => same(await onServer(), once))
      await closeList()
      const undo = page.locator('.db-undo')
      await saved(page)
      await undo.click()
      await until('undone', async () => same(await inTable(), pressed))

      // As it was found.
      await openList()
      await press(first, 'ArrowUp', pressed.indexOf(first))
      await press(second, 'ArrowUp', to(pressed, first, 0).indexOf(second) - 1)
      for (const [at, name] of before.entries()) {
        const now = await inList()
        if (now[at] !== name) await press(name, 'ArrowUp', now.indexOf(name) - at)
      }
      await until('as found', async () => same(await onServer(), before))
      await until('as found in the table', async () => same(await inTable(), before))
      await closeList()
      page.off('request', count)

      await header(page, second).click()
      await page.getByRole('menu').waitFor()
      for (const name of ['往左移', '往右移']) {
        assert((await page.getByRole('menuitem', { name }).count()) === 0, `no ${name} in the column menu`)
      }
      await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'detached' })
    },
  )
}

/** Who may only read, a phone, and ten thousand rows. */
async function seenByOthers(port: number) {
  const { step, BASE, browser, ann, at, query, createNode, sights } = await desk(port)
  await step(ann.page, '同一張表再一份，供別人、手機和一萬列的步驟用', sights)
  const { projectId, tableUrl } = at

  const others = async () => {
    await step(ann.page, '只能看的人看得到整格內容、改不了；打字打到一半被移出專案，沒存到的字還能複製', async () => {
      const invite = await call<{ path: string }>(ann.page, 'admin.create_invite', {
        username: MING.username,
        isAdmin: false,
      })
      const ming = await open(browser)
      try {
        const { page } = ming
        await page.goto(`${BASE}${invite.path}`)
        await page.locator('input[name="displayName"]').fill(MING.displayName)
        await page.locator('input[name="password"]').fill(MING.password)
        await page.getByRole('button', { name: '用密碼建立帳號' }).click()
        await removeSamples(page)
        await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
        const { members } = await call<{ members: { userId: string; username: string }[] }>(ann.page, 'members.add', {
          projectId,
          username: MING.username,
          role: 'view',
        })
        const userId = members.find((m) => m.username === MING.username)?.userId
        assert(userId, '小明 is a member')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto(tableUrl)
        await grid(page).waitFor()
        assert((await grid(page).getAttribute('aria-readonly')) === 'true', 'the grid says it is read-only')
        const full = await cellText(page, 1, '名稱')
        await (await cell(page, 1, '名稱')).click()
        await page.keyboard.press('Enter')
        await panel(page).getByText(full).waitFor()
        assert((await page.locator('.db textarea, .db-editor textarea').count()) === 0, 'nothing to type in')
        assert((await page.getByRole('button', { name: /^新增(一列|列|資料)$/ }).count()) === 0, 'no way to add a row')
        assert(
          (await page.getByRole('button', { name: '新增版面' }).count()) === 0,
          'no way to add a view or a database',
        )
        await page.getByRole('button', { name: /^欄位/ }).click()
        await page.locator('.db-popover .db-fields').waitFor()
        assert((await page.locator('.db-grip').count()) === 0, 'no way to move a column')
        await page.keyboard.press('Escape')
        await page.locator('.db-popover').waitFor({ state: 'detached' })
        await header(page, '名稱').dblclick()
        await page.waitForTimeout(300)
        assert((await page.locator('.db-rename').count()) === 0, 'no way to rename a column')
        await page.keyboard.press('Escape')
        await page.getByRole('menu').waitFor({ state: 'detached' })
        const bad = await checkIconsOpaque(page)
        assert(bad.length === 0, bad.join('; '))
        await dismissNotice(page)
        await shot(page, 'read-only')
        await page.keyboard.press('Escape')
        await panel(page).waitFor({ state: 'detached' })

        await call(ann.page, 'members.set_role', { projectId, userId, role: 'use' })
        await page.reload()
        await grid(page).waitFor()
        await (await cell(page, 1, '名稱')).click()
        await editor(page).waitFor()
        await page.keyboard.press(`${mod}+A`)
        await page.keyboard.type('小明打到一半')
        await call(ann.page, 'members.remove', { projectId, userId })
        const card = page.locator('.stranded')
        await card.waitFor({ timeout: 10000 })
        const said = (await card.textContent()) ?? ''
        assert(said.includes('景點清單') && said.includes('不在這個專案裡'), `says what and why: ${said}`)
        const kept = await card.getByRole('textbox').inputValue()
        assert(kept.includes('小明打到一半') && kept.includes('名稱'), `kept: ${kept}`)
        await dismissNotice(page)
        await shot(page, 'stranded')
        await card.getByRole('button', { name: '不需要了' }).click()
        await card.waitFor({ state: 'detached' })
        assert((await query()).rows[0]?.cells.名稱 === full, 'nothing of it was saved')
      } finally {
        await ming.close()
      }
    })

    await step(ann.page, '手機寬度、深色：橫向捲動、第一欄固定，點格子有大的編輯區', async () => {
      const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
      try {
        const { page } = phone
        await page.goto(tableUrl)
        await grid(page).getByText('錦市場').waitFor()
        const bad = await checkIconsOpaque(page)
        assert(bad.length === 0, bad.join('; '))
        await shot(page, 'mobile-dark')
        const outside = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert(outside <= 0, 'only the table scrolls sideways')
        await (await cell(page, 1, '名稱')).tap()
        const field = panel(page).getByRole('textbox')
        await field.waitFor()
        const box = await field.boundingBox()
        assert(box && box.width > 300 && box.height > 100, `room to type: ${JSON.stringify(box)}`)
        await field.fill('伏見稻荷大社（手機改的）')
        await shot(page, 'mobile-edit')
        await panel(page).getByRole('button', { name: '完成' }).tap()
        await until('the edit', async () => (await cellText(page, 1, '名稱')) === '伏見稻荷大社（手機改的）')
        await panel(page).waitFor({ state: 'detached' })
        await (await cell(page, 1, '日期')).tap()
        await panel(page)
          .getByRole('gridcell', { name: /2026年4月5日/ })
          .tap()
        await until('the date', async () => (await cellText(page, 1, '日期')) === '2026/4/5 週日')
        await panel(page).waitFor({ state: 'detached' })
        await page.locator('.db-scroll').evaluate((el) => el.scrollTo({ left: 260 }))
        await page.waitForTimeout(150)
        const first = await (await cell(page, 1, '名稱')).boundingBox()
        assert(first && Math.abs(first.x) < 2, `the first column stays: ${first?.x}`)
        await (await cell(page, 1, '類別')).tap()
        await panel(page).getByRole('option').first().waitFor()
        await shot(page, 'mobile-select')
        await page.keyboard.press('Escape')
        await saved(page)
        assert((await query()).rows[0]?.cells.名稱 === '伏見稻荷大社（手機改的）', 'saved from the phone')
      } finally {
        await phone.close()
      }
    })
  }
  const many = async (step: Step, ann: Viewer) => {
    await step(ann.page, '一萬列：打開、捲到底、編輯和捲動時的每一格畫面', async () => {
      const { page } = ann
      const big = (await createNode('database', '一萬列')).id
      const to = { projectId, nodeId: big }
      let { basis } = await call<{ basis: number }>(page, 'database.change_schema', {
        ...to,
        basis: (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis,
        ops: [{ op: 'add', name: '預算', type: 'number' }],
      }).then(() => call<{ basis: number }>(page, 'database.query', to))
      const places = ['伏見稻荷', '清水寺', '嵐山', '金閣寺', '錦市場']
      for (let n = 0; n < 10; n++) {
        await call(page, 'database.write_rows', {
          ...to,
          basis,
          addOptions: true,
          rows: Array.from({ length: 1000 }, (_, i) => ({
            cells: {
              名稱: `${places[i % 5]} ${n * 1000 + i + 1}`,
              日期: `2026-04-${String((i % 28) + 1).padStart(2, '0')}`,
              類別: i % 3 ? '景點' : '美食',
              預算: (i * 37) % 5000,
            },
          })),
        })
        basis = (await call<{ basis: number }>(page, 'database.query', { ...to, limit: 1 })).basis
      }
      const openTime = async (url: string, first: string) => {
        const loads: number[] = []
        for (let i = 0; i < 3; i++) {
          await page.goto(`${BASE}/p/${projectId}`)
          await page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
          const t0 = Date.now()
          await page.goto(url)
          // Looks every frame; a locator looks again only after up to half a second.
          await page.waitForFunction(
            (name) => [...document.querySelectorAll('.db-body .db-text')].some((el) => el.textContent === name),
            first,
            { polling: 'raf' },
          )
          loads.push(Date.now() - t0)
        }
        return loads.sort((x, y) => x - y).join(' / ')
      }
      const small = await openTime(tableUrl, '二條城')
      const large = await openTime(`${BASE}/p/${projectId}/n/${big}`, '伏見稻荷 1')
      measured.push(`page load to the first rows drawn: ${small} ms with 7 rows, ${large} ms with 10,000`)
      const drawn = () => page.locator('.db-body .db-row').count()
      assert((await drawn()) < 60, `only the rows in view are in the page: ${await drawn()}`)
      const scroll = (step: number) =>
        page.evaluate(async (px) => {
          const el = document.querySelector('.db-scroll') as HTMLElement
          const out: number[] = []
          let blank = 0
          let last = performance.now()
          for (let i = 0; i < 180; i++) {
            el.scrollTop += px
            await new Promise((r) => requestAnimationFrame(r))
            const now = performance.now()
            out.push(now - last)
            last = now
            const box = el.getBoundingClientRect()
            const hit = document.elementFromPoint(box.left + 400, box.top + box.height / 2)
            if (!hit?.closest('.db-body .db-row')) blank++
          }
          out.sort((a, b) => a - b)
          return { median: out[90] ?? 0, p95: out[171] ?? 0, max: out[179] ?? 0, blank }
        }, step)
      for (const px of [120, 700]) {
        const f = await scroll(px)
        measured.push(
          `scrolling ${px} px a frame for 180 frames: median ${f.median.toFixed(1)} ms, p95 ${f.p95.toFixed(1)} ms, max ${f.max.toFixed(1)} ms, ${f.blank} blank`,
        )
        assert(f.blank === 0, `${f.blank} of 180 frames showed no rows at ${px} px a frame`)
      }
      await page.locator('.db-scroll').evaluate((el) => el.scrollTo({ top: 0 }))
      await (await cell(page, 1, '名稱')).click()
      await page.keyboard.press(`${mod}+A`)
      await page.keyboard.type('打到一半')
      /** Moves there as the scroll bar does, and says how much of the screen has no rows once the next frame is drawn. */
      const land = (part: number) =>
        page.locator('.db-scroll').evaluate(async (el, part) => {
          const whole = el.scrollHeight
          el.scrollTop = (whole - el.clientHeight) * part
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
          const box = el.getBoundingClientRect()
          let bare = 0
          for (let y = box.top + 45; y < box.bottom - 45; y += 10)
            if (!document.elementFromPoint(box.left + 400, y)?.closest('.db-body .db-row')) bare++
          return { bare, moved: el.scrollHeight - whole }
        }, part)
      for (const part of [0.5, 1, 0.3, 0]) {
        const { bare, moved } = await land(part)
        assert(bare === 0 && moved === 0, `at ${part} of the way: ${bare} places without a row, ${moved} px longer`)
      }
      const typed = await page.evaluate(() => (document.activeElement as HTMLTextAreaElement | null)?.value)
      assert(typed === '打到一半', `what was being typed is still there: ${typed}`)
      await page.keyboard.press('Escape')
      await page.keyboard.press(`${mod}+ArrowDown`)
      await until('focus on the last row', async () => (await focusedAt(page)) === '10000|名稱')
      await shot(page, 'ten-thousand')
      const t0 = Date.now()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      await page.keyboard.press(`${mod}+A`)
      await page.keyboard.type('最後第二列')
      await page.keyboard.press('Enter')
      await until('the edit', async () => (await cellText(page, 9999, '名稱')) === '最後第二列')
      const shownAfter = Date.now() - t0
      await saved(page)
      measured.push(`editing a cell among 10,000 rows: on screen in ${shownAfter} ms including the typing`)
      const sort = await page.evaluate(async () => {
        const t = performance.now()
        const head = document.querySelector<HTMLElement>('.db-head [aria-label^="預算"]')
        head?.click()
        await new Promise((r) => setTimeout(r, 300))
        const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          (x) => x.textContent === '由大到小排序',
        )
        const t1 = performance.now()
        item?.click()
        while (!document.querySelector('.db-head-mark')) await new Promise((r) => requestAnimationFrame(r))
        return { opened: t1 - t, sorted: performance.now() - t1 }
      })
      measured.push(`sorting 10,000 rows in the browser: ${sort.sorted.toFixed(0)} ms to redraw`)
    })
  }
  const beside = await open(browser, { state: await ann.context.storageState() })
  await beside.page.goto(tableUrl)
  await Promise.all([others(), many(track(), beside)])
}

/** Edits that cross one another, each on a table of its own. */
async function crossed(port: number) {
  const { step, BASE, browser, ann: api, at, createNode, begin } = await desk(port)
  await step(api.page, '一個專案，供修改互相撞到的步驟用', begin)
  const { projectId } = at

  /** A table of its own for one situation, opened in `page`. Others' changes go through the API. */
  const situation = async (
    page: Page,
    title: string,
    rows: Record<string, unknown>[],
    columns: { name: string; type: string }[] = [],
  ) => {
    const nodeId = (await createNode('database', title)).id
    const to = { projectId, nodeId }
    const now = async () => (await call<{ basis: number }>(api.page, 'projects.get', { projectId })).basis
    const schema = async (ops: object[], more: object = {}) =>
      call(api.page, 'database.change_schema', { ...to, basis: await now(), ops, ...more })
    const write = async (input: object) =>
      call<{ rows: { rowId: string }[] }>(api.page, 'database.write_rows', { ...to, basis: await now(), ...input })
    if (columns.length) await schema(columns.map((c) => ({ op: 'add', ...c })))
    const made = rows.length ? (await write({ rows: rows.map((cells) => ({ cells })), addOptions: true })).rows : []
    const url = `${BASE}/p/${projectId}/n/${nodeId}`
    await page.goto(url)
    await grid(page).waitFor()
    return {
      url,
      ids: made.map((r) => r.rowId),
      schema,
      write,
      cells: async () => (await call<Queried>(api.page, 'database.query', to)).rows.map((r) => r.cells),
    }
  }
  const deleteRow = async (page: Page, row: number) => {
    await page.locator(`.db-body [aria-rowindex="${row + 1}"] .db-gutter`).click()
    await pick(page, '刪除這一列')
  }
  /** Without loading the page anew, which would forget what this tab still has to save. */
  const openFromSidebar = (page: Page, title: string) =>
    page.getByRole('navigation', { name: '側邊欄' }).getByText(title, { exact: true }).click()
  const undoToast = (page: Page) => page.locator('.aina-toast').getByRole('button', { name: '復原' })
  const same = (what: string, got: unknown, want: unknown) =>
    assert(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}`)
  /** Someone with a password of their own, who may edit this project. */
  const person = async (username: string, displayName: string) => {
    const invite = await call<{ path: string }>(api.page, 'admin.create_invite', { username, isAdmin: false })
    const viewer = await open(browser)
    await viewer.page.goto(`${BASE}${invite.path}`)
    await viewer.page.locator('input[name="displayName"]').fill(displayName)
    await viewer.page.locator('input[name="password"]').fill(MING.password)
    await viewer.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(viewer.page)
    await viewer.page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(api.page, 'members.add', { projectId, username, role: 'use' })
    return viewer
  }

  const lost = async (step: Step, ann: Viewer) => {
    await step(ann.page, '打字中別人刪掉那一欄：打的字留在卡片上，可以複製', async () => {
      const { page } = ann
      await ann.context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const it = await situation(page, '刪欄位', [{ 名稱: '清水寺' }], [{ name: '備註', type: 'text' }])
      await (await cell(page, 1, '備註')).click()
      await editor(page).waitFor()
      await page.keyboard.type('早上去比較好')
      await it.schema([{ op: 'delete', column: '備註' }], { discard: true })
      await lookAgain(page)
      const card = page.locator('.db-clash')
      await card.waitFor()
      assert((await card.textContent())?.includes('「備註」'), 'says which column')
      same('the words', await card.getByRole('textbox', { name: '你的版本' }).inputValue(), '早上去比較好')
      await shot(page, 'conflict-gone')
      await card.getByRole('button', { name: '複製' }).click()
      await card.getByText('已複製').waitFor()
      same('copied', await page.evaluate(() => navigator.clipboard.readText()), '早上去比較好')
      await card.getByRole('button', { name: '知道了' }).click()
      await card.waitFor({ state: 'detached' })
    })

    await step(ann.page, '打字中別人改了那一欄的類型：放不進去的字可以複製，不給一定會失敗的「保留我的」', async () => {
      const { page } = ann
      const it = await situation(page, '改類型', [{ 名稱: '清水寺' }], [{ name: '備註', type: 'text' }])
      await (await cell(page, 1, '備註')).click()
      await editor(page).waitFor()
      await page.keyboard.type('早上去比較好')
      await it.schema([{ op: 'retype', column: '備註', type: 'number' }])
      await lookAgain(page)
      await until('the new type', async () =>
        ((await header(page, '備註').getAttribute('aria-label')) ?? '').includes('數字'),
      )
      await page.keyboard.press('Enter')
      const card = page.locator('.db-clash')
      await card.waitFor()
      same('the words', await card.getByRole('textbox', { name: '你的版本' }).inputValue(), '早上去比較好')
      assert((await card.getByRole('button', { name: '保留我的' }).count()) === 0, 'nothing offered that cannot work')
      await card.getByText('已經改成數字').waitFor()
      assert((await page.locator('.db-status[data-state="failed"]').count()) === 0, 'and nothing failed')
      await shot(page, 'conflict-retyped')
      await card.getByRole('button', { name: '知道了' }).click()
      await card.waitFor({ state: 'detached' })
    })

    await step(ann.page, '打到一半沒按 Enter 就關分頁：會先問，打的字也存進去了', async () => {
      const it = await situation(ann.page, '關分頁', [{ 名稱: '清水寺' }], [{ name: '預算', type: 'number' }])
      const page = await ann.context.newPage()
      let asked = 0
      page.on('dialog', (d) => {
        asked++
        void d.dismiss()
      })
      const tryToClose = async () => {
        await page.close({ runBeforeUnload: true })
        await new Promise((r) => setTimeout(r, 400))
      }
      await page.goto(it.url)
      await grid(page).waitFor()
      await (await cell(page, 1, '預算')).click()
      await editor(page).waitFor()
      await page.keyboard.type('一千')
      await tryToClose()
      assert(asked === 1 && !page.isClosed(), `asked with something that cannot be saved: ${asked}`)
      same('still there', await editor(page).inputValue(), '一千')
      await page.keyboard.press('Escape')
      await (await cell(page, 1, '名稱')).click()
      await editor(page).waitFor()
      await page.keyboard.type('（早上）')
      await tryToClose()
      assert(Number(asked) === 2 && !page.isClosed(), `asked with words not saved yet: ${asked}`)
      await until('the words saved', async () => (await it.cells())[0]?.名稱 === '清水寺（早上）')
      await saved(page)
      await (await cell(page, 1, '名稱')).click()
      await editor(page).waitFor()
      await tryToClose()
      assert(page.isClosed() && Number(asked) === 2, 'an open cell with nothing typed does not ask')
    })

    await step(ann.page, '新增列後馬上刪掉（慢網路）：那一列不會自己回來', async () => {
      const { page } = ann
      const it = await situation(page, '新增後刪除', [{ 名稱: '清水寺' }])
      const writes = '**/api/actions/database.save_rows'
      await page.route(writes, async (r) => {
        await new Promise((x) => setTimeout(x, 900))
        await r.continue()
      })
      await page.locator('.db-add-row').click()
      await editor(page).waitFor()
      await page.keyboard.press('Escape')
      await deleteRow(page, 2)
      await saved(page)
      await readAgain(page, 'database.rows')
      await page.unroute(writes)
      same('on the server', await it.cells(), [{ 名稱: '清水寺' }])
      assert((await page.locator('.db-body .db-row').count()) === 1, 'and on screen')
      await dismissToasts(page)
    })

    await step(ann.page, '剛打的字，馬上刪列再按「復原」：字也回來', async () => {
      const { page } = ann
      const it = await situation(page, '刪除後復原', [{ 名稱: '清水寺' }, { 名稱: '嵐山' }])
      const reads = '**/api/actions/database.rows'
      await page.route(reads, async (r) => {
        await new Promise((x) => setTimeout(x, 1200))
        await r.continue().catch(() => {})
      })
      await (await cell(page, 1, '名稱')).click()
      await editor(page).waitFor()
      // A read is under way, so what is typed now has to wait behind it.
      await Promise.all([page.waitForRequest(reads), lookAgain(page)])
      await page.keyboard.type('（剛打的字）')
      await page.keyboard.press('Enter')
      await deleteRow(page, 1)
      await until('the row gone', async () => (await cellText(page, 1, '名稱')) === '嵐山')
      await saved(page)
      await undoToast(page).click()
      await until('the words back', async () => (await cellText(page, 1, '名稱')) === '清水寺（剛打的字）')
      await page.unroute(reads)
      await until('and saved', async () => (await it.cells())[0]?.名稱 === '清水寺（剛打的字）')
      same('nothing else changed', await it.cells(), [{ 名稱: '清水寺（剛打的字）' }, { 名稱: '嵐山' }])
      await dismissToasts(page)
    })

    await step(ann.page, '日期欄看得懂「4/1」；看不懂的字會說沒有存進去', async () => {
      const { page } = ann
      const it = await situation(page, '日期', [{ 名稱: '清水寺', 日期: '2025-12-31' }, { 名稱: '嵐山' }])
      const field = panel(page).getByLabel('日期', { exact: true })
      const elsewhere = () => page.mouse.click(1000, 700)
      await (await cell(page, 1, '日期')).click()
      await field.fill('過幾天')
      await elsewhere()
      await page.locator('.aina-toast').getByText('「過幾天」沒有存進去').waitFor()
      same('the old date stays', (await it.cells())[0]?.日期, '2025-12-31')
      await dismissToasts(page)
      await panel(page).waitFor({ state: 'detached' })
      await (await cell(page, 1, '日期')).click()
      await field.fill('4/1')
      await elsewhere()
      await until('in the year the cell has', async () => (await cellText(page, 1, '日期')).startsWith('2025/4/1 '))
      await panel(page).waitFor({ state: 'detached' })
      await (await cell(page, 2, '日期')).click()
      await field.fill('４月２日 9:30')
      await page.keyboard.press('Enter')
      const year = new Date().getFullYear()
      await until('else in this one', async () => (await it.cells())[1]?.日期 === `${year}-04-02T09:30`)
    })

    await step(ann.page, '確認要清掉幾格的時候別人又填了值：先更新數字再問一次，不會多清', async () => {
      const { page } = ann
      const it = await situation(page, '確認', [{ 名稱: 'a', 日期: '2026-01-01' }, { 名稱: 'b' }, { 名稱: 'c' }])
      await header(page, '日期').click()
      await pick(page, '刪除欄位')
      const dialog = page.getByRole('alertdialog')
      await dialog.getByText('這一欄有 1 格有內容').waitFor()
      await it.write({
        rows: [
          { rowId: it.ids[1], cells: { 日期: '2026-02-02' } },
          { rowId: it.ids[2], cells: { 日期: '2026-03-03' } },
        ],
      })
      await readAgain(page, 'database.rows')
      await dialog.getByRole('button', { name: '刪除' }).click()
      await dialog.getByText('這一欄有 3 格有內容').waitFor()
      await dialog.getByText('剛才有人改了這一欄').waitFor()
      same('nothing cleared yet', (await it.cells()).filter((c) => c.日期).length, 3)
      await shot(page, 'confirm-again')
      await dialog.getByRole('button', { name: '刪除' }).click()
      await header(page, '日期').waitFor({ state: 'detached' })
      await dismissToasts(page)
    })
  }
  const people = async (step: Step, ann: Viewer) => {
    await step(
      ann.page,
      '登出後換人登入：前一個人沒存到的修改不會用後一個人的名字存進去；同一個人回來就馬上存好',
      async () => {
        const ming = await person('ming2', '小明二')
        const hua = await person('hua', '小華')
        try {
          const { page } = ming
          const it = await situation(page, '換人登入', [{ 名稱: '清水寺' }])
          await dismissNotice(page)
          const writes = '**/api/actions/database.save_rows'
          const login = async (username: string) => {
            await page.locator('input[name="username"]').fill(username)
            await page.locator('input[name="password"]').fill(MING.password)
            await page.getByRole('button', { name: '登入', exact: true }).click()
          }
          /** Leaves with an edit that failed `tries` times more, after two seconds and then four. The next is after twice that. */
          const typeAndLeave = async (words: string, tries: 1 | 2) => {
            let failed = 0
            await page.route(writes, async (r) => {
              failed++
              await r.abort()
            })
            await (await cell(page, 1, '名稱')).click()
            await editor(page).waitFor()
            await page.keyboard.press(`${mod}+A`)
            await page.keyboard.type(words)
            await page.keyboard.press('Enter')
            await page.locator('.db-status[data-state="offline"]').waitFor()
            await until('the tries that fail', async () => failed > tries)
            const last = Date.now()
            await page
              .getByRole('button', { name: /小明二/ })
              .first()
              .click()
            await page.getByRole('menuitem', { name: '登出' }).click()
            await page.locator('input[name="username"]').waitFor()
            await page.unroute(writes)
            return last + 2000 * 2 ** tries
          }
          await typeAndLeave('小明二改的', 2)
          await login('ming2')
          await openFromSidebar(page, '換人登入')
          const back = Date.now()
          await until('saved once the same person is back', async () => (await it.cells())[0]?.名稱 === '小明二改的')
          assert(Date.now() - back < 1000, `at once, not at the next retry: ${Date.now() - back} ms`)

          const nextTry = await typeAndLeave('小明二沒存到的', 1)
          // Who is signed in now is not answered before the next try is due: the edits must not go out meanwhile.
          const me = '**/api/actions/account.me'
          const heldUntil = nextTry + 1000
          await page.route(me, async (r) => {
            await new Promise((x) => setTimeout(x, Math.max(0, heldUntil - Date.now())))
            await r.continue().catch(() => {})
          })
          const told = page.waitForResponse(me)
          await login('hua')
          await told
          await page.waitForTimeout(1500)
          same('nothing saved under another name', await it.cells(), [{ 名稱: '小明二改的' }])
        } finally {
          await ming.close()
          await hua.close()
        }
      },
    )
  }
  const gone = async (step: Step, ann: Viewer) => {
    await step(ann.page, '格子打開還沒打字，別人刪掉那一列或那一欄：焦點移到旁邊，鍵盤照常能用', async () => {
      const { page } = ann
      const rows = [{ 名稱: 'a' }, { 名稱: 'b' }, { 名稱: 'c' }]
      const it = await situation(page, '列不見了', rows, [{ name: '備註', type: 'text' }])
      await (await cell(page, 2, '名稱')).click()
      await editor(page).waitFor()
      await it.write({ deletes: [it.ids[1]] })
      await until('the row gone', async () => (await page.locator('.db-body .db-row').count()) === 2)
      await until('focus on the row that took its place', async () => (await focusedAt(page)) === '2|名稱')
      await page.keyboard.press('ArrowUp')
      await until('the arrows work', async () => (await focusedAt(page)) === '1|名稱')
      assert((await page.locator('.db-clash').count()) === 0, 'nothing was typed, so nothing to say')
      await (await cell(page, 2, '備註')).click()
      await editor(page).waitFor()
      await it.schema([{ op: 'delete', column: '備註' }])
      await header(page, '備註').waitFor({ state: 'detached' })
      await until('focus on a column that is left', async () => (await focusedAt(page)) === '2|名稱')
      await page.keyboard.press('ArrowRight')
      await until('the arrows still work', async () => (await focusedAt(page)) === '2|日期')
      await page.keyboard.press('Enter')
      await panel(page).waitFor()
      await it.write({ deletes: [it.ids[2]] })
      await until('the row gone', async () => (await page.locator('.db-body .db-row').count()) === 1)
      await page.keyboard.press('Escape')
      await panel(page).waitFor({ state: 'detached' })
      await until('focus back in the table', async () => (await focusedAt(page)) === '1|日期')
      await page.keyboard.press('ArrowLeft')
      await until('and the arrows', async () => (await focusedAt(page)) === '1|名稱')
    })

    await step(ann.page, '刪掉的那一列別人剛改過：先給看改了什麼，再選要留著還是刪掉', async () => {
      const { page } = ann
      const it = await situation(page, '刪除撞到修改', [{ 名稱: '清水寺' }, { 名稱: '嵐山' }])
      const reads = '**/api/actions/database.rows'
      const deleteUnread = async (row: number, cells: object) => {
        await page.route(reads, (r) => r.abort())
        await it.write({ rows: [{ rowId: it.ids[row - 1], cells }] })
        await deleteRow(page, row)
        await page.unroute(reads)
      }
      const card = page.locator('.db-clash')
      await deleteUnread(1, { 日期: '2026-04-01' })
      await card.waitFor()
      const words = (await card.textContent()) ?? ''
      for (const w of ['清水寺', '小安', '日期', '2026-04-01']) assert(words.includes(w), `${w}: ${words}`)
      await until('the row is back meanwhile', async () => (await cellText(page, 1, '名稱')) === '清水寺')
      same('and was not deleted', (await it.cells()).length, 2)
      await page.locator('.aina-toast').waitFor({ state: 'detached' })
      await shot(page, 'conflict-deleted')
      await card.getByRole('button', { name: '留著' }).click()
      await card.waitFor({ state: 'detached' })
      await dismissToasts(page)
      await deleteUnread(2, { 日期: '2026-04-02' })
      await card.getByRole('button', { name: '還是刪掉' }).click()
      await card.waitFor({ state: 'detached' })
      await until('deleted', async () => (await it.cells()).length === 1)
      same('the other stays', await it.cells(), [{ 名稱: '清水寺', 日期: '2026-04-01' }])
      await dismissToasts(page)
    })

    await step(ann.page, '只能看的人自己的篩選，拿到「使用」後不會變成大家的', async () => {
      const lan = await person('lan', '小蘭')
      try {
        const { page } = lan
        const { members } = await call<{ members: { userId: string; username: string }[] }>(ann.page, 'members.list', {
          projectId,
        })
        const userId = members.find((m) => m.username === 'lan')?.userId
        await call(ann.page, 'members.set_role', { projectId, userId, role: 'view' })
        const it = await situation(page, '自己的篩選', [{ 名稱: '清水寺' }, { 名稱: '嵐山' }])
        await dismissNotice(page)
        await header(page, '名稱').click()
        await pick(page, '用這一欄篩選')
        await page.getByLabel('值', { exact: true }).fill('嵐')
        await page.getByText('2 列中的 1 列').waitFor()
        await page.keyboard.press('Escape')
        await call(ann.page, 'members.set_role', { projectId, userId, role: 'use' })
        // Signing in again reads the new role without loading the page anew.
        await page.getByRole('button', { name: /小蘭/ }).first().click()
        await page.getByRole('menuitem', { name: '登出' }).click()
        await page.locator('input[name="username"]').fill('lan')
        await page.locator('input[name="password"]').fill(MING.password)
        await page.getByRole('button', { name: '登入', exact: true }).click()
        await openFromSidebar(page, '自己的篩選')
        await page.locator('.db-add-row').waitFor()
        await page.getByText('共 2 列').waitFor()
        // Longer than a filter waits before it is saved for everyone.
        await page.waitForTimeout(1000)
        await ann.page.goto(it.url)
        await ann.page.getByText('共 2 列').waitFor()
      } finally {
        await lan.close()
      }
    })

    await step(ann.page, '手機寬度：很長的選項名稱不會把選單撐出畫面', async () => {
      const long = `${'京都的'.repeat(30)}景點`
      await situation(ann.page, '長選項', [{ 名稱: '清水寺', 類別: long }])
      const phone = await open(browser, { mobile: true, scheme: 'dark', state: await ann.context.storageState() })
      try {
        const { page } = phone
        await page.goto(ann.page.url())
        await grid(page).waitFor()
        await (await cell(page, 1, '類別')).tap()
        await page.getByRole('option').first().waitFor()
        await calm(page, 600)
        const out = await panel(page).evaluate((el) =>
          [...el.querySelectorAll('input, .db-option, .db-chip, .db-unpick, .db-option-on')]
            .map((x) => ({ is: x.className || x.tagName, right: x.getBoundingClientRect().right }))
            .filter((x) => x.right > window.innerWidth),
        )
        same('nothing past the edge of the screen', out, [])
        await shot(page, 'mobile-long-option')
      } finally {
        await phone.close()
      }
    })
  }
  const state = await api.context.storageState()
  await Promise.all([
    people(step, await open(browser, { state })),
    lost(track(), await open(browser, { state })),
    gone(track(), await open(browser, { state })),
  ])
}

await Promise.all([filledIn(PORT), rearranged(PORT + 1), seenByOthers(PORT + 2), crossed(PORT + 3)])
finish()
