/**
 * The tables of a database in headless Chromium, against a real server, a real MCP client and a real `git
 * push`. 小安 adds a second table behind the first and names it with an input method; what goes into one
 * stays out of the other. Tables are renamed, copied, dragged, deleted and brought back with their rows;
 * the views of one are a button apart from the tabs. Two people work in two tables, and one takes the
 * other's away. An agent makes three tables that point at each other in one go, writes to them together and
 * joins them. A workbook becomes two tables, comes out as one file and as one table. A web page lists,
 * writes, conflicts and watches by table. 小明 may only look. A phone, in the dark.
 *
 * Screenshots go to web/out/database-tables/, the chosen ones to docs/decisions/assets/database-tables-*.png.
 * Exits non-zero on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-database-tables.ts    after `bun run build:web`
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import ExcelJS from 'exceljs'
import { chromium, type FrameLocator, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  assert,
  call,
  checkIconsOpaque,
  connect,
  createScript,
  dismissToasts,
  lookAgain,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
  typeAsRead,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3987)
const BASE = `http://localhost:${PORT}`
const PROJECT = '京都旅行'
const AGENT = 'Rakazo'
const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-3' }

const { step, open, shot, finish } = createScript({
  name: 'database-tables',
  // A write refused over a name that is taken, a table someone else took away.
  expected: /Failed to load resource: the server responded with a status of (404|409|422)/,
  pictures: {
    tables: 'database-tables',
    menu: 'database-tables-menu',
    views: 'database-tables-views',
    import: 'database-tables-import',
    app: 'database-tables-app',
    'mobile-dark': 'database-tables-mobile-dark',
  },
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

type Tables = { tables: { nodeId: string; id: string; name: string }[] }
type Queried = { table: string; total: number; rows: { rowId: string; cells: Record<string, unknown> }[] }

const work = mkdtempSync(join(tmpdir(), 'aina-verify-tables-'))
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
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    const more = (b: Buffer) => {
      out += b.toString()
    }
    proc.stdout.on('data', more)
    proc.stderr.on('data', more)
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${out}`))))
  })

/** An order with its lines, written together, and a line whose number two pages may change at once. */
const orderApp = (id: string) => `import { type AinaError, database, links, newRowId, useRows } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

const shop = database('${id}')

function App() {
  const lines = useRows({ database: '${id}', table: '明細' })
  const orders = useRows({ database: '${id}', table: '訂單' }, { sort: [{ column: '編號', direction: 'asc' }] })
  const [names, setNames] = useState<string[]>([])
  const [said, setSaid] = useState('')
  useEffect(() => {
    void shop.tables().then((all) => setNames(all.map((t) => t.name)))
  }, [])
  const order = async () => {
    const rowId = newRowId()
    await shop.writeTables([
      { table: '訂單', rows: [{ rowId, create: true, cells: { 編號: 'B002' } }] },
      { table: '明細', rows: [{ cells: { 品項: '煎茶', 數量: 1, 訂單: [rowId] } }] },
    ])
    setSaid('已送出')
  }
  const half = async () => {
    try {
      await shop.writeTables([
        { table: '訂單', rows: [{ cells: { 編號: '不該留下' } }] },
        { table: '明細', rows: [{ cells: { 沒有這欄: '1' } }] },
      ])
    } catch (e) {
      setSaid((e as AinaError).code + '：' + (e as AinaError).issues.map((i) => i.message).join())
    }
  }
  const more = (rowId: string) =>
    shop.table('明細').change(rowId, (cells) => ({ 數量: Number(cells.數量 ?? 0) + 1 }))
  const drop = async () => {
    const { base, token } = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="aina-app"]')!.content)
    const r = await fetch(base + '_aina/api/database.change_tables', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ nodeId: '${id}', basis: 1, ops: [{ op: 'delete', table: '訂單' }] }),
    })
    setSaid('刪除資料表：' + r.status)
  }
  return (
    <main>
      <h1>點餐</h1>
      <p className="muted">{names.join('、')}</p>
      <table>
        <thead><tr><th>品項</th><th>數量</th><th>訂單</th></tr></thead>
        <tbody>
          {lines.data?.rows.map((r) => (
            <tr key={r.rowId}>
              <td>{r.cells.品項}</td>
              <td>{r.cells.數量} <button type="button" onClick={() => void more(r.rowId)}>加一</button></td>
              <td>{links(r.cells.訂單).map((l) => l.name).join()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{orders.data?.total} 張訂單</p>
      <p>
        <button type="button" onClick={() => void order()}>送出訂單</button>{' '}
        <button type="button" onClick={() => void half()}>送出寫錯的</button>{' '}
        <button type="button" onClick={() => void drop()}>刪除資料表</button>
      </p>
      <p role="status">{said}</p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
`

