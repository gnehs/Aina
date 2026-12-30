/**
 * The sample projects of a new account (docs/decisions/40), in headless Chromium against a real server.
 * The person opens a fresh account on the welcome doc, copies the prompt out of it, and an agent that
 * talks to the real /api/connect endpoints asks to be connected. The person decides on the usual page,
 * the agent does one of the doc's sentences over MCP, and the person sees the change and takes it back.
 * Then every node of the sample trip, its APP before and after going live and before, during and after the
 * trip, the samples in 「新增專案」, the food map made from there, and a phone in the dark. npm is out of
 * reach and no map can be made, as on an install without a network: both APPs are built with the packages an
 * image brings along, which this fills server/sample-packages with first (that once needs npm). Screenshots go to web/out/first-projects, the chosen ones to
 * docs/decisions/assets/first-projects-*.png.
 *
 *   bun run --cwd web verify     build, then check
 */
import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { bundledFolder } from '../../server/src/apps/packages/bundled'
import { addDays, dayIn } from '../../server/src/core/starters/dates'
import { shops } from '../../server/src/core/starters/food-data'
import { leavesOn } from '../../server/src/core/starters/travel'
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
    costs: 'first-projects-costs',
    'app-live': 'first-projects-app',
    dialog: 'first-projects-new-project',
    'welcome-mobile-dark': 'first-projects-welcome-mobile-dark',
    'app-mobile-dark': 'first-projects-app-mobile-dark',
  },
})

type Project = { id: string; name: string }
type Tree = { basis: number; tree: { id: string; title: string; kind: string }[] }

const work = mkdtempSync(join(tmpdir(), 'aina-verify-first-'))
const bundle = Bun.spawnSync(['bun', join(import.meta.dir, '../../server/src/apps/packages/bundle-samples.ts')])
assert(bundle.success, `the samples' packages: ${bundle.stderr}`)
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
  assert((await projects()).map((p) => p.name).join() === '歡迎使用 Aina,北海道旅遊', 'both, welcome first')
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
/** The day the trip leaves on, and the afternoon it left open: the fourth day. */
const first = leavesOn(dayIn('Asia/Taipei', new Date()))
const evening = addDays(first, 4)
const dinner = '成吉思汗烤肉'
await step(page, 'AI 夥伴做文件裡的第一句：那天晚上加上成吉思汗烤肉', async () => {
  const task = starterWords['zh-TW'].welcome.tasks[0](
    '北海道旅遊',
    `${Number(evening.slice(5, 7))}/${Number(evening.slice(8))}`,
  )
  assert(task.includes(dinner), 'the sentence this follows')
  const mcp = await connect(`${BASE}/mcp`, token)
  const found = must(await tool<{ projects: Project[] }>(mcp, 'list_projects', {}))
  tripId = found.projects.find((p) => p.name === '北海道旅遊')?.id ?? ''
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
  assert(plan.rows[0]?.cells['日期'] === first, `the trip leaves on ${first}, not ${plan.rows[0]?.cells['日期']}`)
  must(
    await tool(mcp, 'write_tables', {
      projectId: tripId,
      nodeId: data,
      basis: plan.basis,
      reason: '照主人的話，加成吉思汗烤肉',
      writes: [{ table: '行程', rows: [{ cells: { 名稱: dinner, 日期: evening, 時間: '18:30', 類別: '餐飲' } }] }],
    }),
  )
  await mcp.close()
})

const dinners = async () => {
  const data = (await treeOf(tripId)).tree.find((n) => n.title === '旅行資料')?.id
  const r = await call<{ total: number }>(page, 'database.query', {
    projectId: tripId,
    nodeId: data,
    table: '行程',
    filter: [{ column: '名稱', op: 'eq', value: dinner }],
  })
  return r.total
}

