/**
 * Schedules, webhooks and secrets, with a real server and another service on this machine. 小安 has an
 * address called by a schedule and forwards what a webhook receives. Her agent makes an automation of its
 * own through MCP, which waits for her because it goes somewhere new. Archiving stops all of it and then
 * asks what to start again.
 * Logins and keys are kept in the password manager, in the settings and of the project. Then a phone in the dark
 * theme.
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
import { chromium, type Locator, type Page } from 'playwright'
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
    secrets: 'automation-secrets',
    passwords: 'automation-passwords',
    'passwords-mobile-dark': 'automation-passwords-mobile-dark',
    'desktop-dark': 'automation-desktop-dark',
    'mobile-dark': 'automation-mobile-dark',
    'mobile-form': 'automation-mobile-form',
  },
})

type Received = { path: string; body: string }
const received: Received[] = []
let answer = () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
const service = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const { pathname: path } = new URL(req.url)
    received.push({ path, body: await req.text() })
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
  let mcp: Client | null = null
  let hookUrl = ''
  const show = (p: Page = page) => p.goto(`${BASE}/p/${projectId}/automation`)

  await step(page, '小安建立帳號和專案，接上一個 AI 夥伴', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: PROJECT })).id
    const agentId = (await call<{ id: string }>(page, 'agents.create', { name: AGENT })).id
    const issue = { agentId, name: null, expiresAt: null }
    mcp = await connect(`${BASE}/mcp`, (await call<{ token: string }>(page, 'agents.issue_token', issue)).token)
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
    // With no key yet, the form says where one is added.
    await main.getByRole('link', { name: '到密碼管理器新增金鑰' }).waitFor()
    await main.getByLabel('時間', { exact: true }).fill('07:00')
    await main.getByText(/接下來：.*07:00、.*07:00、.*07:00/).waitFor()
    await main.getByLabel('多久一次').selectOption({ label: '自訂' })
    assert((await main.getByLabel('cron 表示式').inputValue()) === '0 7 * * *', 'what was picked is lost')
    await main.getByLabel('cron 表示式').fill('0 0 31 2 *')
    await main.getByText('看不懂這個排程，或它永遠不會發生。').waitFor()
    await main.getByLabel('cron 表示式').fill('0 7 * * 1-5')
    await main.getByText(/接下來：.*07:00/).waitFor()
    await main.getByLabel('網址', { exact: true }).fill(`http://${SERVICE}/fares`)
    await main.getByLabel('內容（選填）').fill('{"route":"TPE-HND"}')
    await shot(page, 'form')
    await main.getByRole('button', { name: '儲存' }).click()
    await item(page, '每天早上查票價').getByText(`平日 07:00 · POST ${SERVICE}`).waitFor()
  })

  await step(page, '現在執行：對方收到請求，紀錄自己更新', async () => {
    const it = panel(page, '每天早上查票價')
    await it.getByRole('button', { name: '現在執行' }).click()
    await until('calling', () => received.length === 1)
    const [got] = received
    assert(got?.path === '/fares' && got.body === '{"route":"TPE-HND"}', JSON.stringify(got))
    await it.getByText('手動 · 小安').waitFor()
    await it.locator('[data-state="done"]').waitFor()
    await dismissToasts(page)
  })

  await step(page, 'Webhook：轉送收到的內容，同一個事件只做一次，可以重播', async () => {
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByLabel('名稱').fill('訂位通知')
    await main.getByLabel('Webhook').check()
    await main.getByLabel('網址', { exact: true }).fill(`http://${SERVICE}/notify`)
    await main.getByLabel('標頭（選填）').fill('Authorization: Bearer abc')
    await main.getByLabel('把 webhook 收到的內容原樣轉送').check()
    await main.getByRole('button', { name: '儲存' }).click()
    await main.getByText('登入用的標頭請改用金鑰').waitFor()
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
    // Exact: the question fades out inside the panel, and its title 更換 webhook 網址？ has the same words in it.
    hookUrl = await it.getByLabel('Webhook 網址', { exact: true }).inputValue()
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

  const PASSWORD = 'made-up-password-1'
  /** Fills the form that is open for a login. */
  const fillLogin = async (at: Locator, name: string, username: string, site: string) => {
    await at.getByLabel('名稱').fill(name)
    await at.getByLabel('帳號', { exact: true }).fill(username)
    await at.getByLabel('密碼', { exact: true }).fill(PASSWORD)
    await at.getByLabel('能送往的網站').fill(site)
    await at.getByRole('button', { name: '儲存' }).click()
  }
  const noValue = async () => {
    const shown = await page.evaluate(
      () => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join(' '),
    )
    assert(!shown.includes('made-up'), 'a password or a key is on the page')
  }

  await step(page, '密碼管理器在設定裡：先選帳號密碼，存好後看不到密碼，改網站要重填', async () => {
    await openSettings(page, '密碼管理器')
    const dialog = settingsDialog(page)
    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    assert(await dialog.getByRole('radio', { name: '帳號密碼' }).isChecked(), 'a login is not first')
    await fillLogin(dialog, '電子發票', 'ann@example.com', 'localhost')
    await dialog.getByText('「localhost」不是網域').waitFor()
    await dialog.getByLabel('能送往的網站').fill('www.example.com')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('帳號 ann@example.com').waitFor()
    await dialog.getByText('送往 www.example.com').waitFor()
    await noValue()
    await dialog.getByRole('button', { name: '修改「電子發票」' }).click()
    await dialog.getByLabel('能送往的網站').fill('other.example.com')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByLabel('密碼', { exact: true }).and(page.locator('[aria-invalid="true"]:focus')).waitFor()
    await dialog.getByRole('button', { name: '取消' }).click()

    await dialog.getByRole('button', { name: '新增', exact: true }).click()
    await dialog.getByRole('radio', { name: '金鑰' }).check()
    // Choosing with the keys stays on the choice.
    await dialog.getByRole('radio', { name: '金鑰' }).and(page.locator(':focus')).waitFor()
    await dialog.getByLabel('名稱').fill('GitHub（只能讀）')
    await dialog
      .getByLabel('金鑰', { exact: true })
      .and(page.locator('input[type="password"]'))
      .fill('ghp_made-up-for-this-test')
    await dialog.getByLabel('能送往的網站').fill('api.github.com')
    await dialog.getByRole('button', { name: '儲存' }).click()
    await dialog.getByText('送往 api.github.com').waitFor()
    await noValue()
    await dismissToasts(page)
    await shot(page, 'secrets')
    await closeSettings(page)
  })

  await step(page, '專案的密碼管理器在專案選單裡，AI 夥伴只知道金鑰', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await main.getByRole('button', { name: `「${PROJECT}」的動作` }).click()
    await page.getByRole('menuitem', { name: '密碼管理器' }).click()
    await main.getByText('還沒有帳號密碼或金鑰').waitFor()
    assert(page.url() === `${BASE}/p/${projectId}/passwords`, page.url())
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await fillLogin(main, '訂房帳號', 'trip@example.com', 'booking.example.com')
    await main.getByText('帳號 trip@example.com').waitFor()
    await main.getByRole('button', { name: '新增', exact: true }).click()
    await main.getByRole('radio', { name: '金鑰' }).check()
    await main.getByLabel('名稱').fill('訂房網站')
    await main.locator('input[name="value"]').fill('another-made-up-key')
    await main.getByLabel('能送往的網站').fill('api.example.com')
    await main.getByRole('button', { name: '儲存' }).click()
    await main.getByText('送往 api.example.com').waitFor()
    await noValue()
    assert(mcp, 'no MCP client')
    const seen = JSON.stringify(must(await tool(mcp, 'list_secrets', {})))
    assert(seen.includes('GitHub') && seen.includes('訂房網站') && !seen.includes('made-up'), seen)
    assert(!seen.includes('訂房帳號') && !seen.includes('電子發票'), seen)
    await dismissToasts(page)
    await shot(page, 'passwords')
    // Each kind has its picture, which the build brings only for names it can read.
    assert((await main.locator('.secrets .item > svg > *').count()) >= 2, 'no picture of the kind')
    await checkNoOverflow(page, 'main')
    const icons = await checkIconsOpaque(page)
    assert(icons.length === 0, icons.join('; '))

    const phone = await open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    await phone.page.goto(`${BASE}/p/${projectId}/passwords`)
    await phone.page.getByRole('main').getByRole('button', { name: '新增', exact: true }).tap()
    await dismissToasts(phone.page)
    await checkNoOverflow(phone.page, 'main')
    await shot(phone.page, 'passwords-mobile-dark')
    const faded = await checkIconsOpaque(phone.page)
    assert(faded.length === 0, faded.join('; '))
    await phone.context.close()

    // The automations' page leads here, and no longer keeps keys itself.
    await show()
    assert((await main.getByText('送往 api.example.com').count()) === 0, 'keys are still on the automations page')
    await main.getByRole('link', { name: '密碼管理器' }).click()
    await main.getByText('帳號 trip@example.com').waitFor()
    await show()
  })

  await step(page, '封存後 webhook 回 410，取消封存後讓人勾選要開哪些', async () => {
    await call(page, 'projects.retire', { projectId })
    assert((await fetch(hookUrl, { method: 'POST', body: 'x' })).status === 410, 'still takes requests')
    await call(page, 'projects.activate', { projectId })
    await show()
    await main.getByText('封存時停下了這些').waitFor()
    await main
      .getByRole('group', { name: /封存時停下了這些/ })
      .getByLabel('每週整理行程')
      .uncheck()
    await shot(page, 'reopen')
    await main.getByRole('button', { name: '開啟 2 個' }).click()
    await main.getByLabel('開啟「訂位通知」').and(page.locator(':checked')).waitFor()
    assert(!(await main.getByLabel('開啟「每週整理行程」').isChecked()), 'opened one that was left out')
    await main.getByText('修改紀錄').click()
    await main.getByText('允許送到 hooks.example.com').waitFor()
    await dismissToasts(page)
  })

  await step(page, '專案首頁有一行入口，深色也看得清楚', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    const card = main.getByRole('link', { name: /3 個，2 個需要處理/ })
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
