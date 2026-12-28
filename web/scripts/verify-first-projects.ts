/**
 * The sample projects of a new account (docs/decisions/40), in headless Chromium against a real server.
 * The person opens a fresh account on the welcome doc, copies the prompt out of it, and an agent that
 * talks to the real /api/connect endpoints asks to be connected. The person decides on the usual page,
 * the agent does one of the doc's sentences over MCP, and the person sees the change and takes it back.
 * Then every node of the sample trip, its APP before and after going live, the samples in 「新增專案」,
 * the food map made from there, and a phone in the dark. npm is out of reach throughout, as on an install
 * without a network: the trip's APP needs none of it, and the food map is made all the same. Screenshots go to web/out/first-projects, the chosen ones to
 * docs/decisions/assets/first-projects-*.png.
 *
 *   bun run --cwd web verify     build, then check
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { addDays } from '../../server/src/core/starters/dates'
import { shops } from '../../server/src/core/starters/food-data'
import { leavesAfterDays } from '../../server/src/core/starters/travel'
import { starterWords } from '../../server/src/core/starters/words'
import { connectPrompt } from '../../server/src/core/text'
import {
  assert,
  atRest,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  pressConnect,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 90
const BASE = `http://localhost:${PORT}`
const AGENT = '絲揪'

const { step, open, shot, measured, finish } = createScript({
  name: 'first-projects',
  expected: /status of 40[14]/,
  pictures: {
    welcome: 'first-projects-welcome',
    confirm: 'first-projects-confirm',
    undo: 'first-projects-changes',
    overview: 'first-projects-overview',
    sheet: 'first-projects-schedule',
    'app-live': 'first-projects-app',
    dialog: 'first-projects-new-project',
    'welcome-mobile-dark': 'first-projects-welcome-mobile-dark',
    'app-mobile-dark': 'first-projects-app-mobile-dark',
  },
})

type Project = { id: string; name: string }
type Tree = { basis: number; tree: { id: string; title: string; kind: string }[] }

const work = mkdtempSync(join(tmpdir(), 'aina-verify-first-'))
const server = startServer(join(work, 'data'), PORT, { AINA_NPM_REGISTRY: 'http://127.0.0.1:9' })
const link = await setupLink(server)
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const { page } = ann
await ann.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
const main = page.getByRole('main')
const projects = async () => (await call<{ projects: Project[] }>(page, 'projects.list', {})).projects
const projectId = async (name: string) => (await projects()).find((p) => p.name === name)?.id ?? ''
const treeOf = (id: string) => call<Tree>(page, 'projects.get', { projectId: id })
const goTo = async (p: Page, project: string, node: string) => {
  const id = await projectId(project)
  const found = (await treeOf(id)).tree.find((n) => n.title === node)
  assert(found, `${project} has ${node}`)
  await p.goto(`${BASE}/p/${id}/n/${found.id}`)
}
const looks = async (p: Page) => {
  await checkNoOverflow(p, 'main')
  const icons = await checkIconsOpaque(p)
  assert(icons.length === 0, icons.join('; '))
}
const drawn = () => main.locator('.doc-editor').getByRole('heading', { name: '4. 還能做什麼' }).waitFor()

await step(page, '全新帳號登入，落在歡迎專案的「開始使用」，兩個專案都在', async () => {
  await page.goto(link)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  const began = performance.now()
  await page.getByRole('button', { name: '建立並登入' }).click()
  await drawn()
  measured.push(`first login to the welcome doc: ${Math.round(performance.now() - began)} ms`)
  assert((await projects()).map((p) => p.name).join() === '歡迎使用 Aina,旅行安排', 'both, welcome first')
  await looks(page)
  await shot(page, 'welcome')
  await main.locator('.doc-editor').getByRole('heading', { name: '4. 還能做什麼' }).scrollIntoViewIfNeeded()
  await shot(page, 'welcome-end')
  const began2 = performance.now()
  await page.reload()
  await drawn()
  measured.push(`the same page again: ${Math.round(performance.now() - began2)} ms`)
  assert((await projects()).length === 2, 'a second load adds nothing')
})

let prompt = ''
await step(page, '從文件的程式碼區塊複製 prompt，和設定頁的是同一段', async () => {
  await main.locator('[data-content-type="codeBlock"]').first().getByRole('button', { name: '複製' }).click()
  await main.getByRole('button', { name: '已複製' }).waitFor()
  prompt = await page.evaluate(() => navigator.clipboard.readText())
  assert(prompt === connectPrompt(BASE), `copied: ${prompt}`)
})

await step(page, '文件裡的設定連結在同一個分頁打開設定的 AI 夥伴頁', async () => {
  await main.getByRole('link', { name: '設定裡的「AI 夥伴」' }).click()
  const dialog = page.getByRole('dialog', { name: '設定' })
  await dialog.getByLabel('貼給 AI 夥伴的話').waitFor()
  assert(new URL(page.url()).pathname === '/agents', page.url())
  assert(ann.context.pages().length === 1, 'no new tab')
  assert((await dialog.getByLabel('貼給 AI 夥伴的話').inputValue()) === prompt, 'the same words')
  await page.keyboard.press('Escape')
  await drawn()
})

let token = ''
await step(page, 'AI 夥伴照 connect 流程申請；本人核對代碼後按「連接」', async () => {
  const guide = await (await fetch(prompt.match(/\S+\/connect\.md\?l=[\w-]+/)?.[0] ?? '')).text()
  assert(guide.startsWith('# 連接 Aina'), 'the guide the prompt names')
  const asked = (await (
    await fetch(`${BASE}/api/connect`, {
      method: 'POST',
      body: new URLSearchParams({ name: AGENT, system: 'Claude Code' }),
    })
  ).json()) as { device_code: string; verification_uri_complete: string; user_code: string }
  await page.goto(asked.verification_uri_complete)
  await page.getByText(asked.user_code).waitFor()
  await shot(page, 'confirm')
  await pressConnect(page)
  for (let i = 0; i < 10 && !token; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    const answer = (await (
      await fetch(`${BASE}/api/connect/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: asked.device_code,
        }),
      })
    ).json()) as { access_token?: string }
    token = answer.access_token ?? ''
  }
  assert(token, 'the agent got its token')
  await page.getByRole('heading', { name: /連上了/ }).waitFor()
})

let tripId = ''
let madeOn = ''
await step(page, 'AI 夥伴做文件裡的第一句：加景點、排進第二天下午', async () => {
  assert(starterWords['zh-TW'].welcome.tasks[0]('旅行安排').includes('平安神宮'), 'the sentence this follows')
  const mcp = await connect(`${BASE}/mcp`, token)
  const found = must(await tool<{ projects: Project[] }>(mcp, 'list_projects', {}))
  tripId = found.projects.find((p) => p.name === '旅行安排')?.id ?? ''
  assert(tripId, 'it sees the trip')
  const tree = must(await tool<Tree>(mcp, 'get_project', { projectId: tripId }))
  const data = tree.tree.find((n) => n.title === '旅行資料')?.id ?? ''
  const plan = must(
    await tool<{ basis: number; rows: { cells: Record<string, string> }[] }>(mcp, 'query_table', {
      projectId: tripId,
      nodeId: data,
      table: '行程',
      sort: [{ column: '日期', direction: 'asc' }],
    }),
  )
  const [first = '', second] = [...new Set(plan.rows.map((r) => r.cells['日期']))]
  madeOn = addDays(first, -leavesAfterDays)
  must(
    await tool(mcp, 'write_tables', {
      projectId: tripId,
      nodeId: data,
      basis: plan.basis,
      reason: '照主人的話，加平安神宮並排進第二天下午',
      writes: [
        {
          table: '景點',
          rows: [{ rowId: 'row_verifyheian', create: true, cells: { 名稱: '平安神宮', 城市: '京都' } }],
        },
        {
          table: '行程',
          rows: [{ cells: { 項目: '平安神宮', 日期: second, 時間: '17:00', 景點: ['row_verifyheian'] } }],
        },
      ],
    }),
  )
  await mcp.close()
})

const places = async () => {
  const data = (await treeOf(tripId)).tree.find((n) => n.title === '旅行資料')?.id
  const r = await call<{ total: number }>(page, 'database.query', {
    projectId: tripId,
    nodeId: data,
    table: '景點',
    filter: [{ column: '名稱', op: 'eq', value: '平安神宮' }],
  })
  return r.total
}

await step(page, '在旅行安排的首頁看到它改了什麼，撤銷那一筆', async () => {
  await page.goto(`${BASE}/p/${tripId}`)
  await page
    .locator('.titlebar')
    .getByRole('button', { name: /的動作$/ })
    .click()
  await page.getByRole('menuitem', { name: '修改紀錄' }).click()
  const history = page.getByRole('dialog', { name: /修改紀錄/ })
  await history.getByText('照主人的話，加平安神宮並排進第二天下午').first().waitFor()
  await atRest(history)
  await shot(page, 'undo')
  await history
    .getByRole('button', { name: /^撤銷：/ })
    .first()
    .click()
  await page.getByText('已撤銷', { exact: true }).first().waitFor()
  assert((await places()) === 0, 'the place is gone again')
})

await step(page, '行程總覽、每日行程、資料庫的表格、圖庫和月曆', async () => {
  await goTo(page, '旅行安排', '行程總覽')
  await main.getByRole('heading', { name: '出發前要做的事' }).waitFor()
  await looks(page)
  await shot(page, 'overview')
  await main.getByRole('heading', { name: '第一天怎麼走' }).scrollIntoViewIfNeeded()
  await shot(page, 'overview-end')
  await goTo(page, '旅行安排', '每日行程')
  await page.locator('.univer-render-canvas, canvas').first().waitFor()
  await page.waitForTimeout(1500)
  await shot(page, 'sheet')
  await goTo(page, '旅行安排', '旅行資料')
  await main.getByRole('grid').first().waitFor()
  await shot(page, 'database-places')
  const view = async (name: string) => {
    await main.getByRole('button', { name: /^版面：/ }).click()
    await page.locator('.db-view-list').getByRole('button', { name, exact: true }).click()
  }
  await view('圖庫')
  await shot(page, 'database-gallery')
  await goTo(page, '旅行安排', '行程總覽')
  await main.getByRole('link', { name: '訂位月曆' }).click()
  await main.locator('.db-event').first().waitFor()
  await page.waitForTimeout(500)
  assert((await main.getByRole('button', { name: '版面：月曆' }).count()) === 1, 'the link opens the calendar')
  await shot(page, 'database-calendar')
  await main.getByRole('tab', { name: '行程' }).click()
  await shot(page, 'database-plan')
})

/** The APP late on the day the trip was made, when it is already tomorrow in Japan, at any hour this runs. */
const openAppThatEvening = async (p: Page) => {
  await p.clock.setFixedTime(`${madeOn}T23:30:00+08:00`)
  await p.goto(appUrl)
  const app = p.frameLocator('iframe')
  await app.getByText(`還有 ${leavesAfterDays} 天出發`).waitFor()
  return app
}