await step(page, '在北海道旅遊的首頁看到它改了什麼，撤銷那一筆', async () => {
  await page.goto(`${BASE}/p/${tripId}`)
  await page
    .locator('.titlebar')
    .getByRole('button', { name: /的動作$/ })
    .click()
  await page.getByRole('menuitem', { name: '修改紀錄' }).click()
  const history = page.getByRole('dialog', { name: /修改紀錄/ })
  await history.getByText('照主人的話，加成吉思汗烤肉').first().waitFor()
  await atRest(history)
  await shot(page, 'undo')
  await history
    .getByRole('button', { name: /^撤銷：/ })
    .first()
    .click()
  await page.getByText('已撤銷', { exact: true }).first().waitFor()
  assert((await dinners()) === 0, 'the dinner is gone again')
})

/** The expenses, a table of the trip's database, with their sum under it. */
async function showCosts(p: Page) {
  await p.getByRole('tab', { name: '旅費', exact: true }).click()
  await p.locator('.db-summary', { hasText: '166,000' }).waitFor()
}

await step(page, '行程總覽、資料庫的旅費總和、表格和月曆', async () => {
  await goTo(page, '北海道旅遊', '行程總覽')
  await main.getByRole('heading', { name: '這個專案裡有什麼' }).waitFor()
  await looks(page)
  await shot(page, 'overview')
  await main.getByRole('link', { name: '旅行資料' }).click()
  await main.getByRole('grid').first().waitFor()
  await showCosts(page)
  await looks(page)
  await shot(page, 'costs')
  await page.getByRole('tab', { name: '行程', exact: true }).click()
  await main.getByRole('grid').first().getByText('提早到機場').waitFor()
  await shot(page, 'database-plan')
  await main.getByRole('button', { name: /^版面：/ }).click()
  await page.locator('.db-view-list').getByRole('button', { name: '月曆', exact: true }).click()
  await main.locator('.db-event').first().waitFor()
  await shot(page, 'database-calendar')
})

/** The APP at a time of the person's choosing. A context of its own: a clock is set for all the tabs of one. */
async function openApp(at: string, how: { mobile?: boolean; dark?: boolean } = {}) {
  const opened = await open(browser, { ...how, state: await ann.context.storageState() })
  await opened.page.clock.setFixedTime(at)
  await opened.page.goto(appUrl)
  return { ...opened, app: opened.page.frameLocator('iframe') }
}
const before = () => `${addDays(first, -20)}T21:00:00+08:00`

let appUrl = ''
const appTitle = `${first.slice(0, 7)} 北海道`
await step(page, '沒有網路時 APP 照樣建得起來；本人按上線後打得勾，重新整理還在', async () => {
  await goTo(page, '北海道旅遊', appTitle)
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
  const { context, page: p, app } = await openApp(before())
  await app.getByText('還有 20 天出發').waitFor()
  await app.getByRole('button', { name: /^準備/ }).click()
  const insurance = app.getByRole('checkbox', { name: '買旅遊保險' })
  await insurance.click()
  await app.getByText('還有 3 件').waitFor()
  await p.waitForTimeout(1500)
  await p.reload()
  await app.getByRole('button', { name: /^準備/ }).click()
  await app.getByText('還有 3 件').waitFor()
  assert(await insurance.isChecked(), 'the tick was kept')
  await shot(p, 'app-prep')
  await context.close()
})

await step(page, 'APP：行程中和行程後；沒有地圖可下載時地圖頁說明白，其他頁照常', async () => {
  const during = await openApp(`${addDays(first, 2)}T10:00:00+09:00`)
  await during.app.getByRole('heading', { name: '旭川' }).waitFor()
  await shot(during.page, 'app-live')
  await during.app.getByRole('button', { name: '地圖' }).click()
  // No map can be made here, and the map page says why where the map would be.
  // The day's page has a map too, and both say they are getting ready before they say why not.
  const why = during.app.locator('.map-page .map-note', { hasNotText: '準備中' })
  await why.waitFor()
  const note = await why.boundingBox()
  assert(note && note.y + note.height <= (during.page.viewportSize()?.height ?? 0), 'and it is on the screen')
  await shot(during.page, 'app-map-offline')
  await during.app.getByRole('button', { name: '車票' }).click()
  await during.app.getByText('DM102').first().waitFor()
  await shot(during.page, 'app-tickets')
  await during.app.getByRole('button', { name: '住宿' }).click()
  await during.app.getByText('丘之町旅店（示範）').first().waitFor()
  await during.context.close()
  const after = await openApp(`${addDays(first, 8)}T10:00:00+09:00`)
  await after.app.getByRole('button', { name: '行程' }).first().waitFor()
  await shot(after.page, 'app-after')
  await after.context.close()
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
    (await projects()).some((p) => p.name === '北海道旅遊 2'),
    'another trip, told apart by a number',
  )
})
function drawnOverview() {
  return main.getByRole('heading', { name: '這個專案裡有什麼' }).waitFor()
}

