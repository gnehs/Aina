/**
 * Schedules, webhooks and secrets, with a real server and another service on this machine. 小安 sets
 * where her agent is woken, has it woken by a schedule, and forwards what a webhook receives. Her agent
 * makes an automation of its own through MCP, which waits for her because it goes somewhere new. 阿寶 is
 * asked before anything wakes his agent. Archiving stops all of it and then asks what to start again.
 * Secrets are kept in the settings and in the project. Then a phone in the dark theme.
 *
 * Nothing goes to the internet. The schedules are run by hand: their times are for the server's tests,
 * which have a clock of their own.
 *
 * Screenshots go to web/out/automation/, the chosen ones to docs/decisions/assets/automation-*.png. Exits
 * non-zero on any failed step or console error (CSP violations included).
 *
 *   VERIFY_PORT=4000 bun scripts/verify-automation.ts    when the default port is taken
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
import { closeSettings, openSettings, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3987)
const BASE = `http://localhost:${PORT}`
const PROJECT = '東京賞櫻'
const AGENT = 'Rakazo'

const { step, open, shot, finish } = createScript({
  name: 'automation',
  expected: /status of 4(00|22)/,
  pictures: {
    form: 'automation-form',
    webhook: 'automation-webhook',
    asks: 'automation-asks',
    reopen: 'automation-reopen',
    'agent-wake': 'automation-agent-wake',
    secrets: 'automation-secrets',
    'desktop-dark': 'automation-desktop-dark',
    'mobile-dark': 'automation-mobile-dark',
    'mobile-form': 'automation-mobile-form',
  },
})

type Received = { path: string; authorization: string | null; body: string }
const received: Received[] = []
let answer = () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
const service = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const { pathname: path } = new URL(req.url)
    received.push({ path, authorization: req.headers.get('authorization'), body: await req.text() })
    return answer()
  },
})
const SERVICE = `127.0.0.1:${service.port}`

const work = mkdtempSync(join(tmpdir(), 'aina-verify-automation-'))
const server = startServer(join(work, 'data'), PORT, {
  AINA_BROWSER: 'off',
  AINA_TERMINAL: 'off',
  AINA_AUTOMATION_ALLOW_PRIVATE: SERVICE,
})

const item = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name, exact: true }) })
/** What is beside the list, or over it on a phone, for the one that is open. */
const panel = (page: Page, name: string) =>
  page
    .getByRole('complementary', { name, exact: true })
    .or(page.getByRole('dialog', { name, exact: true }))
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
async function until(what: string, ok: () => boolean) {
  const end = Date.now() + 8000
  while (!ok()) {
    if (Date.now() > end) throw new Error(`${what} did not happen`)
    await Bun.sleep(50)
  }
}

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  const main = page.getByRole('main')
  let projectId = ''
  let agentId = ''
  let mcp: Client | null = null
  let hookUrl = ''
  const show = (p: Page = page) => p.goto(`${BASE}/p/${projectId}/automation`)

  await step(page, '小安設定叫醒 AI 夥伴的網址，token 存好後不再顯示', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, projects: 'all', expiresAt: null }
    mcp = await connect(`${BASE}/mcp`, (await call<{ token: string }>(page, 'agents.issue_token', issue)).token)
    await page.goto(BASE)
    await openSettings(page, 'AI 夥伴')
    const dialog = settingsDialog(page)
    await dialog.getByRole('button', { name: `設定「${AGENT}」的叫醒網址` }).click()
    const wake = page.getByRole('dialog', { name: /叫醒網址/ })
    await wake.getByLabel('叫醒網址').fill(`http://${SERVICE}/wake`)
    await wake.getByLabel('Token（選填）').fill('wake-token-for-ann')
    await wake.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText(`http://${SERVICE}/wake`).waitFor()
    assert(!(await page.content()).includes('wake-token-for-ann'), 'the token is still on the page')
    await closeSettings(page)
  })

  await step(page, '專案選單裡找得到自動化，沒有的時候就能新增', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await main.getByRole('heading', { name: PROJECT }).waitFor()
    assert((await main.getByRole('heading', { name: '自動化' }).count()) === 0, 'an empty project mentions it')
    await main.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
    await page.getByRole('menuitem', { name: '自動化' }).click()
    await main.getByText('還沒有自動化').waitFor()
    await shot(page, 'empty')
  })

  await step(page, '用選的設定排程，儲存前就看到接下來三次', async () => {
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('名稱').and(page.locator(':focus')).waitFor()
    await main.getByLabel('名稱').fill('每天早上查票價')
    await main.getByLabel('時間', { exact: true }).fill('07:00')
    await main.getByText(/接下來：.*07:00、.*07:00、.*07:00/).waitFor()
    await main.getByLabel('多久一次').selectOption({ label: '自訂' })
    assert((await main.getByLabel('cron 表示式').inputValue()) === '0 7 * * *', 'what was picked is lost')
    await main.getByLabel('cron 表示式').fill('0 0 31 2 *')
    await main.getByText('看不懂這個排程，或它永遠不會發生。').waitFor()
    await main.getByLabel('cron 表示式').fill('0 7 * * 1-5')
    await main.getByText(/接下來：.*07:00/).waitFor()
    await main.getByLabel('要它做什麼').fill('查今天的票價，寫進「票價」資料庫。')
    await shot(page, 'form')
    await main.getByRole('button', { name: '儲存' }).click()
    await item(page, '每天早上查票價').getByText(`平日 07:00 · 叫醒 ${AGENT}`).waitFor()
  })

  await step(page, '現在執行：AI 夥伴收到訊息和 token，紀錄自己更新', async () => {
    const it = panel(page, '每天早上查票價')
    await it.getByRole('button', { name: '現在執行' }).click()
    await until('waking the agent', () => received.length === 1)
    const [got] = received
    assert(got?.path === '/wake' && got.authorization === 'Bearer wake-token-for-ann', JSON.stringify(got))
    assert(got.body.includes('查今天的票價'), got.body)
    await it.getByText('手動 · 小安').waitFor()
    await it.locator('[data-state="done"]').waitFor()
    await dismissToasts(page)
  })

  await step(page, 'Webhook：轉送收到的內容，同一個事件只做一次，可以重播', async () => {
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('名稱').fill('訂位通知')
    await main.getByLabel('Webhook').check()
    await main.getByLabel('呼叫網址').check()
    await main.getByLabel('網址', { exact: true }).fill(`http://${SERVICE}/notify`)
    await main.getByLabel('標頭（選填）').fill('Authorization: Bearer abc')
    await main.getByLabel('把 webhook 收到的內容原樣轉送').check()
    await main.getByRole('button', { name: '儲存' }).click()
    await main.getByText('登入用的標頭請改用密鑰').waitFor()
    await main.getByLabel('標頭（選填）').and(page.locator(':focus')).waitFor()
    await main.getByLabel('標頭（選填）').fill('X-Source: aina')
    await main.getByRole('button', { name: '儲存' }).click()
    const it = panel(page, '訂位通知')
    hookUrl = await it.getByLabel('Webhook 網址').inputValue()
    assert(hookUrl.startsWith(`${BASE}/hooks/trg_`), hookUrl)
    const post = () =>
      fetch(hookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-event-id': 'booking-1' },
        body: '{"餐廳":"鮨 さいとう","人數":2}',
      }).then((r) => r.json())
    assert(JSON.stringify(await post()) === '{"ok":true}', 'not accepted')
    assert(JSON.stringify(await post()) === '{"ok":true,"duplicate":true}', 'accepted twice')
    await until('forwarding', () => received.length === 2)
    assert(received[1]?.body === '{"餐廳":"鮨 さいとう","人數":2}', JSON.stringify(received[1]))
    await it.locator('[data-state="done"]').click()
    await it.getByText('鮨 さいとう').waitFor()
    await dismissToasts(page)
    await shot(page, 'webhook')
    await it.getByRole('button', { name: '重播' }).click()
    await until('replaying', () => received.length === 3)
    await it.getByText('重播 · 小安').waitFor()
    await dismissToasts(page)
  })

  await step(page, '更換網址後舊的失效；要求簽章後沒簽的退回', async () => {
    const it = panel(page, '訂位通知')
    await it.getByRole('button', { name: '更換網址' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '更換網址' }).click()
    await page.getByText('已更換網址').waitFor()
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 404, 'the old address still works')
    hookUrl = await it.getByLabel('Webhook 網址').inputValue()
    await it.getByRole('button', { name: '要求簽章' }).click()
    await it.getByLabel('簽章密鑰').waitFor()
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 401, 'takes an unsigned request')
    await it.getByRole('button', { name: '不再要求簽章' }).click()
    await it.getByText('請求要用 HMAC-SHA256 簽章').waitFor({ state: 'detached' })
    await dismissToasts(page)
  })

  await step(page, '失敗的原因直接寫在清單上', async () => {
    answer = () => new Response('壞了', { status: 500 })
    await fetch(hookUrl, { method: 'POST', body: 'x' })
    await item(page, '訂位通知')
      .getByText(/失敗：對方回應失敗/)
      .waitFor()
    answer = () => new Response('ok')
  })

  await step(page, '選到叫不醒的 AI 夥伴，儲存前就說清楚，而且只能存成暫停', async () => {
    await call(page, 'agents.create', { name: '小葉' })
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('AI 夥伴', { exact: true }).selectOption({ label: '小葉（小安）' })
    await main.getByText('這個 AI 夥伴還沒有叫醒網址').waitFor()
    await main.getByRole('button', { name: '填叫醒網址' }).waitFor()
    assert((await main.getByRole('button', { name: '儲存', exact: true }).count()) === 0, 'it can be saved as on')
    await main.getByLabel('名稱').fill('整理相簿')
    await main.getByLabel('要它做什麼').fill('把今天的照片整理好。')
    await shot(page, 'unreachable')
    await main.getByRole('button', { name: '存成暫停' }).click()
    await item(page, '整理相簿').waitFor()
    assert(!(await main.getByLabel('開啟「整理相簿」').isChecked()), 'it is on')
    const it = panel(page, '整理相簿')
    await it.getByRole('button', { name: '刪除' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '刪除' }).click()
    await item(page, '整理相簿').waitFor({ state: 'detached' })
    await dismissToasts(page)
  })

  await step(page, 'AI 夥伴建立的自動化要送到新的網站，等小安允許', async () => {
    assert(mcp, 'no MCP client')
    const site = 'hooks.example.com'
    const made = must(
      await tool<{ standing: { code: string } }>(mcp, 'save_trigger', {
        projectId,
        name: '每週整理行程',
        source: { kind: 'cron', cron: '0 20 * * 0' },
        action: { kind: 'call', method: 'POST', url: `https://${site}/weekly`, body: '{}' },
        reason: '小安要每週寄一次行程',
      }),
    )
    assert(made.standing.code === 'needs_site', JSON.stringify(made))
    await main.getByText(`「每週整理行程」要把資料送到 ${site}`).waitFor()
    await shot(page, 'asks')
    await main.getByRole('button', { name: `允許送到 ${site}` }).click()
    await main.getByText('等專案擁有者核准這個網站').waitFor({ state: 'detached' })
    await main.getByRole('heading', { name: '可以送到的網站' }).waitFor()
    await dismissToasts(page)
  })

  await step(page, '阿寶在自己的設定裡決定誰能叫醒他的 AI 夥伴', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    const bob = await open(browser)
    const p = bob.page
    await p.goto(BASE + invite.path)
    await p.locator('input[name="displayName"]').fill('阿寶')
    await p.locator('input[name="password"]').fill('correct horse battery 8')
    await p.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(p)
    await p.getByRole('navigation', { name: '側邊欄' }).waitFor()
    await call(page, 'members.add', { projectId, username: 'bob', role: 'use' })
    await call(page, 'members.set_member_agents', { projectId, allowed: true })
    const his = (await call<{ id: string }>(p, 'agents.create', { name: '小寶' })).id
    await call(p, 'agents.set_wake', { agentId: his, url: `http://${SERVICE}/bob` })
    await call(page, 'automation.save', {
      projectId,
      name: '提醒訂房',
      source: { kind: 'cron', cron: '0 9 1 * *', timezone: 'Asia/Taipei' },
      action: { kind: 'wake', agentId: his, message: '檢查下個月的住宿訂好了沒。' },
    })
    await item(page, '提醒訂房').getByText('等 AI 夥伴的主人同意').waitFor()
    await p.goto(BASE)
    await openSettings(p, 'AI 夥伴')
    await dismissToasts(p)
    await p.getByText('檢查下個月的住宿訂好了沒。').scrollIntoViewIfNeeded()
    await shot(p, 'agent-wake')
    await p.getByRole('button', { name: '允許', exact: true }).click()
    await p.getByLabel('允許「提醒訂房」叫醒').waitFor()
    await item(page, '提醒訂房').getByText('等 AI 夥伴的主人同意').waitFor({ state: 'detached' })
    await p.goto(`${BASE}/p/${projectId}/automation`)
    await p.getByRole('main').getByRole('heading', { name: '找不到' }).waitFor()
    await bob.context.close()
  })

  await step(page, '密鑰：個人的在設定，專案的在自動化頁，存好後看不到內容', async () => {
    await openSettings(page, '密鑰')
    const dialog = settingsDialog(page)
    await dialog.getByRole('button', { name: '新增密鑰' }).click()
    await dialog.getByLabel('名稱').fill('GitHub（只能讀）')
    await dialog.getByLabel('密鑰', { exact: true }).fill('ghp_made-up-for-this-test')
    await dialog.getByLabel('能送往的網站').fill('localhost')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('「localhost」不是網域').waitFor()
    await dialog.getByLabel('能送往的網站').fill('api.github.com')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('送往 api.github.com').waitFor()
    assert(!(await page.content()).includes('ghp_made-up'), 'the secret is still on the page')
    await dismissToasts(page)
    await shot(page, 'secrets')
    await closeSettings(page)
    await main.getByRole('button', { name: '新增密鑰' }).click()
    await main.getByLabel('名稱').fill('訂房網站')
    await main.getByLabel('密鑰', { exact: true }).fill('another-made-up-key')
    await main.getByLabel('能送往的網站').fill('api.example.com')
    await main.getByRole('button', { name: '儲存' }).click()
    await main.getByText('送往 api.example.com').waitFor()
    assert(mcp, 'no MCP client')
    const seen = JSON.stringify(must(await tool(mcp, 'list_secrets', {})))
    assert(seen.includes('GitHub') && seen.includes('訂房網站') && !seen.includes('made-up'), seen)
    await dismissToasts(page)
  })

  await step(page, '封存後 webhook 回 410，取消封存後讓人勾選要開哪些', async () => {
    await call(page, 'projects.retire', { projectId })
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 410, 'still takes requests')
    await call(page, 'projects.activate', { projectId })
    await show()
    await main.getByText('封存時停下了這些').waitFor()
    await main
      .getByRole('group', { name: /封存時停下了這些/ })
      .getByLabel('提醒訂房')
      .uncheck()
    await shot(page, 'reopen')
    await main.getByRole('button', { name: '開啟 3 個' }).click()
    await main.getByLabel('開啟「訂位通知」').and(page.locator(':checked')).waitFor()
    assert(!(await main.getByLabel('開啟「提醒訂房」').isChecked()), 'opened one that was left out')
    await main.getByText('修改紀錄').click()
    await main.getByText('允許送到 hooks.example.com').waitFor()
    await dismissToasts(page)
  })

  await step(page, '專案首頁有一行入口，深色也看得清楚', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    const card = main.getByRole('link', { name: /4 個，2 個需要處理/ })
    await card.waitFor()
    await page.emulateMedia({ colorScheme: 'dark' })
    await card.click()
    await item(page, '訂位通知').getByRole('button', { name: '訂位通知', exact: true }).click()
    await panel(page, '訂位通知').locator('[data-state="failed"]').waitFor()
    await shot(page, 'desktop-dark')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await step(page, '手機深色：清單、詳細內容和表單都放得下', async () => {
    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const m = phone.page
    await show(m)
    await item(m, '訂位通知').getByRole('button', { name: '訂位通知', exact: true }).tap()
    await panel(m, '訂位通知').locator('[data-state="failed"]').waitFor()
    await checkNoOverflow(m, 'main')
    await shot(m, 'mobile-dark')
    await panel(m, '訂位通知').getByRole('button', { name: '編輯' }).tap()
    await m.getByRole('heading', { name: '編輯自動化' }).waitFor()
    await checkNoOverflow(m, 'main')
    await shot(m, 'mobile-form')
    const icons = await checkIconsOpaque(m)
    assert(icons.length === 0, icons.join('; '))
    await phone.context.close()
  })

  await (mcp as Client | null)?.close()
  await browser.close()
} finally {
  if (server.proc.exitCode === null) await stopServer(server)
  service.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()