let appUrl = ''
await step(page, 'APP 打開時先建置成可以預覽的版本，本人按上線後打得勾', async () => {
  await goTo(page, '旅行安排', '今天')
  const publish = main.getByRole('button', { name: /上線/ }).first()
  await publish.waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1500)
  await shot(page, 'app-preview')
  await publish.click()
  await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
  await page.getByText(/第 1 版上線了/).waitFor()
  const node = new URL(page.url()).pathname.split('/').at(-1)
  const found = await call<{ live: { url: string } }>(page, 'apps.get', { projectId: tripId, nodeId: node })
  appUrl = found.live.url
  // A context of its own: a clock is set for all the tabs of one.
  const evening = await open(browser, { state: await ann.context.storageState() })
  const app = await openAppThatEvening(evening.page)
  await app.getByRole('checkbox').first().click()
  await app.getByText('1 / 4').waitFor()
  await shot(evening.page, 'app-live')
  await evening.context.close()
})

await step(page, '「新增專案」可以再加一份範例', async () => {
  await page.goto(BASE)
  await page.getByRole('button', { name: '新增專案' }).click()
  const dialog = page.getByRole('dialog', { name: '新增專案' })
  await dialog.getByText('或從範例開始').waitFor()
  await shot(page, 'dialog')
  const began = performance.now()
  await dialog.getByRole('button', { name: /^旅行/ }).click()
  await drawnOverview()
  measured.push(`adding another trip: ${Math.round(performance.now() - began)} ms`)
  assert(
    (await projects()).some((p) => p.name === '旅行安排 2'),
    'another trip, told apart by a number',
  )
})
function drawnOverview() {
  return main.getByRole('heading', { name: '出發前要做的事' }).waitFor()
}