await step(page, '美食地圖：缺套件又沒有網路時第一眼說是連不到網路；補齊後建得起來，文件寫明是虛構的', async () => {
  const addFood = async () => {
    await page.goto(BASE)
    await page.getByRole('button', { name: '新增專案' }).click()
    await page
      .getByRole('dialog', { name: '新增專案' })
      .getByRole('button', { name: /^美食地圖/ })
      .click()
  }
  // Only the food map uses this font, so taking it away leaves the trip as it was.
  const font = readdirSync(bundledFolder).find((f) => f.startsWith('@fontsource+')) ?? ''
  assert(font, 'the font is bundled')
  renameSync(join(bundledFolder, font), join(work, font))
  try {
    await addFood()
    await main.getByText('連不到網路，還拿不到這個 APP 要用的套件').first().waitFor()
    await main.getByText('重新打開這個 APP 就會再試一次').waitFor()
    assert((await main.getByText('最新的程式建置失敗').count()) === 0, 'nothing is said to be broken')
    await looks(page)
    await shot(page, 'food-offline')
  } finally {
    renameSync(join(work, font), join(bundledFolder, font))
  }
  const began = performance.now()
  await addFood()
  await main.getByRole('button', { name: /上線/ }).first().waitFor({ timeout: 60_000 })
  measured.push(`adding the food map, without npm: ${Math.round(performance.now() - began)} ms`)
  await shot(page, 'food-preview')
  const id = await projectId('台灣美食地圖 2')
  const tree = (await treeOf(id)).tree
  assert(tree.map((n) => n.title).join() === '美食地圖,得獎名單,使用說明', tree.map((n) => n.title).join())
  const data = tree.find((n) => n.title === '得獎名單')?.id
  const rows = await call<{ total: number }>(page, 'database.query', { projectId: id, nodeId: data, table: '店家' })
  assert(rows.total === shops.length, `${rows.total} shops`)
  await goTo(page, '台灣美食地圖 2', '使用說明')
  await main.getByText('這裡的店家和獎項全部是虛構的').waitFor()
  await main.locator('[data-content-type="codeBlock"]').first().getByRole('button', { name: '複製' }).waitFor()
  await looks(page)
  await shot(page, 'food-doc')
  await goTo(page, '台灣美食地圖 2', '得獎名單')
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
    ['旅行資料', 'database-mobile-dark'],
  ] as const) {
    await goTo(page, '北海道旅遊', node)
    await p.goto(page.url())
    await p.waitForTimeout(2000)
    await shot(p, name)
  }
  await showCosts(p)
  await shot(p, 'costs-mobile-dark')
  await phone.context.close()
  const small = await openApp(`${addDays(first, 2)}T10:00:00+09:00`, { mobile: true, dark: true })
  await small.app.getByRole('heading', { name: '旭川' }).waitFor()
  await shot(small.page, 'app-mobile-dark')
  await small.context.close()

  const dark = await open(browser, { dark: true, state: await ann.context.storageState() })
  await dark.page.goto(welcomeAt)
  await dark.page.getByRole('heading', { name: '1. 把 AI 夥伴接上來' }).waitFor()
  await shot(dark.page, 'welcome-dark')
  await goTo(page, '北海道旅遊', '旅行資料')
  await dark.page.goto(page.url())
  await showCosts(dark.page)
  await shot(dark.page, 'costs-dark')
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
