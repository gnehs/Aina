/**
 * The pictures in the README, taken at twice the size from a real server with the sample trip
 * (docs/decisions/40): an agent asks to be connected, edits the trip over MCP, and the person looks.
 * Not a check, so `verify` does not run it. Build the front end first.
 *
 *   bun run build:web && bun web/scripts/readme-shots.ts     writes docs/images/
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { assert, call, connect, dismissToasts, must, setupLink, startServer, stopServer, tool } from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 95
const BASE = `http://localhost:${PORT}`
const REPO = new URL('../..', import.meta.url).pathname
const OUT = join(REPO, 'docs/images')
const DECIDED = join(REPO, 'docs/decisions/assets')
const TRIP = '旅行安排'

type Tree = { basis: number; tree: { id: string; title: string }[] }
type Rows = { basis: number; rows: { cells: Record<string, string> }[] }

mkdirSync(OUT, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'aina-readme-'))
const server = startServer(join(work, 'data'), PORT, {})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const base = { locale: 'zh-TW', timezoneId: 'Asia/Taipei', deviceScaleFactor: 2 } as const
const desktop = { ...base, viewport: { width: 1280, height: 800 } }

async function askToConnect(page: Page): Promise<{ token: string; card: Buffer }> {
  const asked = (await (
    await fetch(`${BASE}/api/connect`, {
      method: 'POST',
      body: new URLSearchParams({ name: '小幫手', system: 'Claude Code' }),
    })
  ).json()) as { device_code: string; verification_uri_complete: string; user_code: string }
  await page.goto(asked.verification_uri_complete)
  await page.getByText(asked.user_code).waitFor()
  await page.getByRole('checkbox', { name: TRIP }).check()
  await page.getByRole('combobox', { name: `「${TRIP}」的角色` }).selectOption('use')
  await page.waitForTimeout(350)
  await page.setViewportSize({ width: 1280, height: 1000 })
  const card = await page.locator('.connect-card').screenshot()
  await page.setViewportSize(desktop.viewport)
  await page.getByRole('button', { name: '連接', exact: true }).click()
  for (let i = 0; i < 10; i++) {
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
    if (answer.access_token) return { token: answer.access_token, card }
  }
  throw new Error('the agent got no token')
}

/** Pictures side by side on a plain ground, each with a frame, so a white page has an edge on GitHub. */
async function compose(name: string, width: number, height: number, layers: { png: Buffer; css: string }[]) {
  const context = await browser.newContext({ ...base, viewport: { width, height } })
  const page = await context.newPage()
  const images = layers.map(
    ({ png, css }) => `<img style="${css}" src="data:image/png;base64,${png.toString('base64')}">`,
  )
  await page.setContent(`<style>
    body { margin: 0; height: 100vh; position: relative; overflow: hidden; background: #ece7dd }
    img { position: absolute; display: block; border-radius: 12px; box-shadow: 0 0 0 1px #d8d1c3, 0 18px 40px #4a3f2a2e }
  </style>${images.join('')}`)
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  await context.close()
}