const dataDir = join(work, 'data')
mkdirSync(dataDir)
const server = startServer(dataDir, PORT, {})
try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  let projectId = ''
  let trip = ''
  let mcp = null as Client | null
  let token = ''

  const act = async <T>(action: string, input: object) => {
    const { basis } = await call<{ basis: number }>(ann.page, 'projects.get', { projectId })
    return call<T>(ann.page, action, { projectId, basis, ...input })
  }
  const createNode = async (kind: string, title: string) =>
    (await act<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const tablesOf = async (nodeId: string) =>
    (await call<Tables>(ann.page, 'database.table_names', { projectId, nodeId })).tables
  const query = (nodeId: string, table: string) =>
    call<Queried>(ann.page, 'database.query', { projectId, nodeId, table })
  const url = (nodeId: string) => `${BASE}/p/${projectId}/n/${nodeId}`

  const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
  const tabs = (page: Page) => page.getByRole('tab').allTextContents()
  const showing = (page: Page, name: string) =>
    page.locator(`[role="tab"][aria-selected="true"]`, { hasText: name }).waitFor()
  const cell = (page: Page, row: number, col = 2) =>
    page.locator(`.db-body [aria-rowindex="${row + 1}"] [aria-colindex="${col}"]`)
  const grid = (page: Page) => page.getByRole('grid', { name: '資料表格' })
  const naming = (page: Page) => page.locator('.db-tabs input')
  const saved = (page: Page) => page.locator('.save-status [data-state="saved"]').waitFor()
  const texts = async (page: Page) =>
    (await page.locator('.db-body [aria-rowindex] [aria-colindex="2"]').allTextContents()).filter(Boolean)
  const typeInto = async (page: Page, row: number, words: string) => {
    await cell(page, row).click()
    await page.keyboard.type(words)
    await page.keyboard.press('Enter')
    await until(`${words} in the cell`, async () => ((await cell(page, row).textContent()) ?? '').includes(words))
  }

  await step(ann.page, '新資料庫有一張表；加號多一張空的，直接改名，用輸入法選字的 Enter 不會送出', async () => {
    const { page } = ann
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    trip = await createNode('database', '京都')
    await page.goto(url(trip))
    await grid(page).waitFor()
    assert(JSON.stringify(await tabs(page)) === '["資料表 1"]', JSON.stringify(await tabs(page)))
    await page.getByRole('button', { name: '新增列' }).first().click()
    await typeInto(page, 1, '清水寺')
    await saved(page)
    await page.getByRole('button', { name: '新增資料表' }).click()
    await naming(page).waitFor()
    assert((await naming(page).inputValue()) === '資料表 2', 'a name to start from')
    const { cdp } = ann
    for (const [text, end] of [
      ['ㄇㄟˇㄕˊ', 4],
      ['美食', 2],
    ] as const) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: end, selectionEnd: end })
    }
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 }
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter })
    await cdp.send('Input.insertText', { text: '美食' })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
    assert((await naming(page).inputValue()) === '美食', await naming(page).inputValue())
    await page.keyboard.press('Enter')
    await showing(page, '美食')
    await until('the name kept', async () => (await tablesOf(trip)).map((t) => t.name).join() === '資料表 1,美食')
  })

  await step(ann.page, '兩張表的內容互不相干：第二張是空的，寫進去的不會出現在第一張', async () => {
    const { page } = ann
    assert((await texts(page)).length === 0, 'the new one is empty')
    await page.getByRole('button', { name: '新增列' }).first().click()
    await typeInto(page, 1, '錦市場')
    await saved(page)
    const [first, second] = await tablesOf(trip)
    await until('the address names the table', async () => page.url().includes(`table=${second?.id}`))
    await tab(page, '資料表 1').click()
    await showing(page, '資料表 1')
    await until('its own row', async () => (await texts(page)).join() === '清水寺')
    await tab(page, '美食').click()
    await until('and the other', async () => (await texts(page)).join() === '錦市場')
    assert((await query(trip, '資料表 1')).rows.length === 1, 'one row in the first')
    assert((await query(trip, '美食')).rows.length === 1, 'one row in the second')
    // An address given to somebody opens that table; without one, the table last looked at.
    await page.goto(`${url(trip)}?table=${first?.id}`)
    await showing(page, '資料表 1')
    await page.goto(url(trip))
    await showing(page, '資料表 1')
  })

  await step(ann.page, '分頁再按一下或按右鍵開選單：改名、複製欄位；重複的名稱被退回', async () => {
    const { page } = ann
    /** Someone else renames the second table, which draws the tabs and the toolbar again. */
    const second = (await tablesOf(trip))[1]?.id
    const renamed = async (name: string) => {
      await act('database.change_tables', { nodeId: trip, ops: [{ op: 'rename', table: second, name }] })
      await lookAgain(page)
    }
    await tab(page, '資料表 1').click()
    await pick(page, '改名')
    await naming(page).waitFor()
    await typeAsRead(page, () => renamed('吃的'), naming(page), '景點')
    await page.keyboard.press('Enter')
    await tab(page, '景點').waitFor()
    await tab(page, '吃的').waitFor()
    await page.getByRole('columnheader', { name: '新增欄位' }).click()
    const columnName = page.getByLabel('名稱', { exact: true })
    await columnName.waitFor()
    await typeAsRead(page, () => renamed('美食'), columnName, '門票')
    await page.locator('.db-type', { hasText: '數字' }).click()
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await page.getByRole('columnheader', { name: '門票，' }).waitFor()
    await tab(page, '美食').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '改名' }).waitFor()
    await shot(page, 'menu')
    await pick(page, '改名')
    await naming(page).fill('景點')
    await page.keyboard.press('Enter')
    await page.locator('.aina-toast').getByText(/景點/).waitFor()
    await until('the old name', async () => (await tabs(page)).join() === '景點,美食')
    await dismissToasts(page)
    await tab(page, '景點').click()
    await pick(page, '複製欄位和版面')
    await naming(page).waitFor()
    await naming(page).fill('明年再去')
    await page.keyboard.press('Enter')
    await showing(page, '明年再去')
    await page.getByRole('columnheader', { name: '門票，' }).waitFor()
    assert((await texts(page)).length === 0, 'columns, not rows')
    assert((await tabs(page)).join() === '景點,明年再去,美食', (await tabs(page)).join())
    await dismissToasts(page)
  })

  await step(ann.page, '拖曳和選單都能排序；鍵盤用方向鍵走分頁，Enter 才打開，F2 改名', async () => {
    const { page } = ann
    const [from, to] = [await tab(page, '明年再去').boundingBox(), await tab(page, '美食').boundingBox()]
    assert(from && to, 'both tabs on screen')
    await page.mouse.move(from.x + 20, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width - 4, to.y + to.height / 2, { steps: 6 })
    await shot(page, 'drag')
    await page.mouse.up()
    await until('dragged to the end', async () => (await tabs(page)).join() === '景點,美食,明年再去')
    assert((await page.getByRole('menu').count()) === 0, 'a drag is not a press')
    await until('kept', async () => (await tablesOf(trip)).map((t) => t.name).join() === '景點,美食,明年再去')
    await tab(page, '明年再去').focus()
    await page.keyboard.press('Home')
    assert(await tab(page, '景點').evaluate((el) => el === document.activeElement), 'on the first tab')
    await showing(page, '明年再去')
    await page.keyboard.press('Enter')
    await showing(page, '景點')
    await page.keyboard.press('F2')
    await naming(page).waitFor()
    await page.keyboard.press('Escape')
    // One that is open already, whose first press opens its menu, and one that is not.
    for (const name of ['景點', '美食']) {
      await tab(page, name).dblclick()
      await naming(page).and(page.locator(':focus')).waitFor()
      assert((await page.getByRole('menu').count()) === 0, 'no menu in the way')
      await page.keyboard.type(`${name}清單`)
      await page.keyboard.press('Enter')
      await tab(page, `${name}清單`).dblclick()
      await page.keyboard.type(name)
      await page.keyboard.press('Enter')
      await tab(page, name).waitFor()
    }
    await tab(page, '景點').click()
    await showing(page, '景點')
  })

  await step(ann.page, '刪除一張表會切到旁邊那張；復原後列、欄位、位置都回來', async () => {
    const { page } = ann
    await tab(page, '美食').click()
    await showing(page, '美食')
    await tab(page, '美食').click()
    await pick(page, '刪除')
    await until('gone', async () => (await tabs(page)).join() === '景點,明年再去')
    await page.locator('[role="tab"][aria-selected="true"]').waitFor()
    await page.locator('.aina-toast').getByRole('button', { name: '復原' }).click()
    await until('back in its place', async () => (await tabs(page)).join() === '景點,美食,明年再去')
    await showing(page, '美食')
    await until('with its row', async () => (await texts(page)).join() === '錦市場')
    await dismissToasts(page)
  })

  await step(ann.page, '版面是分頁下面的一顆選單，不和資料表混在一起；換表後各有各的版面', async () => {
    const { page } = ann
    await tab(page, '景點').click()
    await showing(page, '景點')
    await page.getByRole('button', { name: '版面：表格' }).click()
    await page.getByRole('button', { name: '新增版面' }).click()
    await page.getByRole('menuitem', { name: '月曆', exact: true }).waitFor()
    await pick(page, '月曆')
    await page.getByRole('button', { name: '版面：月曆版面' }).waitFor()
    assert((await tabs(page)).length === 3, 'a view is not a tab')
    await tab(page, '美食').click()
    await page.getByRole('button', { name: '版面：表格' }).waitFor()
    await tab(page, '景點').click()
    await page.getByRole('button', { name: '版面：月曆版面' }).click()
    const views = page.locator('.db-view-list')
    const names = () => views.locator('.db-view-name').allTextContents()
    const grip = views.getByRole('button', { name: '移動版面「月曆版面」' })
    const [from, to] = [await grip.boundingBox(), await views.locator('li').first().boundingBox()]
    assert(from && to, 'both views on screen')
    const lift = async () => {
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 6 })
      await views.locator('li[data-lifted]').waitFor()
    }
    await lift()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await views.locator('li[data-lifted]').waitFor({ state: 'detached' })
    assert((await names()).join() === '表格,月曆版面', 'Escape leaves the list as it was, and open')
    await lift()
    await shot(page, 'views')
    await page.mouse.up()
    await until('dragged to the front', async () => (await names()).join() === '月曆版面,表格')
    await grip.press('ArrowDown')
    await until('back by the keys', async () => (await names()).join() === '表格,月曆版面')
    await grip.press('ArrowUp')
    await until('in front', async () => (await names()).join() === '月曆版面,表格')
    await views.getByRole('button', { name: '表格', exact: true }).click()
    await grid(page).waitFor()
    await page.waitForTimeout(500)
    await page.reload()
    await page.getByRole('button', { name: /^版面：/ }).click()
    await until('kept', async () => (await names()).join() === '月曆版面,表格')
    await page.keyboard.press('Escape')
  })

  await step(ann.page, '兩個人看不同的表；對方刪掉我正在看的，會說一聲並換到還在的表', async () => {
    const { page } = ann
    const other = await open(browser, { state: await ann.context.storageState() })
    try {
      await other.page.goto(url(trip))
      await tab(other.page, '明年再去').click()
      await showing(other.page, '明年再去')
      await tab(page, '景點').click({ button: 'right' })
      await pick(page, '改名')
      await naming(page).fill('要去的地方')
      await page.keyboard.press('Enter')
      await tab(other.page, '要去的地方').waitFor()
      await act('database.change_tables', { nodeId: trip, ops: [{ op: 'delete', table: '明年再去' }] })
      await other.page.locator('.aina-toast').getByText('資料表「明年再去」已經被刪除').waitFor()
      await until('two left there', async () => (await tabs(other.page)).join() === '要去的地方,美食')
      await grid(other.page).waitFor()
      await showing(page, '要去的地方')
    } finally {
      await other.context.close()
    }
    await act('database.change_tables', { nodeId: trip, ops: [{ op: 'rename', table: '要去的地方', name: '景點' }] })
    await tab(page, '景點').waitFor()
  })

  let shop = ''
  await step(ann.page, 'Agent 一次建好三張互相關聯的表、一次寫好兩張，再用表名 JOIN；沒說哪張會被退回', async () => {
    const { page } = ann
    shop = await createNode('database', '訂單系統')
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      ...{ agentId: agent.id, name: null, expiresAt: null },
    })
    token = issued.token
    mcp = await connect(issued.mcpUrl, token)
    const client = mcp
    const at = { projectId, nodeId: shop }
    const write = async <T>(name: string, input: object) => {
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      const out = await tool<T>(client, name, { ...at, basis, reason: '建立訂單系統', ...input })
      assert(out.ok, JSON.stringify(out))
    }
    await write('change_tables', {
      ops: [
        {
          op: 'add',
          name: '訂單',
          columns: [
            { name: '編號', type: 'text' },
            { name: '客人', type: 'relation', table: '客人' },
          ],
        },
        {
          op: 'add',
          name: '明細',
          columns: [
            { name: '品項', type: 'text' },
            { name: '數量', type: 'number' },
            { name: '訂單', type: 'relation', table: '訂單' },
          ],
        },
        { op: 'add', name: '客人', columns: [{ name: '姓名', type: 'text' }] },
        { op: 'delete', table: '資料表 1' },
      ],
    })
    assert((await tablesOf(shop)).map((t) => t.name).join() === '訂單,明細,客人', 'all three, in order')
    const [guest, order] = [`row_${'g'.repeat(20)}`, `row_${'o'.repeat(20)}`]
    await write('write_tables', {
      writes: [
        { table: '客人', rows: [{ rowId: guest, create: true, cells: { 姓名: '小明' } }] },
        { table: '訂單', rows: [{ rowId: order, create: true, cells: { 編號: 'A001', 客人: [guest] } }] },
        { table: '明細', rows: [{ cells: { 品項: '抹茶', 數量: 2, 訂單: [order] } }] },
      ],
    })
    const unsaid = JSON.stringify(await tool(client, 'query_table', at))
    assert(unsaid.includes('訂單、明細、客人'), unsaid)
    const listed = must(
      await tool<{ databases: { nodeId: string; tables: { table: string; sql: string }[] }[] }>(client, 'list_tables', {
        projectId,
      }),
    )
    const names = Object.fromEntries(
      (listed.databases.find((d) => d.nodeId === shop)?.tables ?? []).map((t) => [t.table, t.sql]),
    )
    const joined = must(
      await tool<{ rows: unknown[][] }>(client, 'query_sql', {
        projectId,
        sql: `SELECT g."姓名", o."編號", d."品項", d."數量" FROM ${names.明細} d
        JOIN ${names.訂單} o ON EXISTS (SELECT 1 FROM json_each(d."訂單") WHERE value = o."_row_id")
        JOIN ${names.客人} g ON EXISTS (SELECT 1 FROM json_each(o."客人") WHERE value = g."_row_id")`,
      }),
    )
    assert(JSON.stringify(joined.rows) === '[["小明","A001","抹茶",2]]', JSON.stringify(joined.rows))
    await page.goto(url(shop))
    await tab(page, '明細').click()
    await page.locator('.db-body').getByText('A001').waitFor()
    await shot(page, 'tables')
  })

  await step(ann.page, '匯入有兩個工作表的 Excel 變成一個資料庫兩張表；匯出全部或只匯出一張', async () => {
    const { page } = ann
    const book = new ExcelJS.Workbook()
    book.addWorksheet('飯店').addRows([
      ['名稱', '價錢'],
      ['町家', 8000],
      ['旅館', 12000],
    ])
    book.addWorksheet('交通').addRows([
      ['路線', '日期'],
      ['新幹線', '2026/4/1'],
    ])
    book.addWorksheet('筆記').addRows([['記得帶傘']])
    const buffer = Buffer.from(await book.xlsx.writeBuffer())
    const file = {
      name: '住宿.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer,
    }
    const item = (title: string) => page.getByRole('treeitem', { name: title, exact: true })
    const upload = async (title: string, menuItem: string) => {
      await item(title).click({ button: 'right' })
      const chooser = page.waitForEvent('filechooser')
      await pick(page, menuItem)
      await (await chooser).setFiles([file])
    }
    await page.goto(url(trip))
    await grid(page).waitFor()
    const dialog = page.getByRole('dialog')
    const submit = dialog.getByRole('button', { name: '匯入', exact: true })
    await upload('京都', '匯入資料…')
    await dialog.getByLabel(/^放到/).selectOption({ label: '新的資料表' })
    await dialog.getByRole('checkbox', { name: '匯入工作表「筆記」' }).uncheck()
    await dialog.getByRole('button', { name: '飯店', exact: true }).click()
    await dialog.getByText('町家').waitFor()
    await shot(page, 'import')
    await submit.click()
    await dialog.waitFor({ state: 'hidden' })
    await until('two more tabs', async () => (await tabs(page)).join() === '景點,美食,飯店,交通')
    await showing(page, '飯店')
    await until('its rows', async () => (await texts(page)).join() === '町家,旅館')
    assert((await query(trip, '交通')).rows[0]?.cells.日期 === '2026-04-01', 'a real date')
    await dismissToasts(page)

    const download = async (table?: string) => {
      await item('京都').click({ button: 'right' })
      await pick(page, '匯出…')
      if (table) await dialog.getByLabel('資料表').selectOption({ label: table })
      const arriving = page.waitForEvent('download')
      await dialog.getByRole('button', { name: '下載', exact: true }).click()
      const got = await arriving
      const out = new ExcelJS.Workbook()
      await out.xlsx.readFile(await got.path())
      // Not the one in the corner: that is there from the start, and goes with a dialog that closes by itself.
      const close = dialog.locator('.aina-dialog-body').getByRole('button', { name: '關閉', exact: true })
      if (await close.isVisible()) await close.click()
      await dialog.waitFor({ state: 'hidden' })
      return [got.suggestedFilename(), out.worksheets.map((w) => w.name).join()].join('：')
    }
    const all = await download()
    assert(all === '京都.xlsx：景點,美食,飯店,交通', all)
    const only = await download('飯店')
    assert(only === '京都 - 飯店.xlsx：飯店', only)
    await dismissToasts(page)
  })

  await step(ann.page, '關聯可以連到同一個資料庫的另一張表，或別的資料庫裡的一張', async () => {
    const { page } = ann
    await showing(page, '飯店')
    await page.getByRole('columnheader', { name: '新增欄位' }).click()
    await page.getByLabel('名稱', { exact: true }).fill('附近')
    await page.locator('.db-type', { hasText: '關聯' }).click()
    const target = page.getByLabel('連到哪張資料表')
    const groups = await target
      .locator('optgroup')
      .evaluateAll((all) =>
        all.map((g) => `${(g as HTMLOptGroupElement).label}:${[...g.children].map((o) => o.textContent).join('/')}`),
      )
    assert(groups.length === 2 && groups.some((g) => g.startsWith('訂單系統:')), groups.join(' '))
    await target.selectOption({ label: '景點' })
    await shot(page, 'relation')
    await page.getByRole('button', { name: '新增', exact: true }).click()
    await page.getByRole('columnheader', { name: '附近，' }).waitFor()
    await tab(page, '景點').click()
    await page.getByRole('columnheader', { name: '飯店・附近，' }).waitFor()
  })

  await step(
    ann.page,
    '網頁列出資料表、一次寫好訂單和明細；寫錯一半都不留；同時加一不會少算；不能刪資料表',
    async () => {
      assert(mcp, 'no MCP client')
      const client = mcp
      const node = await createNode('app', '點餐')
      type Overview = { repo: string; folder: string; versions: { buildId: string }[]; live: { url: string } | null }
      const overview = async () => must(await tool<Overview>(client, 'get_app', { projectId, nodeId: node }))
      const { repo, folder } = await overview()
      const clone = join(work, 'clone')
      await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
      writeFileSync(join(clone, folder, 'aina.json'), ainaJson({ write: [shop] }))
      writeFileSync(join(clone, folder, 'src/main.tsx'), orderApp(shop))
      await git(clone, 'add', '-A')
      await git(clone, 'commit', '-qm', '點餐')
      const said = await git(clone, 'push', 'origin', 'main')
      assert(said.includes('建置成功'), said)
      const live = (await overview()).live?.url ?? ''

      const tabs = [await ann.context.newPage(), await ann.context.newPage()] as const
      const [one, two] = [tabs[0].frameLocator('iframe.app-alone'), tabs[1].frameLocator('iframe.app-alone')]
      for (const [i, p] of [one, two].entries()) {
        tabs[i]?.setDefaultTimeout(10000)
        await tabs[i]?.goto(live)
        await p.getByRole('cell', { name: '抹茶' }).waitFor()
      }
      await one.getByText('訂單、明細、客人').waitFor()
      await one.getByRole('button', { name: '送出訂單' }).click()
      await one.getByRole('cell', { name: 'B002' }).waitFor()
      // The other page watches the same tables.
      await two.getByRole('cell', { name: '煎茶' }).waitFor()
      await two.getByText('2 張訂單').waitFor()
      await one.getByRole('button', { name: '送出寫錯的' }).click()
      await one
        .getByRole('status')
        .getByText(/^invalid：.*沒有這欄/)
        .waitFor()
      assert((await query(shop, '訂單')).total === 2, 'nothing of the half that was right')
      const plus = (p: FrameLocator) => p.getByRole('row', { name: /抹茶/ }).getByRole('button', { name: '加一' })
      // Both count from what they show to the same number. The write of one is on its way while the other's lands.
      let release = () => {}
      const landed = new Promise<void>((r) => {
        release = r
      })
      let held = false
      await tabs[1].route('**/_aina/api/database.write_rows', async (route) => {
        if (held) return route.continue()
        held = true
        await landed
        await route.continue()
      })
      await plus(two).click()
      await until('the write on its way', async () => held)
      await two.getByRole('cell', { name: /^3/ }).waitFor()
      await plus(one).click()
      await until('the other counted', async () => {
        const { rows } = await query(shop, '明細')
        return rows.some((r) => r.cells.品項 === '抹茶' && r.cells.數量 === 3)
      })
      release()
      await until('both counted', async () => {
        const { rows } = await query(shop, '明細')
        return rows.some((r) => r.cells.品項 === '抹茶' && r.cells.數量 === 4)
      })
      await one.getByRole('cell', { name: /^4/ }).waitFor()
      await shot(tabs[0], 'app')
      await one.getByRole('button', { name: '刪除資料表' }).click()
      await one.getByRole('status').getByText('刪除資料表：404').waitFor()
      assert((await tablesOf(shop)).length === 3, 'still three')
      for (const t of tabs) await t.close()
    },
  )

  await step(ann.page, '只能看的人可以換資料表，但沒有加號、選單和拖曳；手機深色的分頁可以左右捲', async () => {
    const invite = await call<{ path: string }>(ann.page, 'admin.create_invite', {
      username: MING.username,
      isAdmin: false,
    })
    const ming = await open(browser, { mobile: true, dark: true })
    try {
      const { page } = ming
      await page.goto(`${BASE}${invite.path}`)
      await page.locator('input[name="displayName"]').fill(MING.displayName)
      await page.locator('input[name="password"]').fill(MING.password)
      await page.getByRole('button', { name: '用密碼建立帳號' }).click()
      await removeSamples(page)
      await until('signed in', async () => !page.url().includes('/auth/'))
      const { members } = await call<{ members: { userId: string; username: string }[] }>(ann.page, 'members.add', {
        ...{ projectId, username: MING.username, role: 'view' },
      })
      await page.goto(url(trip))
      await page.locator('.aina-toast', { hasText: '把你加進了' }).locator('.aina-icon-button').tap()
      await tab(page, '美食').tap()
      await showing(page, '美食')
      assert((await page.getByRole('button', { name: '新增資料表' }).count()) === 0, 'no way to add one')
      await tab(page, '美食').tap()
      assert((await page.getByRole('menu').count()) === 0, 'and no menu')
      const userId = members.find((m) => m.username === MING.username)?.userId
      await call(ann.page, 'members.set_role', { projectId, userId, role: 'use' })
      for (const name of ['預算表和各種花費', '想去但還沒決定的餐廳']) {
        await act('database.change_tables', { nodeId: trip, ops: [{ op: 'add', name }] })
      }
      await page.reload()
      await tab(page, '想去但還沒決定的餐廳').tap()
      await showing(page, '想去但還沒決定的餐廳')
      const inView = await tab(page, '想去但還沒決定的餐廳').evaluate((el) => {
        const { left, right } = el.getBoundingClientRect()
        return left >= 0 && right <= window.innerWidth
      })
      assert(inView, 'the tab on screen scrolls into view')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing sticks out')
      await shot(page, 'mobile-dark')
      // A second tap right after the first is a double tap, which renames. This one is to open the menu.
      await page.waitForTimeout(500)
      await tab(page, '想去但還沒決定的餐廳').tap()
      await page.getByRole('menuitem', { name: '改名' }).waitFor()
      await shot(page, 'mobile-menu-dark')
      const icons = await checkIconsOpaque(page)
      assert(icons.length === 0, icons.join('; '))
    } finally {
      await ming.context.close()
    }
    const icons = await checkIconsOpaque(ann.page)
    assert(icons.length === 0, icons.join('; '))
    await ann.page.emulateMedia({ colorScheme: 'dark' })
    await shot(ann.page, 'dark')
  })
  await mcp?.close()
  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()