await step(page, '美食地圖：從「新增專案」建立，停在 APP；沒有網路時也建得起來，文件寫明是虛構的', async () => {
  await page.goto(BASE)
  await page.getByRole('button', { name: '新增專案' }).click()
  const began = performance.now()
  await page
    .getByRole('dialog', { name: '新增專案' })
    .getByRole('button', { name: /^美食地圖/ })
    .click()
  await main
    .getByRole('heading', { name: '最新的程式建置失敗' })
    .or(main.getByText('最新的程式建置失敗'))
    .first()
    .waitFor()
  measured.push(`adding the food map: ${Math.round(performance.now() - began)} ms, with its APP's build turned away`)
  const id = await projectId('台灣美食地圖')
  const tree = (await treeOf(id)).tree
  assert(tree.map((n) => n.title).join() === '美食地圖,得獎名單,使用說明', tree.map((n) => n.title).join())
  const data = tree.find((n) => n.title === '得獎名單')?.id
  const rows = await call<{ total: number }>(page, 'database.query', { projectId: id, nodeId: data, table: '店家' })
  assert(rows.total === shops.length, `${rows.total} shops`)
  await goTo(page, '台灣美食地圖', '使用說明')
  await main.getByText('這裡的店家和獎項全部是虛構的').waitFor()
  await main.locator('[data-content-type="codeBlock"]').first().getByRole('button', { name: '複製' }).waitFor()
  await looks(page)
  await shot(page, 'food-doc')
  await goTo(page, '台灣美食地圖', '得獎名單')
  await main.getByRole('grid').first().waitFor()
  await shot(page, 'food-data')
})

