/**
 * Drafts are where they are seen (docs/decisions/15-10): at the top of the sidebar, each with the face of
 * the agent that made it and a dot until it is opened. 小安's agent makes them while her page is open.
 * Activating one takes the focus with it into 我的專案. 小美, who signs in to the same browser in between,
 * leaves 小安's list of opened drafts alone.
 *
 * Screenshots go to web/out/drafts/, the chosen ones to docs/decisions/assets/drafts-after*.png.
 *
 *   VERIFY_PORT=9750 bun scripts/verify-drafts.ts    after a build
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'
import { invitePerson } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 48
const BASE = `http://localhost:${PORT}`

const { step, open, shot, finish } = createScript({
  name: 'drafts',
  expected: /status of (401|403|404)/,
  pictures: { side: 'drafts-after', 'mobile-dark': 'drafts-after-mobile-dark' },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-drafts-'))
const server = startServer(join(work, 'data'), PORT, {})
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const ann = await open(browser)
const { page, context } = ann
let mcp: Client
let projectId = ''
const drafts: string[] = []

const drafted = page.getByRole('tree', { name: '草稿' })
const mine = page.getByRole('tree', { name: '我的專案' })
const row = (p: Page, id: string) => p.locator(`[data-row-key="p:${id}"]`)
const dot = (p: Page, id: string) => row(p, id).locator('.new-dot')

async function until(what: string, ok: () => Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms
  while (!(await ok())) {
    assert(Date.now() < end, `never: ${what}`)
    await page.waitForTimeout(80)
  }
}
const focusedKey = () => page.evaluate(() => document.activeElement?.getAttribute('data-row-key') ?? null)
const make = async (name: string) => {
  const made = must(await tool<{ id: string }>(mcp, 'create_project', { name, reason: '整理一下' }))
  drafts.push(made.id)
  return made.id
}

await step(page, '沒有草稿時沒有這一區', async () => {
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
  const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
  const { token } = await call<{ token: string }>(page, 'agents.issue_token', { agentId, name: null, expiresAt: null })
  mcp = await connect(`${BASE}/mcp`, token)
  await page.goto(`${BASE}/p/${projectId}`)
  await row(page, projectId).waitFor()
  assert((await page.getByRole('heading', { name: '草稿' }).count()) === 0, 'no heading')
})

await step(page, 'AI 夥伴建立後馬上出現在最上面，有頭貼、圓點和可讀的文字', async () => {
  const id = await make('秋季展覽籌備與場地布置清單')
  await row(page, id).waitFor()
  await make('讀書會書單')
  await make('搬家打包')
  await row(page, drafts[2] ?? '').waitFor()
  const top = async (name: string) =>
    (await page.getByRole('heading', { name, exact: true }).boundingBox())?.y ?? Number.NaN
  assert((await top('草稿')) < (await top('我的專案')), 'drafts come first')
  assert(await drafted.isVisible(), 'listed, not folded')
  assert((await row(page, id).getAttribute('aria-label')) === '秋季展覽籌備與場地布置清單，新草稿', 'the dot is read')
  const description = await row(page, id).getAttribute('aria-description')
  assert(description === 'Rakazo 建立的', `who made it is read: ${description}`)
  assert((await row(page, id).locator('.tree-maker .avatar[data-agent]').count()) === 1, 'the face of the agent')
  assert((await row(page, id).locator('.tree-maker').getAttribute('title')) === 'Rakazo 建立的', 'and on hover')
  assert((await row(page, id).getByRole('button', { name: '啟用' }).count()) === 0, 'no button on the row')
  const bad = await checkIconsOpaque(page)
  assert(bad.length === 0, bad.join('; '))
  await checkNoOverflow(page, '.sidebar')
  await shot(page, 'side')
})

await step(page, '打開後圓點消失，重新整理還是沒有', async () => {
  const id = drafts[0] ?? ''
  assert((await dot(page, id).count()) === 1, 'new')
  await row(page, id).click()
  await page.getByRole('heading', { level: 1, name: '秋季展覽籌備與場地布置清單' }).waitFor()
  await dot(page, id).waitFor({ state: 'detached' })
  await page.reload()
  await row(page, id).waitFor()
  assert((await dot(page, id).count()) === 0, 'remembered')
  assert((await dot(page, drafts[1] ?? '').count()) === 1, 'the others are still new')
})

await step(page, '鍵盤啟用：那一列移到我的專案，焦點和目前頁面跟著', async () => {
  const id = drafts[0] ?? ''
  await row(page, id).focus()
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem', { name: '啟用' }).press('Enter')
  await mine.locator(`[data-row-key="p:${id}"]`).waitFor()
  await until('the focus follows the row', async () => (await focusedKey()) === `p:${id}`)
  assert(page.url() === `${BASE}/p/${id}`, 'the same page')
  assert((await row(page, id).getAttribute('aria-current')) === 'page', 'still marked as the page shown')
  await dismissToasts(page)
})

await step(page, '最後一個草稿啟用後整區消失，焦點一樣跟著；清單只留還是草稿的', async () => {
  await row(page, drafts[1] ?? '').click()
  await row(page, drafts[2] ?? '').click()
  for (const id of [drafts[1] ?? '', drafts[2] ?? '']) {
    await row(page, id).focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: '啟用' }).press('Enter')
    await mine.locator(`[data-row-key="p:${id}"]`).waitFor()
    await until('the focus follows the row', async () => (await focusedKey()) === `p:${id}`)
    await dismissToasts(page)
  }
  assert((await page.getByRole('heading', { name: '草稿' }).count()) === 0, 'the section is gone')
  await until('nothing is kept of what is no longer a draft', () =>
    page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k]) => k.startsWith('aina-drafts-seen:'))
        .every(([, v]) => v === '[]'),
    ),
  )
})

await step(page, '同一個瀏覽器換人登入，打開過的清單各記各的', async () => {
  const id = await make('年末聚餐')
  await row(page, id).click()
  await dot(page, id).waitFor({ state: 'detached' })
  const lists = () =>
    page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('aina-drafts-seen:')))
  const before = await lists()
  assert(before.length === 1 && before[0]?.[1] === JSON.stringify([id]), `hers: ${JSON.stringify(before)}`)
  const link = await invitePerson(page, 'mei')
  const hers = await context.cookies()
  await context.clearCookies()
  await page.goto(link)
  await page.locator('input[name="displayName"]').fill('小美')
  await page.locator('input[name="password"]').fill('verify-only-password-3')
  await page.getByRole('button', { name: '用密碼建立帳號' }).click()
  await removeSamples(page)
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
  assert(
    (await lists()).every(([k, v]) => k !== before[0]?.[0] || v === before[0]?.[1]),
    'hers is untouched',
  )
  await context.clearCookies()
  await context.addCookies(hers)
  await page.goto(`${BASE}/p/${projectId}`)
  await row(page, id).waitFor()
  assert((await dot(page, id).count()) === 0, 'still opened')
})

await step(page, '手機深色：抽屜裡草稿在最上面，打開後那一列的圓點消失；選單按鈕的圓點到啟用才消失', async () => {
  const quiet = (p: Page) => p.getByRole('button', { name: '打開側邊欄', exact: true })
  // A draft waits for its owner until it is activated (docs/decisions/76), and so does the last step's.
  await call(page, 'projects.activate', { projectId: drafts[3] ?? '' })
  const phone = await open(browser, { mobile: true, dark: true, state: await context.storageState() })
  const p = phone.page
  await p.goto(`${BASE}/p/${projectId}`)
  await p.getByRole('heading', { level: 1, name: '京都旅行' }).waitFor()
  await quiet(p).waitFor()
  assert((await p.locator('.sidebar-open > .new-dot').count()) === 0, 'nothing new')
  const id = await make('花園灑水時間')
  const waits = p.getByRole('button', { name: '打開側邊欄，有事等你處理' })
  await waits.locator('.new-dot').waitFor()
  await waits.tap()
  await row(p, id).waitFor()
  assert((await dot(p, id).count()) === 1, 'on its row too')
  await checkNoOverflow(p, '.sidebar')
  await shot(p, 'mobile-dark')
  await row(p, id).getByText('花園灑水時間').tap()
  await p.getByRole('heading', { level: 1, name: '花園灑水時間' }).waitFor()
  await waits.tap()
  await row(p, id).waitFor()
  assert((await dot(p, id).count()) === 0, 'its row is no longer new')
  await p.keyboard.press('Escape')
  await p.locator('main').getByRole('button', { name: '啟用', exact: true }).tap()
  await quiet(p).waitFor()
  assert((await p.locator('.sidebar-open > .new-dot').count()) === 0, 'nothing waits any more')
  await phone.context.close()
  await mcp.close()
})

await browser.close()
await stopServer(server)
rmSync(work, { recursive: true, force: true })
finish()