try {
  const context = await browser.newContext(desktop)
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await main.locator('.doc-editor').getByRole('heading', { name: '4. 還能做什麼' }).waitFor()
  await page.waitForTimeout(500)
  const welcome = await page.screenshot()

  const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
  const projectId = projects.find((p) => p.name === TRIP)?.id
  assert(projectId, 'the sample trip')
  const { tree } = await call<Tree>(page, 'projects.get', { projectId })
  const node = (title: string) => {
    const found = tree.find((n) => n.title === title)
    assert(found, `the trip has ${title}`)
    return found.id
  }
  const goTo = (title: string) => page.goto(`${BASE}/p/${projectId}/n/${node(title)}`)

  const { token, card } = await askToConnect(page)
  await page.getByRole('heading', { name: /連上了/ }).waitFor()

  const mcp = await connect(`${BASE}/mcp`, token)
  const data = { projectId, nodeId: node('旅行資料') }
  const plan = () =>
    tool<Rows>(mcp, 'query_table', { ...data, table: '行程', sort: [{ column: '日期', direction: 'asc' }] }).then(must)
  const days = [...new Set((await plan()).rows.map((r) => r.cells.日期))]
  const edits = [
    { reason: '你說想看夜景，第四天晚上加上梅田', name: '梅田夜景', city: '大阪', day: days[3], time: '21:00' },
    { reason: '第三天傍晚有空，補一個走路就到的點', name: '北野天滿宮', city: '京都', day: days[2], time: '17:00' },
    { reason: '照你的話，把平安神宮排進第二天下午', name: '平安神宮', city: '京都', day: days[1], time: '17:00' },
  ]
  const schedule = { projectId, nodeId: node('每日行程') }
  for (const [range, value] of [
    ['C10', '平安神宮'],
    ['D10', '北野天滿宮'],
    ['E14', '梅田夜景'],
  ]) {
    const { basis } = must(await tool<{ basis: number }>(mcp, 'read_sheet', schedule))
    must(await tool(mcp, 'edit_sheet', { ...schedule, basis, range, values: [[value]], reason: '填進每日行程' }))
  }
  for (const [i, e] of edits.entries()) {
    const rowId = `row_readmeshot${i}`
    must(
      await tool(mcp, 'write_tables', {
        ...data,
        basis: (await plan()).basis,
        reason: e.reason,
        writes: [
          { table: '景點', rows: [{ rowId, create: true, cells: { 名稱: e.name, 城市: e.city } }] },
          { table: '行程', rows: [{ cells: { 項目: e.name, 日期: e.day, 時間: e.time, 景點: [rowId] } }] },
        ],
      }),
    )
  }
  await mcp.close()

  await goTo('每日行程')
  await page.locator('canvas').first().waitFor()
  await page.waitForTimeout(2000)
  await dismissToasts(page)
  const sheet = await page.screenshot()

  await goTo('行程總覽')
  await main.getByRole('heading', { name: '出發前要做的事' }).waitFor()
  await page.waitForTimeout(500)
  const doc = await page.screenshot()
  await main.getByRole('link', { name: '訂位月曆' }).click()
  await main.getByRole('button', { name: /到最近有資料的/ }).click()
  await page.waitForTimeout(700)
  const calendar = await page.screenshot()

  await page.goto(`${BASE}/p/${projectId}`)
  await page
    .locator('.titlebar')
    .getByRole('button', { name: /的動作$/ })
    .click()
  await page.getByRole('menuitem', { name: '修改紀錄' }).click()
  const history = page.getByRole('dialog', { name: /修改紀錄/ })
  await history.getByText(edits[2]?.reason ?? '').waitFor()
  await history.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)))
  await page.waitForTimeout(350)
  const panel = await history.boundingBox()
  const last = await history.getByText(edits[0]?.reason ?? '').boundingBox()
  assert(panel && last, 'the three changes are on the screen')
  const changes = await page.screenshot({ clip: { ...panel, height: last.y + last.height + 20 - panel.y } })

  await goTo('今天')
  const publish = main.getByRole('button', { name: /上線/ }).first()
  await publish.waitFor({ timeout: 60_000 })
  await publish.click()
  await page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
  await page.getByText(/第 1 版上線了/).waitFor()
  const app = await call<{ live: { url: string } }>(page, 'apps.get', { projectId, nodeId: node('今天') })
  const phone = await browser.newContext({
    ...base,
    viewport: { width: 390, height: 760 },
    isMobile: true,
    hasTouch: true,
    storageState: await context.storageState(),
  })
  const small = await phone.newPage()
  await small.goto(app.live.url)
  const frame = small.frameLocator('iframe')
  await frame.getByRole('checkbox').first().click()
  await frame.getByText('1 / 4').waitFor()
  await small.waitForTimeout(500)
  const today = await small.screenshot()

  const decided = (name: string) => readFileSync(join(DECIDED, name))
  await Promise.all([
    compose('hero', 1280, 760, [
      { png: sheet, css: 'left:48px; top:48px; width:1060px' },
      { png: changes, css: 'right:40px; bottom:40px; width:350px' },
    ]),
    compose('connect', 1280, 760, [
      { png: welcome, css: 'left:48px; top:48px; width:1000px' },
      { png: card, css: 'right:48px; bottom:40px; width:370px' },
    ]),
    compose('workspace', 1280, 760, [
      { png: doc, css: 'left:48px; top:48px; width:880px' },
      { png: calendar, css: 'right:48px; bottom:40px; width:820px' },
    ]),
    compose('apps', 1280, 700, [
      { png: decided('ui-app-budget.png'), css: 'left:48px; top:36px; width:890px' },
      { png: today, css: 'right:48px; bottom:36px; width:310px; border-radius:24px' },
    ]),
    compose('browser', 1280, 760, [{ png: decided('browser-approval.png'), css: 'left:90px; top:40px; width:1100px' }]),
  ])
} finally {
  await browser.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