await step(page, '手機、深色：歡迎文件、行程和 APP', async () => {
  const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
  const p = phone.page
  await goTo(page, '歡迎使用 Aina', '開始使用')
  const welcomeAt = page.url()
  await p.goto(welcomeAt)
  await p.getByRole('heading', { name: '1. 把 AI 夥伴接上來' }).waitFor()
  await looks(p)
  await shot(p, 'welcome-mobile-dark')
  await p.getByRole('heading', { name: '4. 還能做什麼' }).scrollIntoViewIfNeeded()
  await shot(p, 'welcome-mobile-dark-end')
  for (const [node, name] of [
    ['行程總覽', 'overview-mobile-dark'],
    ['每日行程', 'sheet-mobile-dark'],
    ['旅行資料', 'database-mobile-dark'],
  ] as const) {
    await goTo(page, '旅行安排', node)
    await p.goto(page.url())
    await p.waitForTimeout(2000)
    await shot(p, name)
  }
  await openAppThatEvening(p)
  await shot(p, 'app-mobile-dark')
  await phone.context.close()

  const dark = await open(browser, { dark: true, state: await ann.context.storageState() })
  await dark.page.goto(welcomeAt)
  await dark.page.getByRole('heading', { name: '1. 把 AI 夥伴接上來' }).waitFor()
  await shot(dark.page, 'welcome-dark')
  await goTo(page, '旅行安排', '每日行程')
  await dark.page.goto(page.url())
  await dark.page.waitForTimeout(2000)
  await shot(dark.page, 'sheet-dark')
  await dark.context.close()

  const light = await open(browser, { mobile: true, state: await ann.context.storageState() })
  await light.page.goto(welcomeAt)
  await light.page.getByRole('heading', { name: '1. 把 AI 夥伴接上來' }).waitFor()
  await shot(light.page, 'welcome-mobile')
  await light.context.close()
})

await browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
